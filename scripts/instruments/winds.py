"""Builds Studio's brass and woodwinds from the Versilian Studios Chamber Orchestra 2 Community Edition.

VSCO 2 CE (https://github.com/sgossner/VSCO-2-CE) is by Versilian Studios,
released under CC0. Each instrument is one player's sustained notes (with
vibrato where it was recorded so), at the softest and loudest of the
loudnesses recorded. Each note loops while held (see sustained.py). Notes
are kept 4 seconds, a little shorter than the strings, to keep each
instrument near 1 MB.

Usage, with numpy and ffmpeg (with libmp3lame) installed:

    python winds.py VSCO_DIR ../../web/public/instruments
"""

import sys

from sustained import build, scan

CREDIT = "VSCO 2 Community Edition by Versilian Studios, CC0"
LENGTH = 4.0
# (folder name and pack name, what it is called, where the recordings are, how fast a note dies away once let go)
WINDS = [
    ("trumpet", "Trumpet", "Brass/Trumpet/sus", 0.2),
    ("trombone", "Trombone", "Brass/Tenor Trombone/sus", 0.25),
    ("horn", "French horn", "Brass/F Horn/sus", 0.3),
    ("tuba", "Tuba", "Brass/Tuba/sus", 0.3),
    ("flute", "Flute", "Woodwinds/Flute/susvib", 0.2),
    ("oboe", "Oboe", "Woodwinds/Oboe/Vib", 0.2),
    ("clarinet", "Clarinet", "Woodwinds/Clarinet/susLong", 0.2),
    ("bassoon", "Bassoon", "Woodwinds/Bassoon/sus", 0.25),
]

if __name__ == "__main__":
    src, out = sys.argv[1], sys.argv[2]
    only = sys.argv[3:]
    for name, title, folder, release in WINDS:
        if only and name not in only:
            continue
        info = {"name": title, "credit": CREDIT, "release": release}
        build(f"{out}/{name}", name, scan(f"{src}/{folder}"), info, LENGTH)
        print(name)
