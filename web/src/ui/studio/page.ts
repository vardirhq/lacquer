/** The Studio page: opening the last project, adding audio, removing tracks and saving. */

import { $ } from "../../lib/dom";
import { initFileInput } from "../../lib/drop";
import { takeStudioHandoff, type StudioHandoff } from "../../lib/handoff";
import { newProject, trackFor, type Track } from "../../studio/model";
import { checkpoint, onCheckpoint } from "../../studio/history";
import { loadInstrument, missingInstruments } from "../../studio/instruments";
import { loadSource } from "../../studio/sources";
import { changed, onChange, onSaveFailed, studio } from "../../studio/state";
import { putSourceFile } from "../../studio/store";
import { initAutoEdit } from "./auto-edit";
import { initClips } from "./clips";
import { initCommands, showCommands } from "./commands";
import { initControls } from "./controls";
import { initCycle } from "./cycle";
import { initFxWindow, showFxWindow } from "./fx-window";
import { initInspector, showInspector } from "./inspector";
import { initRecSettings } from "./rec-settings";
import { initKeyboard, showKeyboard } from "./keyboard";
import { initNoteRecord } from "./note-record";
import { initRecord } from "./record";
import { initExport } from "./export";
import { initKeys } from "./keys";
import { initMasterPanel } from "./master-panel";
import { addMidiFile, isMidiFile } from "./midi-import";
import { showMixer } from "./mixer";
import { initMobile } from "./mobile";
import { initNewTrack } from "./new-track";
import { showPianoRoll, showRollPlayhead } from "./piano-roll";
import { initRollControls } from "./roll-controls";
import { initRollEdit } from "./roll-edit";
import { openLast, replaceProject, showMemory } from "./open";
import { initPanels } from "./panels";
import { initPinch } from "./pinch";
import { initProjectMenu } from "./project-menu";
import { status } from "./status";
import { initStretching } from "./stretching";
import { showTimeline } from "./timeline";
import { initTransport, onTick, restart } from "./transport";
import { ask } from "../../lib/ask";

let queue = Promise.resolve();

function showEmpty(): void {
  const empty = studio.project.tracks.length === 0;
  $("studio-empty").hidden = !empty;
  $("studio-body").hidden = empty;
}

/** How to lay out a track added from another page. */
interface Placement {
  name?: string;
  start?: number;
  muted?: boolean;
  /** The song's tempo: its clips follow the project's. */
  tempo?: number;
}

/** Stores and decodes one file, then adds it as a new track; a .mid file adds instrument tracks. */
async function addFile(file: File, place: Placement = {}): Promise<void> {
  if (isMidiFile(file)) return addMidiFile(file);
  status(`Adding “${file.name}”…`);
  try {
    const source = await loadSource(file, file.name);
    await putSourceFile(source.id, file);
    checkpoint();
    studio.project.sources.push(source);
    const track = { ...trackFor(source, place.start), mute: place.muted ?? false };
    if (place.tempo) track.clips[0].tempo = place.tempo;
    track.name = place.name ?? track.name;
    studio.project.tracks.push(track);
    if (!track.mute) studio.selected = track.id;
    changed();
    showMemory();
  } catch {
    status(`Couldn't read “${file.name}”. Try a WAV, FLAC, MP3 or MIDI file.`);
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

/** Starts loading the samples of any instrument the project uses, so Play doesn't wait for them. */
function preloadInstruments(): void {
  // Redrawn once loaded, to show the samples' credit.
  for (const i of missingInstruments(studio.project))
    loadInstrument(i.id).then(
      () => changed(false),
      () => {},
    );
}

export function initStudio(): void {
  onChange(showEmpty);
  onChange(preloadInstruments);
  onChange(showTimeline);
  onChange(showMixer);
  onChange(showInspector);
  onChange(showCommands);
  onChange(showFxWindow);
  onChange(showPianoRoll);
  onChange(showKeyboard);
  initStretching();
  onCheckpoint(showCommands);
  onSaveFailed(() => status("Couldn't save in this browser. Its storage may be full or turned off."));
  initPanels();
  initControls(showInspector);
  initTransport();
  initCycle();
  initClips();
  initAutoEdit();
  initPinch();
  initCommands();
  initInspector();
  initFxWindow();
  initRecord();
  initNoteRecord();
  initKeyboard();
  initRecSettings();
  initExport();
  initMasterPanel();
  initProjectMenu(() => queue);
  initKeys(removeTrack);
  initMobile();
  initNewTrack();
  initRollEdit();
  initRollControls();
  onTick(showRollPlayhead);
  $("studio-app").addEventListener("click", (e) => {
    const id = (e.target as HTMLElement).closest<HTMLElement>("[data-action=remove]")?.dataset.track;
    const t = studio.project.tracks.find((x) => x.id === id);
    if (t) removeTrack(t);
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
  $("studio-app").inert = true;
  void openLast()
    .then(addHandedOff)
    .finally(() => {
      $("studio-app").inert = false;
    });
}

/** Whether to open handed-over tracks as a new project: yes if the open one is empty, else the user says. */
async function asNewProject(song: string): Promise<boolean> {
  const p = studio.project;
  if (!p.tracks.length) return true;
  const text = `Open “${song}” as a new project, or add its tracks to “${p.name}”? “${p.name}” stays in Projects.`;
  return ask({ text, yes: "New project", no: `Add to “${p.name}”` });
}

/**
 * Opens tracks another page left for Studio (the Stems page's stems) as a new
 * project on the song's tempo, its bars on the grid, or adds them to the open project.
 */
async function addHandedOff(): Promise<void> {
  const h = await takeStudioHandoff();
  if (!h) return;
  const fresh = await asNewProject(h.name);
  if (fresh) {
    const p = newProject();
    p.name = h.name;
    p.tempo = h.tempo ? Math.round(h.tempo * 100) / 100 : p.tempo;
    p.beatsPerBar = h.beatsPerBar ?? p.beatsPerBar;
    try {
      await replaceProject(p, undefined, h);
    } catch {
      status("Couldn't open the stems. Check the files and available storage.");
      return;
    }
  } else {
    for (const t of h.tracks) queue = queue.then(() => addFile(t.file, { name: t.name, muted: t.muted }));
    await queue;
  }
  studio.selected = studio.project.tracks.find((t) => !t.mute)?.id ?? studio.selected;
  changed();
  status(handedOffText(h, fresh));
}

function handedOffText(h: StudioHandoff, fresh: boolean): string {
  const p = studio.project;
  const where = !fresh
    ? "from the start"
    : h.tempo
      ? `at ${p.tempo} BPM, with the song's bars on the grid`
      : `at ${p.tempo} BPM: no steady beat was found, so set the tempo to match the song`;
  const muted = h.tracks.some((t) => t.muted) ? " The original is muted, to compare against." : "";
  return `Added ${h.tracks.length} tracks to “${p.name}” ${where}.${muted}`;
}
