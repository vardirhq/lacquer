"""Measures every track of a Free Music Archive (FMA) audio zip with the
engine's `survey` example and appends one JSON line per track, with the
dataset's own genre tag added. Only numbers are written, never audio.

    cd engine && cargo build --release --example survey
    python3 scripts/survey/measure.py fma_small.zip fma_metadata.zip out.jsonl

Runs one track per CPU core and can be stopped and restarted: tracks already
in the output file are skipped.
"""

import csv
import io
import json
import os
import subprocess
import sys
import zipfile
from concurrent.futures import ThreadPoolExecutor

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
SURVEY = os.path.join(ROOT, "engine", "target", "release", "examples", "survey")
DECODE = ["ffmpeg", "-loglevel", "error", "-i", "pipe:0", "-f", "f32le", "-ac", "2", "-ar", "44100", "pipe:1"]


def genre_tags(metadata_zip):
    """Track id -> the FMA top-level genre ("genre_top"), from tracks.csv."""
    with zipfile.ZipFile(metadata_zip) as z:
        name = next(n for n in z.namelist() if os.path.basename(n) == "tracks.csv")
        rows = csv.reader(io.TextIOWrapper(z.open(name), encoding="utf-8"))
        group, field = next(rows), next(rows)
        next(rows)  # the "track_id" header row
        col = next(i for i, (g, f) in enumerate(zip(group, field)) if g == "track" and f == "genre_top")
        return {int(r[0]): r[col] for r in rows if len(r) > col}


def measure(audio, track_id):
    """Decodes one track with ffmpeg and measures it; None if either fails."""
    pcm = subprocess.run(DECODE, input=audio, capture_output=True)
    if pcm.returncode != 0 or not pcm.stdout:
        return None
    out = subprocess.run([SURVEY, str(track_id)], input=pcm.stdout, capture_output=True)
    line = out.stdout.decode().strip()
    return json.loads(line) if out.returncode == 0 and line else None


def done_ids(path):
    if not os.path.exists(path):
        return set()
    with open(path) as f:
        return {int(json.loads(line)["id"]) for line in f if line.strip()}


def main(audio_zip, metadata_zip, out_path):
    tags = genre_tags(metadata_zip)
    done = done_ids(out_path)
    with zipfile.ZipFile(audio_zip) as z:
        names = [n for n in z.namelist() if n.endswith(".mp3") and int(os.path.basename(n)[:-4]) not in done]

        def one(name):
            track_id = int(os.path.basename(name)[:-4])
            result = measure(z.read(name), track_id)
            if result is not None:
                result["dataset_genre"] = tags.get(track_id, "")
            return name, result

        print(f"{len(done)} measured already, {len(names)} to go", file=sys.stderr)
        with open(out_path, "a") as out, ThreadPoolExecutor(os.cpu_count()) as pool:
            for i, (name, result) in enumerate(pool.map(one, names), 1):
                if result is None:
                    print(f"skipped {name}", file=sys.stderr)
                    continue
                out.write(json.dumps(result) + "\n")
                if i % 200 == 0:
                    out.flush()
                    print(f"{i}/{len(names)}", file=sys.stderr)


if __name__ == "__main__":
    if len(sys.argv) != 4:
        sys.exit(__doc__)
    main(*sys.argv[1:])
