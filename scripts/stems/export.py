"""Exports Demucs v4 to the ONNX models the Stems page runs.

Demucs (https://github.com/adefossez/demucs) separates a mix into drums, bass,
other and vocals (and, with the six-source model, guitar and piano). Its code
is MIT-licensed (LICENSE-DEMUCS); the weights are Meta's published
checkpoints. The page offers three ways to split (MODES): htdemucs_6s
(automatic), htdemucs, and the best mode, where Mel-Band RoFormer
(roformer.py) takes out the vocals and htdemucs_6s splits the rest. For each
checkpoint, this script:

- downloads it and checks its SHA-256,
- exports the network between the spectrogram and the inverse spectrogram,
  which the page computes itself (ONNX has no inverse STFT),
- stores every large weight as a 16-bit float, cast back to 32 bits when the
  model loads, so the download is halved and all the maths stays 32-bit,
- checks that the exported model gives the same stems as PyTorch on a
  synthetic mix, and fails if any stem differs by more than MIN_SNR_DB (the
  vocals model: its own MIN_SNR_DB, in roformer.py, which also writes an
  8-bit copy of it for browsers without a graphics card).

Usage, with the packages in requirements.txt installed:

    python export.py ../../web/public/stems [CACHE_DIR]

It writes one <checkpoint>-<hash>.onnx per checkpoint, model.json (the modes,
their files and the shapes the page needs), LICENSE-DEMUCS and
LICENSE-MELBAND-ROFORMER. The deploy
workflow runs it; the output is not committed.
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

import roformer
from core import Core

URL = "https://dl.fbaipublicfiles.com/demucs/hybrid_transformer/{}.th"
# Meta's checkpoints and their SHA-256.
CHECKPOINTS = {
    "955717e8-8726e21a": "8726e21a993978c7ba086d3872e7608d7d5bfca646ca4aca459ffda844faa8b4",
    "5c90dfd2-34c22ccb": "34c22ccb381c6f9fdbf324f04e1e2fe21aaaf293f5ded163a162697ff9a02ddd",
}
# Each mode: its models in order, and the sources to keep from each (None: all of them). In the best mode the
# vocals model goes first, and Demucs splits what it leaves (the song less the vocals) into the rest.
MODES = {
    "standard": [("955717e8-8726e21a", None)],
    "best": [(roformer.NAME, ["vocals"]), ("5c90dfd2-34c22ccb", ["drums", "bass", "other", "guitar", "piano"])],
    "six": [("5c90dfd2-34c22ccb", None)],
}
# Weights with at least this many values are stored as 16-bit floats.
HALF_FROM = 1024
# The exported model's stems must match PyTorch's to within this, in dB.
MIN_SNR_DB = 60.0
# A stem quieter than this share of the mix's energy (−20 dB) is judged against that level instead: the test mix
# has no guitar or piano, so those stems are near silence, where tiny differences are large in proportion.
QUIET = 0.01
OPSET = 18


def fetch(cache, checkpoint):
    """A checkpoint, downloaded once into `cache`."""
    path = cache / f"{checkpoint}.th"
    if not path.exists():
        cache.mkdir(parents=True, exist_ok=True)
        print(f"Downloading {URL.format(checkpoint)}")
        urllib.request.urlretrieve(URL.format(checkpoint), path)
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    if digest != CHECKPOINTS[checkpoint]:
        sys.exit(f"{path}: SHA-256 {digest}, expected {CHECKPOINTS[checkpoint]}")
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
    """Stems from the ONNX model against PyTorch's, as signal-to-difference ratios in dB (see QUIET)."""
    session = ort.InferenceSession(str(path), providers=["CPUExecutionProvider"])
    z = model._spec(mix)
    mag = model._magnitude(z)
    spec, wave = session.run(None, {"mix": mix.numpy(), "mag": mag.numpy()})
    with torch.no_grad():
        expected = model(mix)[0].numpy()
        got = (model._ispec(model._mask(z, torch.tensor(spec)), mix.shape[-1]) + torch.tensor(wave))[0].numpy()
    snr = {}
    floor = QUIET * np.sum(mix.numpy() ** 2)
    for i, name in enumerate(model.sources):
        diff = np.sum((got[i] - expected[i]) ** 2)
        snr[name] = float(10 * np.log10(max(np.sum(expected[i] ** 2), floor) / diff))
    return snr


