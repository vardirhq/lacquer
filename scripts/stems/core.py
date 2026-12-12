"""The part of HTDemucs that is exported: everything between the spectrogram and the inverse spectrogram.

HTDemucs.forward() (demucs/htdemucs.py) also computes the STFT of the mix and the inverse STFT of the result. ONNX
can't express the inverse, and the browser does both faster in the engine, so this module takes the mix and its
spectrogram (real and imaginary parts as channels) and returns, per source, the spectrogram and the time-branch
waveform. The page adds the inverse STFT of the first to the second. The code follows forward() line for line.
"""

import torch
from einops import rearrange


def _normalise(x, dims):
    mean = x.mean(dim=dims, keepdim=True)
    std = x.std(dim=dims, keepdim=True)
    return (x - mean) / (1e-5 + std), mean, std


class Core(torch.nn.Module):
    def __init__(self, model):
        super().__init__()
        self.m = model

    def _encode(self, x, xt):
        m = self.m
        saved, saved_t, lengths, lengths_t = [], [], [], []
        for idx, encode in enumerate(m.encoder):
            lengths.append(x.shape[-1])
            inject = None
            if idx < len(m.tencoder):
                lengths_t.append(xt.shape[-1])
                tenc = m.tencoder[idx]
                xt = tenc(xt)
                if not tenc.empty:
                    saved_t.append(xt)
                else:
                    inject = xt
            x = encode(x, inject)
            if idx == 0 and m.freq_emb is not None:
                frs = torch.arange(x.shape[-2], device=x.device)
                emb = m.freq_emb(frs).t()[None, :, :, None].expand_as(x)
                x = x + m.freq_emb_scale * emb
            saved.append(x)
        return x, xt, (saved, saved_t, lengths, lengths_t)

    def _bottom(self, x, xt):
        m = self.m
        f = x.shape[2]
        if m.bottom_channels:
            x = rearrange(m.channel_upsampler(rearrange(x, "b c f t-> b c (f t)")), "b c (f t)-> b c f t", f=f)
            xt = m.channel_upsampler_t(xt)
        x, xt = m.crosstransformer(x, xt)
        if m.bottom_channels:
            x = rearrange(m.channel_downsampler(rearrange(x, "b c f t-> b c (f t)")), "b c (f t)-> b c f t", f=f)
            xt = m.channel_downsampler_t(xt)
        return x, xt

    def _decode(self, x, xt, state):
        m = self.m
        saved, saved_t, lengths, lengths_t = state
        offset = m.depth - len(m.tdecoder)
        for idx, decode in enumerate(m.decoder):
            x, pre = decode(x, saved.pop(-1), lengths.pop(-1))
            if idx >= offset:
                tdec = m.tdecoder[idx - offset]
                length_t = lengths_t.pop(-1)
                if tdec.empty:
                    xt, _ = tdec(pre[:, :, 0], None, length_t)
                else:
                    xt, _ = tdec(xt, saved_t.pop(-1), length_t)
        return x, xt

    def forward(self, mix, mag):
        batch, _, bins, frames = mag.shape
        sources = len(self.m.sources)
        x, mean, std = _normalise(mag, (1, 2, 3))
        xt, meant, stdt = _normalise(mix, (1, 2))
        x, xt, state = self._encode(x, xt)
        x, xt = self._bottom(x, xt)
        x, xt = self._decode(x, xt, state)
        spec = x.view(batch, sources, -1, bins, frames) * std[:, None] + mean[:, None]
        wave = xt.view(batch, sources, -1, mix.shape[-1]) * stdt[:, None] + meant[:, None]
        return spec, wave
