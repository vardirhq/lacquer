/** Opening projects: the last one when the page loads, a new one, or one from a project file. */

import { $ } from "../../lib/dom";
import { clearHistory } from "../../studio/history";
import { upgrade, type Project } from "../../studio/model";
import { forgetSource, loadSource, memoryMb } from "../../studio/sources";
import { changed, saveNow, studio } from "../../studio/state";
import {
  deleteProject,
  deleteSourceFile,
  getSourceFile,
  loadLastProject,
  putSourceFile,
  sourceFileIds,
} from "../../studio/store";
import { showCommands } from "./commands";
import { status } from "./status";
import { setPlayingUi, showTime } from "./transport";

/** Above this much decoded audio, say that the browser may run short of memory. */
const MEMORY_WARN_MB = 1500;

export function showMemory(): void {
  const mb = memoryMb();
  const note =
    mb > MEMORY_WARN_MB ? " That's a lot for a browser tab: if it slows down, remove tracks you don't need." : "";
  status(mb ? `${Math.round(mb)} MB of audio in memory. Saved in this browser.${note}` : "");
}

/** Deletes stored files that no clip of the project uses any more, such as those of removed tracks. */
async function pruneFiles(): Promise<void> {
  const keep = new Set(studio.project.sources.map((s) => s.id));
  for (const id of await sourceFileIds()) if (!keep.has(id)) await deleteSourceFile(id);
}

/** Makes `p` the open project, decoding its audio one file at a time. */
async function openProject(p: Project): Promise<void> {
  studio.project = upgrade(p);
  studio.selected = studio.selectedClip = studio.armed = "";
  clearHistory();
  void pruneFiles().catch(() => undefined);
  $<HTMLInputElement>("project-name").value = p.name;
  const missing: string[] = [];
  for (const [i, s] of p.sources.entries()) {
    status(`Opening “${p.name}”: ${i + 1} of ${p.sources.length} files…`);
    const file = await getSourceFile(s.id).catch(() => undefined);
    if (file) await loadSource(file, s.name, s.id).catch(() => missing.push(s.name));
    else missing.push(s.name);
  }
  studio.player.setPosition(0);
  changed(false);
  showCommands();
  showTime();
  showMemory();
  if (missing.length) status(`Couldn't open ${missing.join(", ")}. Their clips are silent; add the files again.`);
}

/** Reopens the project worked on last in this browser. */
export async function openLast(): Promise<void> {
  const p = await loadLastProject().catch(() => undefined);
  if (p) await openProject(p);
}

/**
 * Replaces the open project with `next`, whose audio files are `files`. The
 * old project is removed from this browser: the page asks before calling this.
 */
export async function replaceProject(next: Project, files = new Map<string, Blob>()): Promise<void> {
  if (studio.stopRecording) await studio.stopRecording();
  studio.player.pause();
  setPlayingUi(false);
  const old = studio.project;
  await saveNow().catch(() => undefined);
  await deleteProject(old).catch(() => undefined);
  for (const s of old.sources) forgetSource(s.id);
  for (const [id, blob] of files) await putSourceFile(id, blob);
  studio.project = next;
  await saveNow();
  await openProject(next);
}
