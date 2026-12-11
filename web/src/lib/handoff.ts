/**
 * Hands a file from one page to another, such as from the home page to the
 * Analyzer. The file is kept in this browser's IndexedDB (never uploaded)
 * until the next page takes it, and removed then.
 */

import { request } from "./idb";

const KEY = "file";
/** The query parameter that tells a page a file is waiting for it. */
export const HANDOFF_PARAM = "from";

const run = <T>(mode: IDBTransactionMode, act: (s: IDBObjectStore) => IDBRequest<T>) => request("handoff", mode, act);

/** Keeps `file` for the next page, replacing any file already waiting. */
export async function handOff(file: File): Promise<void> {
  await run("readwrite", (s) => s.put(file, KEY));
}

/**
 * The file another page left for this one, if the address says there is
 * one. Removes it from storage and the parameter from the address.
 */
export async function takeHandedOff(): Promise<File | undefined> {
  const url = new URL(location.href);
  if (!url.searchParams.has(HANDOFF_PARAM)) return undefined;
  url.searchParams.delete(HANDOFF_PARAM);
  history.replaceState(null, "", url);
  try {
    const file = await run<File | undefined>("readonly", (s) => s.get(KEY));
    await run("readwrite", (s) => s.delete(KEY));
    return file instanceof File ? file : undefined;
  } catch {
    return undefined;
  }
}
