/** The Studio page: opening the last project, adding audio, removing tracks and saving. */

import { $ } from "../../lib/dom";
import { initFileInput } from "../../lib/drop";
import { trackFor, upgrade, type Track } from "../../studio/model";
import { checkpoint, clearHistory, onCheckpoint } from "../../studio/history";
import { loadSource, memoryMb } from "../../studio/sources";
import { changed, onChange, onSaveFailed, selectedTrack, studio } from "../../studio/state";
import { deleteSourceFile, getSourceFile, loadLastProject, putSourceFile, sourceFileIds } from "../../studio/store";
import { initClips } from "./clips";
import { initCommands, showCommands } from "./commands";
import { initControls } from "./controls";
import { initCycle } from "./cycle";
import { initFxWindow, showFxWindow } from "./fx-window";
import { initInspector, showInspector } from "./inspector";
import { initRecSettings } from "./rec-settings";
import { initRecord } from "./record";
import { initKeys } from "./keys";
import { showMixer } from "./mixer";
import { initPanels } from "./panels";
import { status } from "./status";
import { showTimeline } from "./timeline";
import { initTransport, restart, showTime } from "./transport";

/** Above this much decoded audio, say that the browser may run short of memory. */
const MEMORY_WARN_MB = 1500;

let queue = Promise.resolve();

function showMemory(): void {
  const mb = memoryMb();
  const note =
    mb > MEMORY_WARN_MB ? " That's a lot for a browser tab: if it slows down, remove tracks you don't need." : "";
  status(mb ? `${Math.round(mb)} MB of audio in memory. Saved in this browser.${note}` : "");
}

function showEmpty(): void {
  const empty = studio.project.tracks.length === 0;
  $("studio-empty").hidden = !empty;
  $("studio-body").hidden = empty;
}

/** Stores and decodes one file, then adds it as a new track. */
async function addFile(file: File): Promise<void> {
  status(`Adding “${file.name}”…`);
  try {
    const source = await loadSource(file, file.name);
    await putSourceFile(source.id, file);
    checkpoint();
    studio.project.sources.push(source);
    const track = trackFor(source);
    studio.project.tracks.push(track);
    studio.selected = track.id;
    changed();
    showMemory();
  } catch {
    status(`Couldn't read “${file.name}”. Try a WAV, FLAC or MP3 file.`);
  }
}

/** Removes a track. Its audio stays stored until the project is next opened, so the removal can be undone. */
function removeTrack(t: Track): void {
  checkpoint();
  const p = studio.project;
  const at = p.tracks.indexOf(t);
  p.tracks = p.tracks.filter((x) => x !== t);
  studio.selected = p.tracks[Math.min(at, p.tracks.length - 1)]?.id ?? "";
  const used = new Set(p.tracks.flatMap((x) => x.clips.map((c) => c.sourceId)));
  p.sources = p.sources.filter((x) => used.has(x.id));
  changed();
  restart();
}

/** Deletes stored files that no clip of the project uses any more, such as those of removed tracks. */
async function pruneFiles(): Promise<void> {
  const keep = new Set(studio.project.sources.map((s) => s.id));
  for (const id of await sourceFileIds()) if (!keep.has(id)) await deleteSourceFile(id);
}

/** Reopens the last project, decoding its audio one file at a time. */
async function openLast(): Promise<void> {
  const p = await loadLastProject().catch(() => undefined);
  if (!p) return;
  studio.project = upgrade(p);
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
  changed(false);
  showCommands();
  showTime();
  showMemory();
  if (missing.length) status(`Couldn't open ${missing.join(", ")}. Their clips are silent; add the files again.`);
}

export function initStudio(): void {
  onChange(showEmpty);
  onChange(showTimeline);
  onChange(showMixer);
  onChange(showInspector);
  onChange(showCommands);
  onChange(showFxWindow);
  onCheckpoint(showCommands);
  onSaveFailed(() => status("Couldn't save in this browser. Its storage may be full or turned off."));
  initPanels();
  initControls(showInspector);
  initTransport();
  initCycle();
  initClips();
  initCommands();
  initInspector();
  initFxWindow();
  initRecord();
  initRecSettings();
  initKeys(removeTrack);
  $("inspector").addEventListener("click", (e) => {
    const t = selectedTrack();
    if (t && (e.target as HTMLElement).closest("[data-action=remove]")) removeTrack(t);
  });
  const ids = { choose: "add-audio", input: "file", overlay: "drag-overlay", multiple: true };
  initFileInput(ids, (file) => (queue = queue.then(() => addFile(file))));
  $("add-audio-empty").addEventListener("click", () => $<HTMLInputElement>("file").click());
  $("project-name").addEventListener("change", (e) => {
    checkpoint();
    studio.project.name = (e.target as HTMLInputElement).value.trim() || "Untitled project";
    changed();
  });
  window.addEventListener("resize", () => changed(false));
  showEmpty();
  void openLast();
}
