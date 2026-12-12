"""Builds Studio's grand piano from the Salamander Grand Piano V3 samples.

The Salamander Grand Piano (https://github.com/sfzinstruments/SalamanderGrandPiano)
is a Yamaha C5 recorded by Alexander Holm, released under CC-BY 3.0. It is
sampled every minor third with 16 velocity layers. This script keeps three
layers, shortens each note (long low notes, short high ones, with a fade),
and joins each layer's 30 notes into one MP3, so the page loads three files.

Usage, with numpy and ffmpeg (with libmp3lame) installed:

    python piano.py SALAMANDER_DIR ../../web/public/instruments/piano
"""

import sys

from pack import fit, layout, load, onset, write

# The velocity layers kept, and the highest MIDI velocity each one plays.
LAYERS = [("p", 5, 60), ("mf", 10, 95), ("f", 15, 127)]
NOTES = ["A", "C", "D#", "F#"]
# How long each note may ring, in seconds, by MIDI note: low notes ring longest.
LONG, MID, SHORT = 6.0, 4.5, 3.0
FADE = 0.4


def roots():
    """The sampled notes from A0 to C8, every minor third, as (MIDI note, file name stem)."""
    out = []
    for midi in range(21, 109, 3):
        octave = midi // 12 - 1
        out.append((midi, f"{NOTES[(midi - 21) % 12 // 3]}{octave}"))
    return out


def ring(midi):
    return LONG if midi < 48 else MID if midi < 72 else SHORT


def note(path, midi):
    x = load(path)
    return fit(x[onset(x) :], ring(midi), FADE)


def build(src, out):
    notes = roots()
    layers = {name: [note(f"{src}/Samples/{stem}v{v}.flac", midi) for midi, stem in notes] for name, v, _ in LAYERS}
    starts, _ = layout([ring(midi) for midi, _ in notes])
    manifest = {
        "name": "Grand piano",
        "credit": "Salamander Grand Piano V3 by Alexander Holm, CC-BY 3.0",
        "release": 0.25,
        "layers": [{"file": f"piano-{name}.mp3", "maxVelocity": top} for name, _, top in LAYERS],
        "zones": [{"root": midi, "start": s, "length": ring(midi)} for (midi, _), s in zip(notes, starts)],
    }
    write(out, "piano", layers, manifest)


if __name__ == "__main__":
    build(sys.argv[1], sys.argv[2])
