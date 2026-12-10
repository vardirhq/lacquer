"""Converts Google's YAMNet weights into the file Lacquer's engine reads.

YAMNet (https://github.com/tensorflow/models/tree/master/research/audioset/yamnet)
is an audio event classifier trained on AudioSet, released under Apache-2.0.
Lacquer uses only its music genre classes. This script:

- folds each batch norm into the convolution before it,
- keeps only the classifier rows for the genre classes (GENRES below),
- stores every weight tensor as int8 with one float scale per output channel.

Usage, with tensorflow, tf_keras and h5py installed and the YAMNet files
(yamnet.py, params.py, features.py, yamnet.h5) in YAMNET_DIR:

    python convert.py YAMNET_DIR ../../web/src/models/yamnet-genres.bin

File layout (little-endian): b"LQYN", u32 version, then for each layer in
order, for each tensor: f32 scale[out], i8 weights, f32 bias[out].
"""

import os
import struct
import sys

import numpy as np

# First and last AudioSet class index of the genre block (Pop music .. Wedding music).
GENRES = range(211, 271)
VERSION = 1


def quantise(w, axis):
    """Symmetric int8 per output channel; `axis` is the output channel axis."""
    w = np.moveaxis(w, axis, 0)
    scale = np.abs(w).reshape(w.shape[0], -1).max(1) / 127.0
    scale[scale == 0] = 1.0
    q = np.clip(np.round(w / scale.reshape(-1, *[1] * (w.ndim - 1))), -127, 127).astype(np.int8)
    return scale.astype(np.float32), q


def fold(layer_weights, bn_weights, eps):
    """Batch norm (center only) folded into weights scaled per output channel."""
    beta, mean, var = bn_weights
    inv = 1.0 / np.sqrt(var + eps)
    return layer_weights * inv, (beta - mean * inv).astype(np.float32)


def tensors(model, eps):
    """Yields (weights in engine layout, bias) for every layer, in order."""
    get = lambda n: model.get_layer(n).get_weights()
    w, b = fold(get("layer1/conv")[0], get("layer1/conv/bn"), eps)  # (3,3,1,32)
    yield np.transpose(w[:, :, 0, :], (2, 0, 1)), b  # (32,3,3)
    for i in range(2, 15):
        d, db = fold(get(f"layer{i}/depthwise_conv")[0][:, :, :, 0], get(f"layer{i}/depthwise_conv/bn"), eps)
        yield np.transpose(d, (2, 0, 1)), db  # (c,3,3)
        p, pb = fold(get(f"layer{i}/pointwise_conv")[0][0, 0], get(f"layer{i}/pointwise_conv/bn"), eps)
        yield p.T, pb  # (out,in)
    kernel, bias = [l for l in model.layers if l.name.startswith("dense")][0].get_weights()
    yield kernel[:, list(GENRES)].T, bias[list(GENRES)].astype(np.float32)  # (60,1024)


def main(yamnet_dir, out):
    sys.path.insert(0, yamnet_dir)
    import params as yamnet_params
    import yamnet as yamnet_model

    p = yamnet_params.Params()
    model = yamnet_model.yamnet_frames_model(p)
    model.load_weights(os.path.join(yamnet_dir, "yamnet.h5"))
    with open(out, "wb") as f:
        f.write(b"LQYN" + struct.pack("<I", VERSION))
        for w, b in tensors(model, p.batchnorm_epsilon):
            scale, q = quantise(w, 0)
            f.write(scale.tobytes() + q.tobytes() + b.tobytes())
    print(out, os.path.getsize(out), "bytes")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
