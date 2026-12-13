"""Exports the vocals model for the Stems page's best mode: Mel-Band RoFormer, trained by Kimberley Jensen.

The weights (https://huggingface.co/KimberleyJSN/melbandroformer, MIT licence, see LICENSE-MELBAND-ROFORMER) are
loaded into lucidrains' MelBandRoformer (the bs-roformer package, MIT), which they were trained with. As for Demucs,
only the network between the spectrogram and the inverse spectrogram is exported, and the engine computes both
(engine/src/vocals.rs). The network takes a segment's spectrogram, [1, 4 (left re, left im, right re, right im),
1025 bins, frames], and returns a complex mask for each frequency of each of its 60 overlapping mel bands,
[1, len(FREQ_INDICES), frames, 2]; the engine averages the masks per frequency and applies them. The frequencies
each mask row belongs to go into model.json.

It also writes an 8-bit copy for browsers without a graphics card: its matrix weights are stored as 8-bit integers
(ONNX Runtime's dynamic quantization, one scale per output channel), so it is half the download and runs about 2.5
times faster on a processor. It is run with less overlap between segments (CPU_OVERLAP). On six MUSDB18 clips the
two changes together cost 0.07 dB of vocals SDR (12.94 to 12.87 dB), well within what nobody can hear.
"""

import hashlib
import sys
import urllib.request

import numpy as np
import onnxruntime as ort
import torch
from bs_roformer.mel_band_roformer import MelBandRoformer
from einops import pack, rearrange, unpack
from onnxruntime.quantization import QuantType, quantize_dynamic

# The checkpoint at a fixed revision of its repository, and its SHA-256.
URL = "https://huggingface.co/KimberleyJSN/melbandroformer/resolve/ac9b0614ab3cd7f77219e18ba494dfd93956c348/MelBandRoformer.ckpt"
SHA256 = "87201f4d31afb5bc79993230fc49446918425574db48c01c405e44f365c7559e"
NAME = "melband-roformer-vocals"
# The model's settings, from configs/config_vocals_mel_band_roformer.yaml in Kimberley Jensen's repository.
CONFIG = dict(
    dim=384, depth=6, stereo=True, num_stems=1, time_transformer_depth=1, freq_transformer_depth=1, num_bands=60,
    dim_head=64, heads=8, attn_dropout=0, ff_dropout=0, flash_attn=False, stft_n_fft=2048, stft_hop_length=441,
    stft_win_length=2048, stft_normalized=False, mask_estimator_depth=2, sample_rate=44100, dim_freqs_in=1025,
)
# Segments of 4 s, one every 2 s (num_overlap 2, as the model's own settings). Its own segments are 8 s, but there
# the attention over time needs about 5 GB, past what a browser gives WebAssembly (4 GB); 4 s peaks near 2.6 GB.
SEGMENT = 176_400
OVERLAP = 2
# The exported mask must match PyTorch's to within this, in dB. Lower than Demucs's 60 dB: 16-bit weights through
# six layers of attention land near 56 dB, a difference far below the vocals it shapes and nothing anyone can hear,
# and 32-bit weights would double the download, to about 920 MB.
MIN_SNR_DB = 50.0
# The 8-bit copy's segments overlap only by the fade (a tenth of a segment), so there are about 45% fewer of them.
CPU_OVERLAP = 10 / 9
# The 8-bit copy's mask must match PyTorch's to within this, in dB. Rounding every weight to 8 bits lands near 20 dB
# on the mask; through the band averaging and the mixture it changed the vocals by under 0.1 dB of SDR on real songs.
MIN_SNR_DB_8BIT = 14.0
# Frames in the export's test input: short, to keep the export's memory down. The frame count stays free.
TEST_FRAMES = 101


