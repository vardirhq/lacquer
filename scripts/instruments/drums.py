"""Builds Studio's drum kit from Virtuosity Drums.

Virtuosity Drums (https://github.com/sfzinstruments/virtuosity_drums) is a jazz
kit recorded by Versilian Studios at Virtuosity Musical Instruments in Boston,
played by Austin McMahon, released under CC0. Each hit is recorded with
several microphones at many loudnesses. This script mixes the kick, snare and
overhead microphones (as the library's basic kit does), keeps three
loudnesses of each hit (the first round-robin take), shortens each to when it
has died away, and maps them to the General MIDI drum notes, so drum parts in
.mid files play the right drums.

Usage, with numpy and ffmpeg (with libmp3lame) installed:

    python drums.py VIRTUOSITY_DIR ../../web/public/instruments/drums
"""

import glob
import re
import sys

import numpy as np

from pack import RATE, fit, layout, load, onset, write

MICS = ["kickmic", "snaremic", "oh"]
LAYERS = [("p", 60), ("mf", 95), ("f", 127)]
# A hit lasts until it falls this far below its peak, but no longer than its limit.
TAIL_DB = -60
FADE = 0.15

# (folder, sound, name, root note, other notes it plays (shifted in pitch for the toms), longest seconds)
HITS = [
    ("kick", "kick_snon", "Kick", 36, [35], 1.5),
    ("snare", "snare_crossstick", "Side stick", 37, [], 1.0),
    ("snare", "snare_center", "Snare", 38, [], 1.8),
    ("snare", "snare_rimshot", "Rimshot", 40, [], 1.8),
    ("ltom", "ltom_center", "Low tom", 43, [41, 45], 2.5),
    ("hh", "hh_closed", "Closed hi-hat", 42, [], 1.0),
    ("hh", "hh_pedal", "Pedal hi-hat", 44, [], 1.0),
    ("hh", "hh_open", "Open hi-hat", 46, [], 3.0),
    ("htom", "htom_center", "High tom", 48, [47, 50], 2.5),
    ("crash", "crash_crash", "Crash", 49, [52, 57], 5.0),
    ("ride", "ride_ride", "Ride", 51, [], 4.5),
    ("ride", "ride_bell", "Ride bell", 53, [], 4.0),
    ("flatride", "flatride_crash", "Splash", 55, [], 4.0),
    ("flatride", "flatride_ride", "Flat ride", 59, [], 4.0),
]
# The closed and pedal hi-hat cut the open one short, as on a real hi-hat.
CHOKES = {"46": [42, 44]}


def layer_files(src, folder, sound):
    """The three loudnesses kept, softest first, as one file stem each.

    The softest recordings are near silent, so the layers come from the louder
    half: the middle one, three quarters of the way up, and the loudest.
    """
    names = glob.glob(f"{src}/Samples/oh/{folder}/oh_{sound}_vl*.flac")
    count = max(int(re.search(r"_vl(\d+)", n).group(1)) for n in names)
    picks = [1, 2, 3] if count <= 3 else [round(count * k) for k in (0.5, 0.75, 1)]
    rr = "_rr1" if any("_rr" in n for n in names) else ""
    return [f"{folder}/{{mic}}_{sound}_vl{v}{rr}.flac" for v in picks]


def mix(src, stem):
    """One loudness of a hit: the microphones added together."""
    xs = [load(f"{src}/Samples/{mic}/" + stem.format(mic=mic)) for mic in MICS]
    n = max(len(x) for x in xs)
    y = np.zeros((n, 2), dtype=np.float32)
    for x in xs:
        y[: len(x)] += x
    return y


def tail(x):
    """How long `x` lasts: until its level last reaches TAIL_DB below its peak."""
    level = np.abs(x).max(axis=1)
    loud = np.nonzero(level >= level.max() * 10 ** (TAIL_DB / 20))[0]
    return (loud[-1] + 1) / RATE


def build(src, out):
    hits = []
    for folder, sound, _, _, _, longest in HITS:
        takes = [mix(src, stem) for stem in layer_files(src, folder, sound)]
        start = min(onset(x) for x in takes)
        takes = [x[start:] for x in takes]
        length = round(min(longest, max(tail(x) for x in takes) + FADE), 2)
        hits.append(([fit(x, length, FADE) for x in takes], length))
    starts, _ = layout([length for _, length in hits])
    zones = []
    for (_, _, name, root, more, _), (_, length), start in zip(HITS, hits, starts):
        zones.append({"root": root, "keys": sorted([root, *more]), "name": name, "start": start, "length": length})
    manifest = {
        "name": "Drum kit",
        "credit": "Virtuosity Drums by Versilian Studios, CC0",
        "release": 0.1,
        "oneShot": True,
        "chokes": CHOKES,
        "layers": [{"file": f"drums-{name}.mp3", "maxVelocity": top} for name, top in LAYERS],
        "zones": zones,
    }
    layers = {name: [takes[i] for takes, _ in hits] for i, (name, _) in enumerate(LAYERS)}
    write(out, "drums", layers, manifest)


if __name__ == "__main__":
    build(sys.argv[1], sys.argv[2])
