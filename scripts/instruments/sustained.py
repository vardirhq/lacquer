"""What the sustained instruments share (strings, brass, woodwinds): VSCO 2 CE's
file names, finding the steady part of each note, and looping it.

A note can be held longer than its recording, so each one loops: the end of
a steady stretch is cross-faded into its start, and the manifest says where
the loop is. After the loop's end the note goes on as it would after jumping
back, then fades: the MP3 encoder then sees no sudden stop there, which it
would smear into a click. The slow trend in level over the loop is taken
out, so a held note doesn't pulse. Every note is brought to the same level,
the soft layer a fixed step below the loud one, so the range sounds even.
"""

import glob
import re

import numpy as np

from pack import RATE, fit, layout, load, onset, write

LAYERS = [("p", 80), ("f", 127)]
NAMES = {"C": 0, "C#": 1, "D": 2, "D#": 3, "E": 4, "F": 5, "F#": 6, "G": 7, "G#": 8, "A": 9, "A#": 10, "B": 11}
# The longest each note is kept, where its loop starts, and the cross-fade, in seconds.
LENGTH = 5.0
LOOP_START = 1.6
XFADE = 0.4
POST = 0.15
# A note is held while its level stays above this fraction of its usual level; the loop ends before it falls.
HELD = 0.5
FRAME = 0.05
TARGET_RMS = 0.1
SOFT_DB = -8


def midi(note):
    """VSCO names notes with middle C as C3: A3 is 440 Hz."""
    m = re.fullmatch(r"([A-G]#?)(-?\d)", note)
    return (int(m.group(2)) + 2) * 12 + NAMES[m.group(1)]


def scan(folder, lo=0, hi=127):
    """The notes recorded in `folder` from `lo` to `hi`, as {MIDI note: (softest file, loudest file)}.

    Files are named like Name_A#2_v1_rr1.wav: the note, then the loudness. Of
    several takes, the first (by name) is kept.
    """
    found = {}
    for path in sorted(glob.glob(f"{folder}/*.wav")):
        m = re.search(r"_([A-G]#?-?\d)_v(\d+)", path.split("/")[-1])
        note, layer = midi(m.group(1)), int(m.group(2))
        if lo <= note <= hi:
            found.setdefault(note, {}).setdefault(layer, path)
    return {note: (layers[min(layers)], layers[max(layers)]) for note, layers in found.items()}


def held(x):
    """How long the note is held, in seconds: until its level last falls below HELD of its median level."""
    n = int(FRAME * RATE)
    frames = np.sqrt(np.mean(x[: len(x) // n * n].reshape(-1, n, 2) ** 2, axis=(1, 2)))
    steady = np.nonzero(frames >= HELD * np.median(frames))[0]
    return (steady[-1] + 1) * FRAME


def level_out(x, loop_start, length):
    """`x` with the steady trend in its level over the loop taken out, so a held note doesn't swell or sag each time
    it loops. Before the loop it is untouched; faster changes, such as vibrato, stay."""
    n = int(FRAME * RATE)
    a, b = int(loop_start * RATE), int(length * RATE)
    frames = x[a : a + (b - a) // n * n].reshape(-1, n, 2)
    db = 20 * np.log10(np.sqrt(np.mean(frames**2, axis=(1, 2))) + 1e-9)
    slope = np.polyfit(np.arange(len(db)) * FRAME, db, 1)[0]
    t = np.maximum(0, np.arange(len(x)) / RATE - loop_start)
    return x * (10 ** (-slope * t / 20))[:, None]


def looped(x, length, loop_start):
    """`x` cut to `length`, its end cross-faded into the stretch before `loop_start`, then POST seconds more."""
    y = fit(x, length, 0)
    end, start = int(length * RATE), int(loop_start * RATE)
    n = min(int(XFADE * RATE), start)
    w = np.sqrt(np.linspace(0, 1, n))[:, None]
    y[end - n : end] = y[end - n : end] * np.sqrt(1 - w**2) + y[start - n : start] * w
    post = y[start : start + int(POST * RATE)] * np.linspace(1, 0, int(POST * RATE))[:, None]
    return np.concatenate([y, post])


def zone(paths, longest):
    """One note at both loudnesses, looped, and its length and loop start."""
    takes = [load(p) for p in paths]
    takes = [x[onset(x) :] for x in takes]
    length = round(min(longest, *(held(x) for x in takes)), 2)
    loop_start = round(min(LOOP_START, length * 0.4), 2)
    takes = [level_out(x, loop_start, length) for x in takes]
    out = []
    for x, db in zip(takes, (SOFT_DB, 0)):
        loop = x[int(loop_start * RATE) : int(length * RATE)]
        out.append(looped(x * TARGET_RMS * 10 ** (db / 20) / np.sqrt(np.mean(loop**2)), length, loop_start))
    return out, length, loop_start


def build(out, name, notes, info, longest=LENGTH):
    """Writes the pack `name` to `out` from `notes` ({MIDI note: (soft file, loud file)}); `info` names it."""
    roots, layers, zones = sorted(notes), {layer: [] for layer, _ in LAYERS}, []
    made = [zone(notes[r], longest) for r in roots]
    starts, _ = layout([length + POST for _, length, _ in made])
    for root, (takes, length, loop_start), start in zip(roots, made, starts):
        for (layer, _), x in zip(LAYERS, takes):
            layers[layer].append(x)
        zones.append({"root": root, "start": start, "length": length, "loopStart": loop_start, "loopEnd": length})
    manifest = {
        **info,
        "layers": [{"file": f"{name}-{layer}.mp3", "maxVelocity": top} for layer, top in LAYERS],
        "zones": zones,
    }
    write(out, name, layers, manifest)
