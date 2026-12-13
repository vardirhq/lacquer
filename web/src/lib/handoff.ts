/**
 * Hands a file from one page to another, such as from the home page to the
 * Analyzer, or several, such as stems to Studio. They are kept in this
 * browser's IndexedDB (never uploaded) until the next page takes them, and
 * removed then.
 */

import { request } from "./idb";

const KEY = "file";
const FILES_KEY = "files";
/** The query parameter that tells a page a file is waiting for it. */
export const HANDOFF_PARAM = "from";

const run = <T>(mode: IDBTransactionMode, act: (s: IDBObjectStore) => IDBRequest<T>) => request("handoff", mode, act);

/** Keeps `file` for the next page, replacing any file already waiting. */
export async function handOff(file: File): Promise<void> {
  await run("readwrite", (s) => s.put(file, KEY));
}

/** Keeps several files for the next page, replacing any already waiting. */
export async function handOffFiles(files: File[]): Promise<void> {
  await run("readwrite", (s) => s.put(files, FILES_KEY));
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

/** The files another page left for this one, as `takeHandedOff`; none if there are none. */
export async function takeHandedOffFiles(): Promise<File[]> {
  if (!expected()) return [];
  const files = await take<File[]>(FILES_KEY);
  return Array.isArray(files) ? files.filter((f) => f instanceof File) : [];
}
