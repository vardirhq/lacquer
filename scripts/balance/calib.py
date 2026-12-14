"""How loud the vocals, drums and bass sit against the whole song, in LU, on MUSDB18 clips.

For each track: the part's BS.1770 loudness less the mix's, for the true stem and for htdemucs_6s's estimate (the
model Balance splits with). Writes one row per track and part. Usage, with musdb, stempeg, demucs and scipy:

    python calib.py MUSDB_DIR levels.csv
"""

import csv
import glob
import sys

import numpy as np
import stempeg
import torch
from demucs.apply import apply_model
from demucs.pretrained import get_model

from calib_lib import lufs

PARTS = ["vocals", "drums", "bass"]


def split(model, mix):
    """The model's stems of `mix` [samples, 2], by name, as the page runs it (no random shifts, a quarter overlap)."""
    with torch.no_grad():
        est = apply_model(model, torch.tensor(mix.T[None], dtype=torch.float32), shifts=0, overlap=0.25)[0].numpy()
    return {n: est[i].T.astype(np.float64) for i, n in enumerate(model.sources)}


def main(root, out_path):
    model = get_model("htdemucs_6s").eval()
    out = csv.writer(open(out_path, "w"))
    out.writerow(["track", "subset", "part", "true", "est"])
    for path in sorted(glob.glob(root + "/*/*.stem.mp4")):
        stems, rate = stempeg.read_stems(path)  # mix, drums, bass, other, vocals
        mix = stems[0].astype(np.float64)
        true = dict(zip(["drums", "bass", "other", "vocals"], stems[1:].astype(np.float64)))
        est = split(model, mix)
        level = lufs(mix, rate)
        name, subset = path.split("/")[-1][: -len(".stem.mp4")], path.split("/")[-2]
        for part in PARTS:
            row = [lufs(true[part], rate) - level, lufs(est[part], rate) - level]
            out.writerow([name, subset, part, *(round(v, 2) for v in row)])
        print(name, flush=True)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
