/** Opening projects: the last one when the page loads, a new one, or one from a project file. */

import { $ } from "../../lib/dom";
import { clearHistory } from "../../studio/history";
import type { StudioHandoff } from "../../lib/handoff";
import { trackFor, upgrade, type Project } from "../../studio/model";
import { forgetSource, loadSource, memoryMb } from "../../studio/sources";
import { changed, saveNow, studio } from "../../studio/state";
import { saveProject, deleteSourceFile, getSourceFile, loadLastProject, sourceFileIds } from "../../studio/store";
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
async function openProject(p: Project, prepared = false): Promise<void> {
  studio.project = upgrade(p);
  studio.selected = studio.selectedClip = studio.armed = "";
  clearHistory();
  await pruneFiles().catch(() => undefined);
  $<HTMLInputElement>("project-name").value = p.name;
  const missing: string[] = [];
  for (const [i, s] of (prepared ? [] : p.sources).entries()) {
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

/** Decode under fresh ids so opening an earlier copy cannot overwrite audio still in use. */
async function prepare(next: Project, files: Map<string, Blob>, staged: Map<string, Blob>): Promise<void> {
  const ids = new Map<string, string>();
  for (const [i, source] of next.sources.entries()) {
    status(`Checking audio ${i + 1} of ${next.sources.length}…`);
    const file = files.get(source.id);
    if (!file || ids.has(source.id)) throw new Error(`Missing or duplicate audio: ${source.name}.`);
    const decoded = await loadSource(file, source.name);
    staged.set(decoded.id, file);
    ids.set(source.id, decoded.id);
    next.sources[i] = decoded;
  }
  for (const track of next.tracks) {
    if (track.kind !== "audio") continue;
    for (const clip of track.clips) {
      const id = ids.get(clip.sourceId);
      if (!id) throw new Error(`Missing audio for ${track.name}.`);
      clip.sourceId = id;
    }
  }
}

/** Build the entire new arrangement before retiring the previous one. */
async function prepareStems(next: Project, handoff: StudioHandoff, staged: Map<string, Blob>): Promise<void> {
  if (!handoff.tracks.length) throw new Error("No stems to open.");
  for (const t of handoff.tracks) {
    status(`Opening ${t.name}…`);
    const source = await loadSource(t.file, t.file.name);
    staged.set(source.id, t.file);
    next.sources.push(source);
    const track = trackFor(source, handoff.start);
    track.name = t.name;
    track.mute = t.muted ?? false;
    if (handoff.tempo) track.clips[0].tempo = next.tempo;
    next.tracks.push(track);
  }
}

/** Only switch playback and undo history after the new project and all its audio have committed. */
export async function replaceProject(
  next: Project,
  files = new Map<string, Blob>(),
  handoff?: StudioHandoff,
): Promise<void> {
  if (studio.stopRecording) await studio.stopRecording();
  studio.player.pause();
  setPlayingUi(false);
  const old = studio.project;
  const staged = new Map<string, Blob>();
  const root = $("studio-app");
  root.inert = true;
  try {
    await saveNow();
    if (handoff) await prepareStems(next, handoff, staged);
    else await prepare(next, files, staged);
    await saveProject(next, { old, files: staged });
  } catch (err) {
    for (const id of staged.keys()) forgetSource(id);
    throw err;
  } finally {
    root.inert = false;
  }
  for (const s of old.sources) forgetSource(s.id);
  await openProject(next, true);
}
