/**
 * Gets a trial ready to play: decodes its versions, measures their
 * loudness, turns the louder ones down to match the quietest (so nothing
 * clips and louder can't win), and lines them up in time.
 */

import { measure } from "../../engine/measure";
import { offsetSeconds } from "../../lib/align";
import { decode } from "../../lib/audio";
import type { Stimulus, Trial } from "../../listen-state";

const pending = new Map<Trial, Promise<Stimulus[]>>();

async function build(trial: Trial): Promise<Stimulus[]> {
  const decoded: Omit<Stimulus, "gainDb" | "offset">[] = [];
  for (const source of trial.sources) {
    const audio = await decode(source.file);
    const { integratedLufs } = await measure(audio);
    if (!Number.isFinite(integratedLufs)) throw new Error(`“${source.file.name}” is silent or too short to measure.`);
    decoded.push({ ...source, audio, lufs: integratedLufs });
  }
  const quietest = Math.min(...decoded.map((d) => d.lufs));
  // Offsets against the first version, then shifted so none is negative:
  // the version that starts latest sets the shared timeline.
  const raw = decoded.map((d, i) => (i === 0 ? 0 : offsetSeconds(decoded[0].audio, d.audio)));
  const earliest = Math.min(...raw);
  return decoded.map((d, i) => ({ ...d, gainDb: quietest - d.lufs, offset: raw[i] - earliest }));
}

/** Prepares a trial, once; later calls get the same result. */
export function prepare(trial: Trial): Promise<Stimulus[]> {
  let p = pending.get(trial);
  if (!p) {
    p = build(trial).then((stimuli) => (trial.stimuli = stimuli));
    pending.set(trial, p);
  }
  return p;
}

/** Lets go of a finished trial's audio, keeping its scores and measurements. */
export function release(trial: Trial): void {
  pending.delete(trial);
  for (const s of trial.stimuli ?? [])
    s.audio = { left: new Float32Array(0), right: new Float32Array(0), sampleRate: 1 };
}
