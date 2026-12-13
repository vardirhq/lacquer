/**
 * Splits kept in this browser's IndexedDB, so a song needn't be split again:
 * the original file and the model's stems at the song's rate, as 32-bit
 * floats, with the beat grid. The last few are kept; the oldest go first,
 * also when the browser runs short of space. Nothing leaves the machine.
 */

import type { BeatGrid } from "../engine/stems";
import { request } from "../lib/idb";
import type { StemMode } from "./model";

export interface SplitInfo {
  /** The original file's name, size and date, and the mode, so the same split of the same file replaces it. */
  id: string;
  name: string;
  /** Kept splits from before there were modes have none: they are "standard". */
  mode?: StemMode;
  savedAt: number;
  duration: number;
  sampleRate: number;
  sources: string[];
  grid?: BeatGrid;
  bytes: number;
}

export interface SavedSplit extends SplitInfo {
  file: File;
  /** Every stem's left then right channel, in the order of `sources`, as 32-bit floats. */
  stems: Blob;
}

/** How many splits are kept. A 4-minute song's split takes about 400 MB. */
const MAX_SPLITS = 4;

const run = <T>(mode: IDBTransactionMode, act: (s: IDBObjectStore) => IDBRequest<T>) =>
  request("stems-splits", mode, act);

export const splitId = (file: File, mode: StemMode) => `${file.name}|${file.size}|${file.lastModified}|${mode}`;

/** The kept splits, newest first, without their audio. */
export async function splitList(): Promise<SplitInfo[]> {
  const all = await run<SavedSplit[]>("readonly", (s) => s.getAll());
  const list = all.map(({ file: _file, stems: _stems, ...info }): SplitInfo => info);
  list.sort((a, b) => b.savedAt - a.savedAt);
  return list;
}

export const loadSplit = (id: string) => run<SavedSplit | undefined>("readonly", (s) => s.get(id));

export async function deleteSplit(id: string): Promise<void> {
  await run("readwrite", (s) => s.delete(id));
}

const isQuota = (err: unknown) => err instanceof DOMException && err.name === "QuotaExceededError";

/**
 * Keeps `split`, replacing an earlier split of the same file and making room
 * by removing the oldest. False if the browser has no room even then.
 */
export async function keepSplit(split: SavedSplit): Promise<boolean> {
  const others = (await splitList()).filter((s) => s.id !== split.id);
  for (const old of others.slice(MAX_SPLITS - 1)) await deleteSplit(old.id);
  const left = others.slice(0, MAX_SPLITS - 1);
  for (;;) {
    try {
      await run("readwrite", (s) => s.put(split, split.id));
      return true;
    } catch (err) {
      const oldest = left.pop();
      if (!isQuota(err) || !oldest) return false;
      await deleteSplit(oldest.id);
    }
  }
}

/** A split's stems as `[source][channel]` arrays, read from storage. */
export async function stemsOf(split: SavedSplit): Promise<Float32Array[][]> {
  const all = new Float32Array(await split.stems.arrayBuffer());
  const per = all.length / (split.sources.length * 2);
  return split.sources.map((_, s) => [0, 1].map((c) => all.subarray((s * 2 + c) * per, (s * 2 + c + 1) * per)));
}
