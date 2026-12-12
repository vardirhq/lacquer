"""Builds Studio's strings from the Versilian Studios Chamber Orchestra 2 Community Edition.

VSCO 2 CE (https://github.com/sgossner/VSCO-2-CE) is by Versilian Studios,
released under CC0. This script plays each part of the range on the section
that plays it best: the solo double bass at the bottom, then the cello,
viola and violin sections, all sustained with vibrato, at two loudnesses.
Each note loops while held (see sustained.py).

Usage, with numpy and ffmpeg (with libmp3lame) installed:

    python strings.py VSCO_DIR ../../web/public/instruments/strings
"""

import sys

from sustained import build, scan

# (folder, the lowest and highest root it plays)
SECTIONS = [
    ("Strings/Solo Contrabass/SusVib", 0, 35),
    ("Strings/Cello Section/susvib", 36, 52),
    ("Strings/Viola Section/susvib", 53, 59),
    ("Strings/Violin Section/susVib", 60, 127),
]
INFO = {"name": "Strings", "credit": "VSCO 2 Community Edition by Versilian Studios, CC0", "release": 0.35}

if __name__ == "__main__":
    src, out = sys.argv[1], sys.argv[2]
    notes = {}
    for folder, lo, hi in SECTIONS:
        notes.update(scan(f"{src}/{folder}", lo, hi))
    build(out, "strings", notes, INFO)
