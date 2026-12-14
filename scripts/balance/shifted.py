"""Mixes with one part moved by ±4 dB (rebuilt from the true stems), split by htdemucs_6s: the part's level, in LU.

Shows whether Balance's ranges notice a part that is too quiet or too loud. Usage:

    python shifted.py MUSDB_DIR shifted.csv TRACKS
"""

import csv
import glob
import sys

import numpy as np
import stempeg

from calib import PARTS, split
from calib_lib import lufs
from demucs.pretrained import get_model

SHIFT_DB = 4.0


def main(root, out_path, count):
    model = get_model("htdemucs_6s").eval()
    out = csv.writer(open(out_path, "w"))
    out.writerow(["track", "part", "shift", "true", "est"])
    for path in sorted(glob.glob(root + "/test/*.stem.mp4"))[:count]:
        stems, rate = stempeg.read_stems(path)
        parts = dict(zip(["drums", "bass", "other", "vocals"], stems[1:].astype(np.float64)))
        name = path.split("/")[-1][: -len(".stem.mp4")]
        for part in PARTS:
            for shift in (-SHIFT_DB, SHIFT_DB):
                gain = 10 ** (shift / 20)
                mix = sum(parts.values()) + (gain - 1) * parts[part]
                level = lufs(mix, rate)
                est = split(model, mix)[part]
                row = [lufs(gain * parts[part], rate) - level, lufs(est, rate) - level]
                out.writerow([name, part, shift, *(round(v, 2) for v in row)])
        print(name, flush=True)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2], int(sys.argv[3]))
