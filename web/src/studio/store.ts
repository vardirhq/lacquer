/**
 * Saving Studio projects in this browser's IndexedDB. A project is saved as
 * JSON; each source file is saved once, as the original file, so storage
 * stays close to the size of what was imported.
 */

import { request } from "../lib/idb";
import type { Project } from "./model";

const LAST_KEY = "lacquer.studio.last";

export async function saveProject(p: Project): Promise<void> {
  p.savedAt = Date.now();
  await request("studio-projects", "readwrite", (s) => s.put(JSON.parse(JSON.stringify(p)), p.id));
  try {
    localStorage.setItem(LAST_KEY, p.id);
  } catch {
    // Without local storage the project is still saved; it just won't reopen by itself.
  }
}

/** The project worked on last in this browser, if any. */
export async function loadLastProject(): Promise<Project | undefined> {
  let id: string | null = null;
  try {
    id = localStorage.getItem(LAST_KEY);
  } catch {
    return undefined;
  }
  if (!id) return undefined;
  const p = await request<Project | undefined>("studio-projects", "readonly", (s) => s.get(id));
  return p && Array.isArray(p.tracks) ? p : undefined;
}

/** Removes a project and its files from this browser. */
export async function deleteProject(p: Project): Promise<void> {
  await request("studio-projects", "readwrite", (s) => s.delete(p.id));
  for (const s of p.sources) await deleteSourceFile(s.id);
}

export async function putSourceFile(id: string, file: Blob): Promise<void> {
  await request("studio-sources", "readwrite", (s) => s.put(file, id));
}

export async function getSourceFile(id: string): Promise<Blob | undefined> {
  const b = await request<unknown>("studio-sources", "readonly", (s) => s.get(id));
  return b instanceof Blob ? b : undefined;
}

export async function deleteSourceFile(id: string): Promise<void> {
  await request("studio-sources", "readwrite", (s) => s.delete(id));
}

/** The ids of every stored source file. */
export async function sourceFileIds(): Promise<string[]> {
  const keys = await request<IDBValidKey[]>("studio-sources", "readonly", (s) => s.getAllKeys());
  return keys.map(String);
}
