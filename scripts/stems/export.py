"""Exports Demucs v4 (htdemucs) to the ONNX model the Stems page runs.

Demucs (https://github.com/adefossez/demucs) separates a mix into drums, bass,
other and vocals. Its code is MIT-licensed (LICENSE-DEMUCS); the weights are
Meta's published htdemucs checkpoint. This script:

- downloads the checkpoint and checks its SHA-256,
- exports the network between the spectrogram and the inverse spectrogram,
  which the page computes itself (ONNX has no inverse STFT),
- stores every large weight as a 16-bit float, cast back to 32 bits when the
  model loads, so the download is halved and all the maths stays 32-bit,
- checks that the exported model gives the same stems as PyTorch on a
  synthetic mix, and fails if any stem differs by more than MIN_SNR_DB.

Usage, with the packages in requirements.txt installed:

    python export.py ../../web/public/stems [CACHE_DIR]

It writes htdemucs-<hash>.onnx, model.json (the file name and the shapes the
page needs) and LICENSE-DEMUCS. The deploy workflow runs it; the output is not
committed.
"""

import hashlib
import json
import shutil
import sys
import urllib.request
from pathlib import Path

import numpy as np
import onnx
import onnxruntime as ort
import torch
from demucs.states import load_model
from onnx import TensorProto, helper, numpy_helper

from core import Core

URL = "https://dl.fbaipublicfiles.com/demucs/hybrid_transformer/955717e8-8726e21a.th"
SHA256 = "8726e21a993978c7ba086d3872e7608d7d5bfca646ca4aca459ffda844faa8b4"
# Weights with at least this many values are stored as 16-bit floats.
HALF_FROM = 1024
# The exported model's stems must match PyTorch's to within this, in dB.
MIN_SNR_DB = 60.0
OPSET = 18


def fetch(cache):
    """The checkpoint, downloaded once into `cache`."""
    path = cache / "htdemucs.th"
    if not path.exists():
        cache.mkdir(parents=True, exist_ok=True)
        print(f"Downloading {URL}")
        urllib.request.urlretrieve(URL, path)
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    if digest != SHA256:
        sys.exit(f"{path}: SHA-256 {digest}, expected {SHA256}")
    return path


def export(core, mix, mag, path):
    # Not under no_grad: there PyTorch swaps the attention for a fused kernel that ONNX can't express.
    torch.onnx.export(
        core,
        (mix, mag),
        str(path),
        input_names=["mix", "mag"],
        output_names=["spec", "wave"],
        opset_version=OPSET,
        dynamo=False,
    )


def store_half(src, dst):
    """Moves large float weights and constants to 16 bits, each behind a Cast to 32."""
    model = onnx.load(str(src))
    graph = model.graph
    casts = []

    def half(values, name):
        graph.initializer.append(numpy_helper.from_array(values.astype(np.float16), name + "_f16"))
        casts.append(helper.make_node("Cast", [name + "_f16"], [name], to=TensorProto.FLOAT))

    for init in list(graph.initializer):
        if init.data_type == TensorProto.FLOAT and np.prod(init.dims) >= HALF_FROM:
            graph.initializer.remove(init)
            half(numpy_helper.to_array(init), init.name)
    for node in list(graph.node):
        value = node.attribute[0].t if node.op_type == "Constant" and node.attribute[0].name == "value" else None
        if value is not None and value.data_type == TensorProto.FLOAT and np.prod(value.dims) >= HALF_FROM:
            graph.node.remove(node)
            half(numpy_helper.to_array(value), node.output[0])
    for cast in reversed(casts):
        graph.node.insert(0, cast)
    onnx.checker.check_model(model)
    onnx.save(model, str(dst))