class Core(torch.nn.Module):
    """MelBandRoformer.forward() between the spectrogram and the mask, line for line."""

    def __init__(self, model):
        super().__init__()
        self.model = model

    def forward(self, spec):
        m = self.model
        x = rearrange(spec, "b (s c) f t -> b (f s) t c", s=2, c=2)
        x = rearrange(x[:, m.freq_indices], "b f t c -> b t (f c)")
        x = m.band_split(x)
        for time_transformer, freq_transformer in m.layers:
            x = rearrange(x, "b t f d -> b f t d")
            x, ps = pack([x], "* t d")
            (x,) = unpack(time_transformer(x), ps, "* t d")
            x = rearrange(x, "b f t d -> b t f d")
            x, ps = pack([x], "* f d")
            (x,) = unpack(freq_transformer(x), ps, "* f d")
        return rearrange(m.mask_estimators[0](x), "b t (f c) -> b f t c", c=2)


def fetch(cache):
    path = cache / f"{NAME}.ckpt"
    if not path.exists():
        cache.mkdir(parents=True, exist_ok=True)
        print(f"Downloading {URL}")
        urllib.request.urlretrieve(URL, path)
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    if digest != SHA256:
        sys.exit(f"{path}: SHA-256 {digest}, expected {SHA256}")
    return path


def snr_db(expected, got):
    return float(10 * np.log10(np.sum(expected**2) / max(np.sum((got - expected) ** 2), 1e-30)))


def export_vocals(out, cache, opset, store_half):
    """Exports the vocals model to out/<NAME>-<hash>.onnx and its 8-bit copy, both checked against PyTorch."""
    model = MelBandRoformer(**CONFIG)
    model.load_state_dict(torch.load(fetch(cache), map_location="cpu", weights_only=True))
    core = Core(model.eval()).eval()
    spec = torch.tensor(np.random.default_rng(1).standard_normal((1, 4, 1025, TEST_FRAMES)) * 10, dtype=torch.float32)
    full, half = cache / f"{NAME}-full.onnx", cache / f"{NAME}-half.onnx"
    dynamic = {"spec": {3: "frames"}, "mask": {2: "frames"}}
    torch.onnx.export(core, (spec,), str(full), input_names=["spec"], output_names=["mask"], opset_version=opset,
                      dynamo=False, dynamic_axes=dynamic)
    store_half(full, half)
    eight = cache / f"{NAME}-8bit.onnx"
    quantize_dynamic(str(full), str(eight), weight_type=QuantType.QInt8, op_types_to_quantize=["MatMul"],
                     per_channel=True)
    with torch.no_grad():
        expected = core(spec).numpy()
    half_entry, half_snr = write(out, half, expected, spec, MIN_SNR_DB, "")
    cpu_entry, cpu_snr = write(out, eight, expected, spec, MIN_SNR_DB_8BIT, "-8bit")
    shape = {
        "segment": SEGMENT,
        "overlap": OVERLAP,
        "nfft": CONFIG["stft_n_fft"],
        "hop": CONFIG["stft_hop_length"],
        "freqIndices": model.freq_indices.tolist(),
    }
    entry = half_entry | {"sources": ["vocals"], "snrDb": {"vocals": half_snr, "vocals 8-bit": cpu_snr}}
    return entry | {"cpu": cpu_entry | {"overlap": CPU_OVERLAP}}, shape


def write(out, path, expected, spec, min_snr, suffix):
    """Checks one exported copy's mask against PyTorch's and writes it to out/<NAME><suffix>-<hash>.onnx."""
    session = ort.InferenceSession(str(path), providers=["CPUExecutionProvider"])
    snr = snr_db(expected, session.run(None, {"spec": spec.numpy()})[0])
    print(f"{NAME}{suffix} against PyTorch: mask {snr:.1f} dB")
    if snr < min_snr:
        sys.exit(f"The exported vocals model{suffix} differs from PyTorch by more than {min_snr} dB allows.")
    data = path.read_bytes()
    name = f"{NAME}{suffix}-{hashlib.sha256(data).hexdigest()[:8]}.onnx"
    (out / name).write_bytes(data)
    print(f"Wrote {out / name} ({len(data) / 1e6:.1f} MB)")
    return {"file": name, "bytes": len(data)}, snr
