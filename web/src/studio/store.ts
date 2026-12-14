/**
 * Saving Studio projects in this browser's IndexedDB. A project is saved as
 * JSON; each source file is saved once, as the original file, so storage
 * stays close to the size of what was imported.
 */

import { request, writeStudio } from "../lib/idb";
import type { Project } from "./model";
import { sourceAudio } from "./sources";

const LAST_KEY = "lacquer.studio.last";

// The active id belongs in the same transaction as the project. Older versions used local storage.
const ACTIVE = ["active"];

export async function saveProject(p: Project, files?: Map<string, Blob>): Promise<void> {
  p.savedAt = Date.now();
  const snapshot: Project = JSON.parse(JSON.stringify(p));
  await writeStudio((projects, sources) => {
    if (files) for (const [id, blob] of files) sources.put(blob, id);
    projects.put(snapshot, snapshot.id);
    projects.put(snapshot.id, ACTIVE);
  });
  remember(snapshot.id);
}

function remember(id: string): void {
  try {
    localStorage.setItem(LAST_KEY, id);
  } catch {
    // IndexedDB already contains the active id.
  }
}

/** Read and activate the latest record, even if the project list has gone stale. */
export async function activateProject(id: string): Promise<Project> {
  let selected: Project | undefined;
  await writeStudio((projects) => {
    const read = projects.get(id);
    read.addEventListener("success", () => {
      selected = read.result;
      if (selected) projects.put(id, ACTIVE);
    });
  });
  if (!selected) throw new Error("This project is no longer in this browser.");
  remember(id);
  return selected;
}

/** Where older versions kept the open project's id. Some browsers refuse local storage, so it may throw. */
function lastFromLocalStorage(): string | null {
  try {
    return localStorage.getItem(LAST_KEY);
  } catch {
    return null;
  }
}

/** The project worked on last in this browser, if any. */
export async function loadLastProject(): Promise<Project | undefined> {
  const active = await request<string | undefined>("studio-projects", "readonly", (s) => s.get(ACTIVE));
  const id = active ?? lastFromLocalStorage();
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

// The active pointer is a string in the same store as the project records.
function records(values: (Project | string)[]): Project[] {
  return values.filter((p): p is Project => typeof p !== "string" && Array.isArray(p.tracks));
}

export async function listProjects(): Promise<Project[]> {
  const values = await request<(Project | string)[]>("studio-projects", "readonly", (s) => s.getAll());
  const projects = records(values);
  projects.sort((a, b) => Number(!!b.favorite) - Number(!!a.favorite) || b.savedAt - a.savedAt);
  return projects;
}

/** Copies share immutable source files. Count references inside the same transaction as deletion. */
export async function removeProject(id: string): Promise<void> {
  await writeStudio((projects, sources) => {
    const all = projects.getAll();
    all.addEventListener("success", () => {
      if (all.result.includes(id)) {
        projects.transaction.abort();
        return;
      }
      const library = records(all.result);
      const target = library.find((p) => p.id === id);
      if (!target) return;
      const keep = referenced(library.filter((p) => p.id !== id));
      for (const source of target.sources)
        if (!keep.has(source.id) && !sourceAudio(source.id)) sources.delete(source.id);
      projects.delete(id);
    });
  });
}

function referenced(library: Project[]): Set<string> {
  return new Set(library.flatMap((p) => p.sources.map((s) => s.id)));
}

/** Undo history ends at reload. Only reclaim audio absent from every saved arrangement. */
export async function pruneFiles(): Promise<void> {
  await writeStudio((projects, sources) => {
    const all = projects.getAll();
    const keys = sources.getAllKeys();
    keys.addEventListener("success", () => {
      const keep = referenced(records(all.result));
      for (const key of keys.result) if (!keep.has(String(key))) sources.delete(key);
    });
  });
}
