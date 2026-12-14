/**
 * Lacquer's IndexedDB database in this browser: files handed between pages,
 * Studio's projects and their audio, kept splits into stems, and the
 * finished pieces of splits that haven't finished yet. Nothing in
 * it leaves the machine.
 */

const DB = "lacquer";
const VERSION = 4;
export type Store = "handoff" | "studio-projects" | "studio-sources" | "stems-splits" | "stems-progress";
const STORES: Store[] = ["handoff", "studio-projects", "studio-sources", "stems-splits", "stems-progress"];

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, VERSION);
    req.addEventListener("upgradeneeded", () => {
      for (const s of STORES) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s);
    });
    req.addEventListener("success", () => resolve(req.result));
    req.addEventListener("error", () => reject(req.error ?? new Error("IndexedDB unavailable")));
  });
}

/** Runs one request against `store` and resolves with its result. */
export async function request<T>(
  store: Store,
  mode: IDBTransactionMode,
  act: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = act(db.transaction(store, mode).objectStore(store));
      req.addEventListener("success", () => resolve(req.result));
      req.addEventListener("error", () => reject(req.error ?? new Error("IndexedDB request failed")));
    });
  } finally {
    db.close();
  }
}

/** Commit a Studio project and its audio together, including when quota is exhausted at commit time. */
export async function writeStudio(write: (projects: IDBObjectStore, sources: IDBObjectStore) => void): Promise<void> {
  const db = await open();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(["studio-projects", "studio-sources"], "readwrite");
      tx.addEventListener("complete", () => resolve());
      tx.addEventListener("abort", () => reject(tx.error ?? new Error("Studio couldn't save the project.")));
      try {
        write(tx.objectStore("studio-projects"), tx.objectStore("studio-sources"));
      } catch (err) {
        tx.abort();
        reject(err);
      }
    });
  } finally {
    db.close();
  }
}
