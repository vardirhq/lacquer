/**
 * Hands a file from one page to another, such as from the home page to the
 * Analyzer. The file is kept in this browser's IndexedDB (never uploaded)
 * until the next page takes it, and removed then.
 */

const DB = "lacquer";
const STORE = "handoff";
const KEY = "file";
/** The query parameter that tells a page a file is waiting for it. */
export const HANDOFF_PARAM = "from";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.addEventListener("upgradeneeded", () => req.result.createObjectStore(STORE));
    req.addEventListener("success", () => resolve(req.result));
    req.addEventListener("error", () => reject(req.error ?? new Error("IndexedDB unavailable")));
  });
}

async function run<T>(mode: IDBTransactionMode, act: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = act(db.transaction(STORE, mode).objectStore(STORE));
      req.addEventListener("success", () => resolve(req.result));
      req.addEventListener("error", () => reject(req.error ?? new Error("IndexedDB request failed")));
    });
  } finally {
    db.close();
  }
}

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
