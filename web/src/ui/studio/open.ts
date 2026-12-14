/** Opening projects: the last one when the page loads, a new one, or one from a project file. */

import { $ } from "../../lib/dom";
import { clearHistory } from "../../studio/history";
import type { StudioHandoff } from "../../lib/handoff";
import { trackFor, upgrade, type Project } from "../../studio/model";
import { forgetSource, loadSource, memoryMb, retainSources, sourceAudio } from "../../studio/sources";
import { changed, saveNow, studio } from "../../studio/state";
import {
  activateProject,
  getSourceFile,
  loadLastProject,
  pruneFiles,
  removeProject,
  saveProject,
} from "../../studio/store";
import { showCommands } from "./commands";
import { status } from "./status";
import { setPlayingUi, showTime } from "./transport";

/** Above this much decoded audio, a project's audio is let go before another's is decoded. */
const FREE_FIRST_MB = 400;
/** Above this much decoded audio, say that the browser may run short of memory. */
const MEMORY_WARN_MB = 1500;

export function showMemory(): void {
  const mb = memoryMb();
  const note =
    mb > MEMORY_WARN_MB ? " That's a lot for a browser tab: if it slows down, remove tracks you don't need." : "";
  status(mb ? `${Math.round(mb)} MB of audio in memory. Saved in this browser.${note}` : "");
}

/** Makes `p` the open project, decoding its audio one file at a time. */
async function openProject(p: Project): Promise<void> {
  studio.project = upgrade(p);
  studio.rollClip = studio.selected = studio.selectedClip = studio.armed = "";
  clearHistory();
  $<HTMLInputElement>("project-name").value = p.name;
  const missing: string[] = [];
  for (const [i, s] of p.sources.entries()) {
    if (sourceAudio(s.id)) continue;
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
  if (p) {
    await pruneFiles().catch(() => undefined);
    await openProject(p);
  }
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
  target: Project | string,
  files?: Map<string, Blob>,
  handoff?: StudioHandoff,
): Promise<void> {
  if (studio.stopRecording) await studio.stopRecording();
  studio.player.pause();
  setPlayingUi(false);

  const old = studio.project;
  const root = $("studio-app");
  root.inert = true;
  try {
    await saveNow();
    const next = typeof target === "string" ? await activateProject(target) : target;
    if (typeof target !== "string") await stage(next, old, { files, handoff });
    retainSources(new Set(next.sources.map((s) => s.id)));
    await openProject(next);
    // An empty project left behind would only clutter the list.
    if (!old.tracks.length && !old.favorite && old.id !== next.id) await removeProject(old.id).catch(() => undefined);
  } finally {
    root.inert = false;
  }
}

/**
 * Decodes and saves a new project's audio. The open project is already saved, so when it holds a lot of decoded
 * audio, that goes first, rather than holding both at once; if the new one fails, the old one is opened again.
 */
async function stage(next: Project, old: Project, from: { files?: Map<string, Blob>; handoff?: StudioHandoff }) {
  const staged = new Map<string, Blob>();
  const freed = (from.files || from.handoff) && memoryMb() > FREE_FIRST_MB;
  if (freed) retainSources(new Set());
  try {
    if (from.handoff) await prepareStems(next, from.handoff, staged);
    else if (from.files) await prepare(next, from.files, staged);
    await saveProject(next, staged);
  } catch (err) {
    for (const id of staged.keys()) forgetSource(id);
    if (freed) await openProject(old).catch(() => undefined);
    throw err;
  }
}
