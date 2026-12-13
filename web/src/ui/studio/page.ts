/** The Studio page: opening the last project, adding audio, removing tracks and saving. */

import { $ } from "../../lib/dom";
import { initFileInput } from "../../lib/drop";
import { takeHandedOffFiles } from "../../lib/handoff";
import { trackFor, type Track } from "../../studio/model";
import { checkpoint, onCheckpoint } from "../../studio/history";
import { loadInstrument, missingInstruments } from "../../studio/instruments";
import { loadSource } from "../../studio/sources";
import { changed, onChange, onSaveFailed, studio } from "../../studio/state";
import { putSourceFile } from "../../studio/store";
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
import { openLast, showMemory } from "./open";
import { initPanels } from "./panels";
import { initPinch } from "./pinch";
import { initProjectMenu } from "./project-menu";
import { status } from "./status";
import { showTimeline } from "./timeline";
import { initTransport, onTick, restart } from "./transport";

let queue = Promise.resolve();

function showEmpty(): void {
  const empty = studio.project.tracks.length === 0;
  $("studio-empty").hidden = !empty;
  $("studio-body").hidden = empty;
}

/** Stores and decodes one file, then adds it as a new track; a .mid file adds instrument tracks. */
async function addFile(file: File): Promise<void> {
  if (isMidiFile(file)) return addMidiFile(file);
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
  onCheckpoint(showCommands);
  onSaveFailed(() => status("Couldn't save in this browser. Its storage may be full or turned off."));
  initPanels();
  initControls(showInspector);
  initTransport();
  initCycle();
  initClips();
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
  initProjectMenu();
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
  void openLast().then(addHandedOff);
}

/** Adds files another page left for Studio (the Stems page's stems) as tracks of the open project. */
async function addHandedOff(): Promise<void> {
  const files = await takeHandedOffFiles();
  if (!files.length) return;
  if (!studio.project.tracks.length) {
    studio.project.name = files[0].name.replace(/ - [^-]+\.wav$/i, "") || studio.project.name;
    $<HTMLInputElement>("project-name").value = studio.project.name;
  }
  for (const file of files) queue = queue.then(() => addFile(file));
  await queue;
  status(`Added ${files.length} tracks. ${studio.project.tracks.length} tracks in “${studio.project.name}”.`);
}
