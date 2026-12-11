"""Turns the per-track lines from measure.py into per-genre statistics: the
spread of loudness, dynamics and width, and the median tonal balance curve.

    python3 scripts/survey/summarize.py out.jsonl summary.json

Tracks are grouped three ways: by the dataset's own genre tag, by the genre
family Lacquer's classifier hears (only where it is sure, as the engine
decides), and by the named genre the classifier hears most.
"""

import json
import sys
from collections import defaultdict

import numpy as np

# The 31 ISO 1/3-octave band centres the engine measures (spectrum.rs).
BANDS = [20, 25, 31.5, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600, 2000,
         2500, 3150, 4000, 5000, 6300, 8000, 10000, 12500, 16000, 20000]
# Curves are levelled on their mean over 100 Hz-10 kHz, the range the engine's tilt uses.
LEVEL_FROM, LEVEL_TO = BANDS.index(100), BANDS.index(10000) + 1
# The classifier's family decides the style only above this share (GENRE_TRUST in profile.rs).
GENRE_TRUST = 0.5
# Quieter tracks are left out: near-silent clips and unfinished demos.
MIN_LUFS = -30.0
# A named genre needs this many tracks before it gets its own statistics.
MIN_TRACKS = 40
SCALARS = ["lufs", "lra", "plr", "crest", "true_peak", "tilt", "width", "bass_width"]
PERCENTILES = [10, 25, 50, 75, 90]


def spread(values):
    v = np.array([x for x in values if x is not None], dtype=float)
    if len(v) == 0:
        return None
    return {f"p{p}": round(float(np.percentile(v, p)), 2) for p in PERCENTILES}


def curves(tracks):
    """Median and quartiles of the levelled mid curve, and the median side level relative to the mid, per band."""
    mid = np.array([t["mid"] for t in tracks], dtype=float)
    mid -= mid[:, LEVEL_FROM:LEVEL_TO].mean(axis=1, keepdims=True)
    side = np.array([t["side"] for t in tracks], dtype=float) - np.array([t["mid"] for t in tracks], dtype=float)
    q = lambda a, p: [round(float(x), 2) for x in np.percentile(a, p, axis=0)]
    return {"mid_p25": q(mid, 25), "mid_p50": q(mid, 50), "mid_p75": q(mid, 75), "side_minus_mid_p50": q(side, 50)}


def bin_slope(curve):
    """Slope of a 1/3-octave curve from 100 Hz to 4 kHz in dB per octave, converted to per-FFT-bin levels (bands
    widen 3 dB per octave), as Pestana et al. (AES 2013) report it: about -5 for number-one singles."""
    f = np.array(BANDS[LEVEL_FROM : BANDS.index(4000) + 1], dtype=float)
    level = np.array(curve[LEVEL_FROM : BANDS.index(4000) + 1]) - 10 * np.log10(f)
    return round(float(np.polyfit(np.log2(f), level, 1)[0]), 2)


def stats(tracks):
    out = {"tracks": len(tracks)}
    out.update({k: spread(t.get(k) for t in tracks) for k in SCALARS})
    out.update(curves(tracks))
    out["bin_slope_100_4k"] = bin_slope(out["mid_p50"])
    return out


def group(tracks, key):
    groups = defaultdict(list)
    for t in tracks:
        k = key(t)
        if k:
            groups[k].append(t)
    return groups


def main(in_path, out_path):
    with open(in_path) as f:
        rows = [json.loads(line) for line in f if line.strip()]
    tracks = [t for t in rows if t["lufs"] is not None and t["lufs"] >= MIN_LUFS and None not in t["mid"]]
    by_dataset = group(tracks, lambda t: t["dataset_genre"])
    by_family = group(tracks, lambda t: t["family"] if t["family_share"] and t["family_share"] >= GENRE_TRUST else "")
    by_named = group(tracks, lambda t: t["top_genres"][0][0] if t["top_genres"] else "")
    summary = {
        "bands_hz": BANDS,
        "tracks_measured": len(rows),
        "tracks_used": len(tracks),
        "all": stats(tracks),
        "by_dataset_genre": {k: stats(v) for k, v in sorted(by_dataset.items())},
        "by_family": {k: stats(v) for k, v in sorted(by_family.items())},
        "by_named_genre": {k: stats(v) for k, v in sorted(by_named.items()) if len(v) >= MIN_TRACKS},
    }
    with open(out_path, "w") as f:
        json.dump(summary, f, indent=1)
    report(summary)


def report(summary):
    """Prints a markdown table of the main figures for each group."""
    print(f"{summary['tracks_used']} of {summary['tracks_measured']} tracks used\n")
    print("| Group | Tracks | LUFS p50 | LRA p50 | PLR p10 / p50 | Crest p10 / p50 | Tilt p50 | Bin slope | Width p50 |")
    print("| --- | --- | --- | --- | --- | --- | --- | --- | --- |")
    sections = [("all", {"All": summary["all"]})] + [(s, summary[s]) for s in ("by_dataset_genre", "by_family", "by_named_genre")]
    for section, groups in sections:
        for name, s in groups.items():
            label = name if section == "all" else f"{section.removeprefix('by_')}: {name}"
            print(f"| {label} | {s['tracks']} | {s['lufs']['p50']} | {s['lra']['p50']} | {s['plr']['p10']} / "
                  f"{s['plr']['p50']} | {s['crest']['p10']} / {s['crest']['p50']} | {s['tilt']['p50']} | {s['bin_slope_100_4k']} | "
                  f"{s['width']['p50']} |")


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    main(*sys.argv[1:])
