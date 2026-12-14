"""BS.1770 loudness (K-weighting, 400 ms blocks, absolute and relative gates) for the balance calibration."""

import math

import numpy as np
from scipy.signal import lfilter

# The K-weighting filters' analogue prototypes, from BS.1770's 48 kHz coefficients (as pyloudnorm derives them).
SHELF_HZ, SHELF_DB, SHELF_Q = 1681.974450955533, 3.999843853973347, 0.7071752369554196
SHELF_VB = 0.4996667741545416
HIGHPASS_HZ, HIGHPASS_Q = 38.13547087602444, 0.5003270373238773
BLOCK_S, HOP_S = 0.4, 0.1
ABSOLUTE_GATE, RELATIVE_GATE = -70.0, -10.0


def kweight(x, rate):
    """`x` [samples, channels] through BS.1770's shelf and high-pass."""
    k = math.tan(math.pi * SHELF_HZ / rate)
    vh = 10 ** (SHELF_DB / 20)
    vb = vh**SHELF_VB
    a0 = 1 + k / SHELF_Q + k * k
    b = [(vh + vb * k / SHELF_Q + k * k) / a0, 2 * (k * k - vh) / a0, (vh - vb * k / SHELF_Q + k * k) / a0]
    a = [1, 2 * (k * k - 1) / a0, (1 - k / SHELF_Q + k * k) / a0]
    k = math.tan(math.pi * HIGHPASS_HZ / rate)
    a0 = 1 + k / HIGHPASS_Q + k * k
    a2 = [1, 2 * (k * k - 1) / a0, (1 - k / HIGHPASS_Q + k * k) / a0]
    return lfilter([1, -2, 1], a2, lfilter(b, a, x, axis=0), axis=0)


def lufs(x, rate):
    """Integrated loudness of `x` [samples, channels], in LUFS (−200 for silence)."""
    y = kweight(x, rate)
    block, hop = int(BLOCK_S * rate), int(HOP_S * rate)
    power = np.array([np.mean(np.sum(y[i : i + block] ** 2, axis=1)) for i in range(0, len(y) - block + 1, hop)])
    level = -0.691 + 10 * np.log10(power + 1e-20)
    kept = power[level > ABSOLUTE_GATE]
    if not len(kept):
        return -200.0
    relative = -0.691 + 10 * np.log10(np.mean(kept)) + RELATIVE_GATE
    kept = power[(level > ABSOLUTE_GATE) & (level > relative)]
    return float(-0.691 + 10 * np.log10(np.mean(kept)))
