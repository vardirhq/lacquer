"""What every instrument script shares: reading samples, and writing a pack.

A pack is one MP3 per loudness layer, each holding every recorded note one
after another, and a JSON manifest saying where each note starts. Each MP3
starts with a short loud tone: the page finds it to learn how much silence
the MP3 encoder added at the start (see web/src/studio/sampler.ts).
"""

import json
import os
import subprocess

import numpy as np

RATE = 44100
GAP = 0.05
# Where the notes start: after the marker tone and some silence.
MARKER_S, LEAD_S = 0.01, 0.5
# The marker tone's level: the page looks for the first sample louder than half of it.
MARKER_LEVEL = 0.5
# A note starts where it first reaches this fraction of its peak, less PRE_ONSET seconds.
ONSET = 0.01
PRE_ONSET = 0.002
PEAK_DBFS = -1.0
BITRATE = "96k"


def load(path):
    """A sound file as stereo float samples at RATE (mono files are copied to both sides)."""
    raw = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", path, "-ar", str(RATE), "-ac", "2", "-f", "f32le", "-"],
        check=True,
        capture_output=True,
    ).stdout
    return np.frombuffer(raw, dtype=np.float32).reshape(-1, 2).copy()


def onset(x):
    """The first sample of the sound, a little before it first gets loud."""
    level = np.abs(x).max(axis=1)
    return max(0, int(np.argmax(level >= ONSET * level.max())) - int(PRE_ONSET * RATE))


def fit(x, seconds, fade):
    """`x` cut or padded to `seconds`, faded out over its last `fade` seconds."""
    n = int(seconds * RATE)
    y = np.zeros((n, 2), dtype=np.float32)
    y[: min(n, len(x))] = x[:n]
    f = min(n, int(fade * RATE))
    y[n - f :] *= np.linspace(1, 0, f)[:, None]
    return y


def layout(lengths):
    """Where each note starts in the files, in seconds, and the files' length."""
    starts, at = [], LEAD_S
    for length in lengths:
        starts.append(round(at, 4))
        at += length + GAP
    return starts, at


def write(out, name, layers, manifest):
    """Writes `layers` ({layer name: [one array per zone]}) as `name`-LAYER.mp3 files, and the manifest.

    Every zone in `manifest["zones"]` needs "start" and "length"; the loudest
    sample of all becomes PEAK_DBFS.
    """
    zones = manifest["zones"]
    scale = 10 ** (PEAK_DBFS / 20) / max(np.abs(x).max() for xs in layers.values() for x in xs)
    end = zones[-1]["start"] + max(len(xs[-1]) for xs in layers.values()) / RATE + GAP
    marker = MARKER_LEVEL * np.sin(2 * np.pi * 1000 * np.arange(int(MARKER_S * RATE)) / RATE)
    os.makedirs(out, exist_ok=True)
    for layer, xs in layers.items():
        y = np.zeros((int(end * RATE) + RATE // 10, 2), dtype=np.float32)
        y[: len(marker)] = marker[:, None]
        for z, x in zip(zones, xs):
            i = int(round(z["start"] * RATE))
            y[i : i + len(x)] += x * scale
        encode(y, f"{out}/{name}-{layer}.mp3")
    with open(f"{out}/{name}.json", "w") as f:
        json.dump(manifest, f, indent=1)


def encode(y, path):
    subprocess.run(
        ["ffmpeg", "-v", "error", "-y", "-f", "f32le", "-ar", str(RATE), "-ac", "2", "-i", "-"]
        + ["-c:a", "libmp3lame", "-b:a", BITRATE, path],
        input=y.astype(np.float32).tobytes(),
        check=True,
    )
