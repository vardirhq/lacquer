/// <reference lib="webworker" />
/**
 * Loudness matching off the main thread: measures a track, or brings it to a
 * loudness target with gain and, only where peaks would go over, the limiter.
 */

import init, { analyze, match_level } from "../wasm/engine.js";
import { plain } from "./plain";
import type { Measured } from "./protocol";

export interface LevelJob {
  id: number;
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  /** A target in LUFS to match, or none to only measure. */
  target?: number;
  ceiling?: number;
}

export interface Leveled {
  left: Float32Array;
  right: Float32Array;
  output: Measured;
  gainDb: number;
  limitedDb: number;
}

export type LevelReply =
  { id: number; measured: Measured } | { id: number; leveled: Leveled } | { id: number; error: string };

const ready = init();
const reply = (msg: LevelReply, transfer: Transferable[] = []) => self.postMessage(msg, transfer);

function level(job: LevelJob, target: number): Leveled {
  const r = match_level(job.left, job.right, job.sampleRate, target, job.ceiling ?? -1);
  const out = { left: r.left(), right: r.right(), output: plain(r.output), gainDb: r.gain_db, limitedDb: r.limited_db };
  r.free();
  return out;
}

self.addEventListener("message", async (e: MessageEvent<LevelJob>) => {
  const job = e.data;
  try {
    await ready;
    if (job.target === undefined) {
      reply({ id: job.id, measured: plain(analyze(job.left, job.right, job.sampleRate)) });
      return;
    }
    const leveled = level(job, job.target);
    reply({ id: job.id, leveled }, [leveled.left.buffer, leveled.right.buffer]);
  } catch (err) {
    reply({ id: job.id, error: err instanceof Error ? err.message : String(err) });
  }
});
