"""Builds Studio's strings from the Versilian Studios Chamber Orchestra 2 Community Edition.

VSCO 2 CE (https://github.com/sgossner/VSCO-2-CE) is by Versilian Studios,
released under CC0. This script plays each part of the range on the section
that plays it best: the solo double bass at the bottom, then the cello,
viola and violin sections, all sustained with vibrato, at two loudnesses.

A note can be held longer than its recording, so each one loops: the script
cross-fades the end of a steady stretch into its start, and the manifest
says where the loop is. Every note is brought to the same level, the soft
layer a fixed step below the loud one.

Usage, with numpy and ffmpeg (with libmp3lame) installed:

    python strings.py VSCO_DIR ../../web/public/instruments/strings
"""

import glob
import re
import sys

import numpy as np

from pack import RATE, fit, layout, load, onset, write

LAYERS = [("p", 80), ("f", 127)]
NAMES = {"C": 0, "C#": 1, "D": 2, "D#": 3, "E": 4, "F": 5, "F#": 6, "G": 7, "G#": 8, "A": 9, "A#": 10, "B": 11}
# (folder, file name pattern with {note} and {layer}, the two layers' names, the lowest and highest root it plays)
SECTIONS = [
    ("Strings/Solo Contrabass/SusVib", "BKCtbss_SusVib_{note}_{layer}_rr1.wav", ("v1", "v3"), 0, 35),
    ("Strings/Cello Section/susvib", "susvib_{note}_{layer}_1.wav", ("v1", "v3"), 36, 52),
    ("Strings/Viola Section/susvib", "ViolaEns_susvib_{note}_{layer}_1.wav", ("v1", "v2"), 53, 59),
    ("Strings/Violin Section/susVib", "VlnEns_susVib_{note}_{layer}.wav", ("v1", "v2"), 60, 127),
]
# Each note keeps this much, and loops from LOOP_START to its end, cross-fading over XFADE, all in seconds.
LENGTH = 5.0
LOOP_START = 1.6
XFADE = 0.4
# After the loop's end, each note goes on as it would after jumping back, then fades: the encoder then
# sees no sudden stop at the loop's end, which it would smear into a click.
POST = 0.15
# The level over the loop, as RMS, every note is brought to: the soft layer SOFT_DB below the loud one.
# The recordings differ by 7 to 19 dB from section to section; a fixed step sounds even across the range.
TARGET_RMS = 0.1
SOFT_DB = -8


def midi(note):
    """VSCO names notes with middle C as C3: A3 is 440 Hz."""
    m = re.fullmatch(r"([A-G]#?)(-?\d)", note)
    return (int(m.group(2)) + 2) * 12 + NAMES[m.group(1)]


def notes(src):
    """Every root the ensemble plays, as (MIDI note, [one file per layer]), lowest first."""
    out = []
    for folder, pattern, layer_names, lo, hi in SECTIONS:
        first = pattern.format(note="*", layer=layer_names[0])
        for path in glob.glob(f"{src}/{folder}/{first}"):
            note = re.fullmatch(pattern.format(note="(.+)", layer=layer_names[0]), path.split("/")[-1]).group(1)
            if lo <= midi(note) <= hi:
                out.append((midi(note), [f"{src}/{folder}/{pattern.format(note=note, layer=n)}" for n in layer_names]))
    return sorted(out)


def looped(x):
    """`x` cut to LENGTH, with its end cross-faded into the stretch before LOOP_START, so it can jump back there.

    POST seconds of what follows LOOP_START come after the end, fading out.
    """
    y = fit(x, LENGTH, 0)
    end, start, n = int(LENGTH * RATE), int(LOOP_START * RATE), int(XFADE * RATE)
    w = np.sqrt(np.linspace(0, 1, n))[:, None]
    y[end - n : end] = y[end - n : end] * np.sqrt(1 - w**2) + y[start - n : start] * w
    post = y[start : start + int(POST * RATE)] * np.linspace(1, 0, int(POST * RATE))[:, None]
    return np.concatenate([y, post])


def build(src, out):
    roots, layers = [], {name: [] for name, _ in LAYERS}
    for root, paths in notes(src):
        takes = [load(p) for p in paths]
        takes = [x[onset(x) :] for x in takes]
        for (name, _), x, db in zip(LAYERS, takes, (SOFT_DB, 0)):
            loop = x[int(LOOP_START * RATE) : int(LENGTH * RATE)]
            gain = TARGET_RMS * 10 ** (db / 20) / np.sqrt(np.mean(loop**2))
            layers[name].append(looped(x * gain))
        roots.append(root)
    starts, _ = layout([LENGTH + POST] * len(roots))
    zones = [
        {"root": r, "start": s, "length": LENGTH, "loopStart": LOOP_START, "loopEnd": LENGTH}
        for r, s in zip(roots, starts)
    ]
    manifest = {
        "name": "Strings",
        "credit": "VSCO 2 Community Edition by Versilian Studios, CC0",
        "release": 0.35,
        "layers": [{"file": f"strings-{name}.mp3", "maxVelocity": top} for name, top in LAYERS],
        "zones": zones,
    }
    write(out, "strings", layers, manifest)


if __name__ == "__main__":
    build(sys.argv[1], sys.argv[2])
