/**
 * Hands a file from one page to another, such as from the home page to the
 * Analyzer, or tracks to open as a project, such as stems to Studio. They are kept in this
 * browser's IndexedDB (never uploaded) until the next page takes them, and
 * removed then.
 */

import { request } from "./idb";

const KEY = "file";
const STUDIO_KEY = "studio";
/** The query parameter that tells a page a file is waiting for it. */
export const HANDOFF_PARAM = "from";

const run = <T>(mode: IDBTransactionMode, act: (s: IDBObjectStore) => IDBRequest<T>) => request("handoff", mode, act);

/** Keeps `file` for the next page, replacing any file already waiting. */
export async function handOff(file: File): Promise<void> {
  await run("readwrite", (s) => s.put(file, KEY));
}

/** Tracks for Studio to open as a project, and how to lay them out. */
export interface StudioHandoff {
  /** The project's name. */
  name: string;
  tracks: { name: string; file: File; muted?: boolean }[];
  /** The song's tempo and bar length, for the grid. */
  tempo?: number;
  beatsPerBar?: number;
  /** Where every clip starts, in seconds, so the song's bars line up with the grid. */
  start?: number;
}

/** Keeps tracks for Studio, replacing any already waiting. */
export async function handOffToStudio(handoff: StudioHandoff): Promise<void> {
  await run("readwrite", (s) => s.put(handoff, STUDIO_KEY));
}

/** True when the address says another page left something, and drops that from the address. */
function expected(): boolean {
  const url = new URL(location.href);
  if (!url.searchParams.has(HANDOFF_PARAM)) return false;
  url.searchParams.delete(HANDOFF_PARAM);
  history.replaceState(null, "", url);
  return true;
}

async function take<T>(key: string): Promise<T | undefined> {
  try {
    const value = await run<T | undefined>("readonly", (s) => s.get(key));
    await run("readwrite", (s) => s.delete(key));
    return value;
  } catch {
    return undefined;
  }
}

/**
 * The file another page left for this one, if the address says there is
 * one. Removes it from storage and the parameter from the address.
 */
export async function takeHandedOff(): Promise<File | undefined> {
  if (!expected()) return undefined;
  const file = await take<File>(KEY);
  return file instanceof File ? file : undefined;
}

/** The tracks another page left for Studio, as `takeHandedOff`. */
export async function takeStudioHandoff(): Promise<StudioHandoff | undefined> {
  if (!expected()) return undefined;
  const handoff = await take<StudioHandoff>(STUDIO_KEY);
  const tracks = Array.isArray(handoff?.tracks) ? handoff.tracks.filter((t) => t.file instanceof File) : [];
  return handoff && tracks.length ? { ...handoff, tracks } : undefined;
}
