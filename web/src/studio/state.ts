/**
 * Studio's state, in one place: the open project, the player and the view.
 * UI modules change the project, then call `changed()` to redraw and save.
 */

import { newProject, type Project, type Track } from "./model";
import { StudioPlayer } from "./player";
import { saveProject } from "./store";

/** Wait this long after the last change before saving, in ms. */
const SAVE_DELAY_MS = 600;

export const studio = {
  project: newProject() as Project,
  player: new StudioPlayer(),
  /** Timeline zoom. */
  pxPerSecond: 40,
  /** The selected track's id, shown in the inspector. */
  selected: "",
  /** The selected clip's id, if any. */
  selectedClip: "",
  /** The clip of notes open in the piano roll, if any. */
  rollClip: "",
  /** The track armed for recording, if any. */
  armed: "",
  /** Set while recording: stops it and keeps the take. Play and Space call this instead of pausing. */
  stopRecording: undefined as (() => Promise<void>) | undefined,
};

// Opening an existing file from an untouched Studio should not create an empty project.
const initial = JSON.stringify(studio.project);

type Listener = () => void;
const listeners: Listener[] = [];
let saveTimer = 0;
let onSaveError: (err: unknown) => void = () => {};

export function onChange(fn: Listener): void {
  listeners.push(fn);
}

export function onSaveFailed(fn: (err: unknown) => void): void {
  onSaveError = fn;
}

/** The selected track, or the first one if none is selected. */
export function selectedTrack(): Track | undefined {
  const { tracks } = studio.project;
  return tracks.find((t) => t.id === studio.selected) ?? tracks[0];
}

/** Redraws everything that shows the project, updates the mix and saves soon. */
export function changed(save = true): void {
  for (const fn of listeners) fn();
  studio.player.mix(studio.project);
  if (!save) return;
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => saveProject(studio.project).catch(onSaveError), SAVE_DELAY_MS);
}

/** Saves now, instead of after the usual pause: before leaving the page or replacing the project. */
export async function saveNow(): Promise<void> {
  clearTimeout(saveTimer);
  if (!studio.project.savedAt && JSON.stringify(studio.project) === initial) return;
  await saveProject(studio.project);
}

/** Saves soon without redrawing, for changes the page has already shown (a fader being dragged). */
export function changedQuietly(): void {
  studio.player.mix(studio.project);
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => saveProject(studio.project).catch(onSaveError), SAVE_DELAY_MS);
}
