/**
 * Splits that haven't finished, so one can pick up where it stopped: phones
 * pause a page soon after the screen goes off, and may throw it away. Each
 * segment the models finish is kept in this browser's IndexedDB as it is
 * done, keyed by the song's samples, the mode and the models, so splitting
 * the same song the same way again uses the kept segments instead of
 * running the model on them. They are removed once the split finishes; only
 * the latest few unfinished splits are kept. Nothing leaves the machine.
 */

import { request } from "../lib/idb";
import type { StemMode } from "./model";

export interface Unfinished {
  id: string;
  /** The song's file name, and the file itself when the Stems page started it (to carry on from the list). */
  name: string;
  file?: File;
  mode: StemMode;
  startedAt: number;
  /** How much was done when it stopped, 0–1. */
  done: number;
}

/** Kept segments of one model's run over the song. */
export interface Checkpoint {
  load(segment: number, length: number): Promise<Float32Array | undefined>;
  save(segment: number, out: Float32Array): Promise<void>;
}

/** How many unfinished splits are kept: a Best split of a 4-minute song keeps up to about 500 MB. */
const KEEP = 3;
const JOB = "job|";
const DONE = "done|";
const SEG = "seg|";

const run = <T>(mode: IDBTransactionMode, act: (s: IDBObjectStore) => IDBRequest<T>) =>
  request("stems-progress", mode, act);
const prefixed = (prefix: string) => IDBKeyRange.bound(prefix, `${prefix}￿`);

/** An id for splitting `song` (at the models' rate) this way: FNV-1a over every sample's bits. */
export function splitKey(song: Float32Array[], mode: StemMode, models: string[]): string {
  let h = 0x811c9dc5;
  for (const ch of song) {
    const bits = new Uint32Array(ch.buffer, ch.byteOffset, ch.length);
    for (let i = 0; i < bits.length; i++) h = Math.imul(h ^ bits[i], 0x01000193);
  }
  return `${mode}|${models.join("+")}|${song[0].length}|${(h >>> 0).toString(16)}`;
}

/** The unfinished splits, newest first. */
export async function unfinishedList(): Promise<Unfinished[]> {
  const jobs = await run<Unfinished[]>("readonly", (s) => s.getAll(prefixed(JOB)));
  const keys = await run<IDBValidKey[]>("readonly", (s) => s.getAllKeys(prefixed(DONE)));
  const values = await run<number[]>("readonly", (s) => s.getAll(prefixed(DONE)));
  const done = new Map(keys.map((k, i) => [String(k), values[i]]));
  const list = jobs.map((j) => ({ ...j, done: done.get(DONE + j.id) ?? 0 }));
  list.sort((a, b) => b.startedAt - a.startedAt);
  return list;
}

export const loadUnfinished = (id: string) => run<Unfinished | undefined>("readonly", (s) => s.get(JOB + id));

/** Removes an unfinished split and its segments. */
export async function forget(id: string): Promise<void> {
  await run("readwrite", (s) => s.delete(prefixed(`${SEG}${id}|`)));
  await run("readwrite", (s) => s.delete(DONE + id));
  await run("readwrite", (s) => s.delete(JOB + id));
}

/** Notes a split as started (or started again), and drops the oldest others past the few kept. */
export async function begin(job: Omit<Unfinished, "done" | "startedAt">): Promise<boolean> {
  const before = await loadUnfinished(job.id);
  await run("readwrite", (s) => s.put({ ...job, startedAt: Date.now(), file: job.file ?? before?.file }, JOB + job.id));
  const others = (await unfinishedList()).filter((j) => j.id !== job.id);
  for (const old of others.slice(KEEP - 1)) await forget(old.id);
  return before !== undefined;
}

export async function setDone(id: string, done: number): Promise<void> {
  await run("readwrite", (s) => s.put(done, DONE + id));
}

/** The kept segments of model `part` of split `id`. Saving stops quietly if the browser runs out of room. */
export function checkpoint(id: string, part: number): Checkpoint {
  let saving = true;
  const key = (segment: number) => `${SEG}${id}|${part}|${segment}`;
  return {
    async load(segment, length) {
      const out = await run<unknown>("readonly", (s) => s.get(key(segment))).catch(() => undefined);
      return out instanceof Float32Array && out.length === length ? out : undefined;
    },
    async save(segment, out) {
      if (!saving) return;
      await run("readwrite", (s) => s.put(out, key(segment))).catch(() => void (saving = false));
    },
  };
}