def test_mix(length, rate):
    """A few seconds of synthetic band: kick and hi-hat, bass, a chord and a sung vowel, faded at the ends."""
    t = np.arange(length) / rate
    beat = t % 0.5
    kick = np.sin(2 * np.pi * (50 + 100 * np.exp(-beat * 30)) * beat) * np.exp(-beat * 12)
    hat = np.random.default_rng(1).standard_normal(length) * np.exp(-((t + 0.25) % 0.5) * 60) * 0.3
    bass = 0.4 * np.sin(2 * np.pi * 55 * t * (1 + (t // 2 % 2) * 0.5))
    chord = sum(0.1 * np.sin(2 * np.pi * f * t) for f in [261.6, 329.6, 392.0])
    f0 = 220 * (1 + 0.02 * np.sin(2 * np.pi * 5 * t))
    phase = 2 * np.pi * np.cumsum(f0) / rate
    vowel = sum(np.sin(k * phase) / k * np.exp(-(((k * f0 - 700) / 300) ** 2)) for k in range(1, 20))
    voice = 0.5 * vowel * (np.sin(2 * np.pi * 0.5 * t) > 0)
    fade = np.minimum(1, np.minimum(t, t[-1] - t) / 0.05)
    mono = (kick + hat + bass + chord + voice) * fade * 0.3
    return torch.tensor(np.stack([mono, mono * 0.9])[None], dtype=torch.float32)


def check(model, path, mix):
    """Stems from the ONNX model against PyTorch's, as signal-to-difference ratios in dB."""
    session = ort.InferenceSession(str(path), providers=["CPUExecutionProvider"])
    z = model._spec(mix)
    mag = model._magnitude(z)
    spec, wave = session.run(None, {"mix": mix.numpy(), "mag": mag.numpy()})
    with torch.no_grad():
        expected = model(mix)[0].numpy()
        got = (model._ispec(model._mask(z, torch.tensor(spec)), mix.shape[-1]) + torch.tensor(wave))[0].numpy()
    snr = {}
    for i, name in enumerate(model.sources):
        diff = np.sum((got[i] - expected[i]) ** 2)
        snr[name] = float(10 * np.log10(np.sum(expected[i] ** 2) / diff))
    return snr


def main(out, cache):
    model = load_model(str(fetch(cache))).eval()
    length = int(model.segment * model.samplerate)
    mix = test_mix(length, model.samplerate)
    mag = model._magnitude(model._spec(mix))
    out.mkdir(parents=True, exist_ok=True)
    full = cache / "htdemucs-full.onnx"
    # Eval mode, and kept there: export() restores the wrapper's mode on everything inside it.
    export(Core(model).eval(), mix, mag, full)
    half = cache / "htdemucs-half.onnx"
    store_half(full, half)
    snr = check(model, half, mix)
    print("Stems against PyTorch: " + ", ".join(f"{k} {v:.1f} dB" for k, v in snr.items()))
    if min(snr.values()) < MIN_SNR_DB:
        sys.exit(f"The exported model differs from PyTorch by more than {MIN_SNR_DB} dB allows.")
    data = half.read_bytes()
    name = f"htdemucs-{hashlib.sha256(data).hexdigest()[:8]}.onnx"
    for old in out.glob("htdemucs-*.onnx"):
        old.unlink()
    (out / name).write_bytes(data)
    shutil.copy(Path(__file__).with_name("LICENSE-DEMUCS"), out / "LICENSE-DEMUCS")
    manifest = {
        "file": name,
        "bytes": len(data),
        "sources": list(model.sources),
        "sampleRate": model.samplerate,
        "segment": length,
        "nfft": model.nfft,
        "hop": model.hop_length,
        "bins": int(mag.shape[2]),
        "frames": int(mag.shape[3]),
        "snrDb": {k: round(v, 1) for k, v in snr.items()},
    }
    (out / "model.json").write_text(json.dumps(manifest, indent=2) + "\n")
    print(f"Wrote {out / name} ({len(data) / 1e6:.1f} MB)")


if __name__ == "__main__":
    if len(sys.argv) not in (2, 3):
        sys.exit(__doc__)
    main(Path(sys.argv[1]), Path(sys.argv[2] if len(sys.argv) == 3 else Path(__file__).with_name(".cache")))