def export_checkpoint(checkpoint, out, cache):
    """Exports one checkpoint to out/<checkpoint>-<hash>.onnx, checked against PyTorch, and describes it."""
    model = load_model(str(fetch(cache, checkpoint))).eval()
    length = int(model.segment * model.samplerate)
    mix = test_mix(length, model.samplerate)
    mag = model._magnitude(model._spec(mix))
    full = cache / f"{checkpoint}-full.onnx"
    # Eval mode, and kept there: export() restores the wrapper's mode on everything inside it.
    export(Core(model).eval(), mix, mag, full)
    half = cache / f"{checkpoint}-half.onnx"
    store_half(full, half)
    snr = check(model, half, mix)
    print(f"{checkpoint} against PyTorch: " + ", ".join(f"{k} {v:.1f} dB" for k, v in snr.items()))
    if min(snr.values()) < MIN_SNR_DB:
        sys.exit(f"The exported model differs from PyTorch by more than {MIN_SNR_DB} dB allows.")
    data = half.read_bytes()
    name = f"{checkpoint}-{hashlib.sha256(data).hexdigest()[:8]}.onnx"
    (out / name).write_bytes(data)
    shape = {
        "sampleRate": model.samplerate,
        "segment": length,
        "nfft": model.nfft,
        "hop": model.hop_length,
        "bins": int(mag.shape[2]),
        "frames": int(mag.shape[3]),
    }
    print(f"Wrote {out / name} ({len(data) / 1e6:.1f} MB)")
    return {"file": name, "bytes": len(data), "sources": list(model.sources), "snrDb": snr}, shape


def main(out, cache):
    out.mkdir(parents=True, exist_ok=True)
    for old in out.glob("*.onnx"):
        old.unlink()
    exported, shapes = {}, []
    for checkpoint in CHECKPOINTS:
        exported[checkpoint], shape = export_checkpoint(checkpoint, out, cache)
        shapes.append(shape)
    if any(shape != shapes[0] for shape in shapes):
        sys.exit("The checkpoints don't share one input shape, which the page assumes.")
    exported[roformer.NAME], vocals_shape = roformer.export_vocals(out, cache, OPSET, store_half)
    modes = {}
    for mode, parts in MODES.items():
        sources = [s for name, keep in parts for s in (keep or exported[name]["sources"])]
        models = [
            {"file": exported[n]["file"], "bytes": exported[n]["bytes"], "sources": exported[n]["sources"], "keep": k}
            | ({"kind": "vocals", "cpu": exported[n]["cpu"]} if n == roformer.NAME else {})
            for n, k in parts
        ]
        modes[mode] = {"sources": sources, "models": models}
    snr = {e["file"]: {k: round(v, 1) for k, v in e["snrDb"].items()} for e in exported.values()}
    manifest = {**shapes[0], "vocals": vocals_shape, "modes": modes, "snrDb": snr}
    (out / "model.json").write_text(json.dumps(manifest, indent=2) + "\n")
    for licence in ("LICENSE-DEMUCS", "LICENSE-MELBAND-ROFORMER"):
        shutil.copy(Path(__file__).with_name(licence), out / licence)


if __name__ == "__main__":
    if len(sys.argv) not in (2, 3):
        sys.exit(__doc__)
    main(Path(sys.argv[1]), Path(sys.argv[2] if len(sys.argv) == 3 else Path(__file__).with_name(".cache")))
