"""Builds Studio's grand piano from the Salamander Grand Piano V3 samples.

The Salamander Grand Piano (https://github.com/sfzinstruments/SalamanderGrandPiano)
is a Yamaha C5 recorded by Alexander Holm, released under CC-BY 3.0. It is
sampled every minor third with 16 velocity layers. This script keeps three
layers, shortens each note (long low notes, short high ones, with a fade),
and joins each layer's 30 notes into one MP3, so the page loads three files.

Each MP3 starts with a short loud tone: the page finds it to learn how much
silence the MP3 encoder added at the start, then finds every note from the
starts in the manifest.

Usage, with numpy and ffmpeg (with libmp3lame) installed:

    python piano.py SALAMANDER_DIR ../../web/public/instruments/piano
"""

import json
import os
import subprocess
import sys

import numpy as np

RATE = 44100
# The velocity layers kept, and the highest MIDI velocity each one plays.
LAYERS = [("p", 5, 60), ("mf", 10, 95), ("f", 15, 127)]
NOTES = ["A", "C", "D#", "F#"]
# How long each note may ring, in seconds, by MIDI note: low notes ring longest.
LONG, MID, SHORT = 6.0, 4.5, 3.0
FADE = 0.4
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


def roots():
    """The sampled notes from A0 to C8, every minor third, as (MIDI note, file name stem)."""
    out = []
    for midi in range(21, 109, 3):
        octave = midi // 12 - 1
        out.append((midi, f"{NOTES[(midi - 21) % 12 // 3]}{octave}"))
    return out


def ring(midi):
    return LONG if midi < 48 else MID if midi < 72 else SHORT


def load(path):
    raw = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", path, "-ar", str(RATE), "-ac", "2", "-f", "f32le", "-"],
        check=True,
        capture_output=True,
    ).stdout
    return np.frombuffer(raw, dtype=np.float32).reshape(-1, 2)


def note(path, midi):
    x = load(path)
    level = np.abs(x).max(axis=1)
    start = max(0, int(np.argmax(level >= ONSET * level.max())) - int(PRE_ONSET * RATE))
    n = int(ring(midi) * RATE)
    x = x[start : start + n].copy()
    fade = min(len(x), int(FADE * RATE))
    x[len(x) - fade :] *= np.linspace(1, 0, fade)[:, None]
    return x


def build(src, out):
    notes = roots()
    layers = {name: [note(f"{src}/Samples/{stem}v{v}.flac", midi) for midi, stem in notes] for name, v, _ in LAYERS}
    scale = 10 ** (PEAK_DBFS / 20) / max(np.abs(x).max() for xs in layers.values() for x in xs)
    zones, at = [], LEAD_S
    for midi, _ in notes:
        zones.append({"root": midi, "start": round(at, 4), "length": ring(midi)})
        at += ring(midi) + GAP
    marker = MARKER_LEVEL * np.sin(2 * np.pi * 1000 * np.arange(int(MARKER_S * RATE)) / RATE)
    os.makedirs(out, exist_ok=True)
    for name, _, _ in LAYERS:
        y = np.zeros((int(at * RATE) + RATE // 10, 2), dtype=np.float32)
        y[: len(marker)] = marker[:, None]
        for z, x in zip(zones, layers[name]):
            i = int(round(z["start"] * RATE))
            y[i : i + len(x)] += x * scale
        encode(y, f"{out}/piano-{name}.mp3")
    manifest = {
        "name": "Grand piano",
        "credit": "Salamander Grand Piano V3 by Alexander Holm, CC-BY 3.0",
        "release": 0.25,
        "layers": [{"file": f"piano-{name}.mp3", "maxVelocity": top} for name, _, top in LAYERS],
        "zones": zones,
    }
    with open(f"{out}/piano.json", "w") as f:
        json.dump(manifest, f, indent=1)


def encode(y, path):
    subprocess.run(
        ["ffmpeg", "-v", "error", "-y", "-f", "f32le", "-ar", str(RATE), "-ac", "2", "-i", "-"]
        + ["-c:a", "libmp3lame", "-b:a", BITRATE, path],
        input=y.astype(np.float32).tobytes(),
        check=True,
    )


if __name__ == "__main__":
    build(sys.argv[1], sys.argv[2])
