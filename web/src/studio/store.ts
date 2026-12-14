/**
 * Saving Studio projects in this browser's IndexedDB. A project is saved as
 * JSON; each source file is saved once, as the original file, so storage
 * stays close to the size of what was imported.
 */

import { request, writeStudio } from "../lib/idb";
import type { Project } from "./model";

const LAST_KEY = "lacquer.studio.last";

// The active id belongs in the same transaction as the project. Older versions used local storage.
const ACTIVE = ["active"];

export async function saveProject(p: Project, replacement?: { old: Project; files: Map<string, Blob> }): Promise<void> {
  p.savedAt = Date.now();
  const snapshot: Project = JSON.parse(JSON.stringify(p));
  await writeStudio((projects, sources) => {
    if (replacement) {
      projects.delete(replacement.old.id);
      for (const s of replacement.old.sources) sources.delete(s.id);
      for (const [id, blob] of replacement.files) sources.put(blob, id);
    }
    projects.put(snapshot, snapshot.id);
    projects.put(snapshot.id, ACTIVE);
  });
  try {
    localStorage.setItem(LAST_KEY, snapshot.id);
  } catch {
    // IndexedDB already contains the active id.
  }
}

/** The project worked on last in this browser, if any. */
export async function loadLastProject(): Promise<Project | undefined> {
  const active = await request<string | undefined>("studio-projects", "readonly", (s) => s.get(ACTIVE));
  const id = active ?? localStorage.getItem(LAST_KEY);
  if (!id) return undefined;
  const p = await request<Project | undefined>("studio-projects", "readonly", (s) => s.get(id));
  return p && Array.isArray(p.tracks) ? p : undefined;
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
