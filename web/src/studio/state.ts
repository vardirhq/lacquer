/**
 * Studio's state, in one place: the open project, the player and the view.
 * UI modules change the project, then call `changed()` to redraw and save.
 */

import { newProject, type Project } from "./model";
import { StudioPlayer } from "./player";
import { saveProject } from "./store";

/** Wait this long after the last change before saving, in ms. */
const SAVE_DELAY_MS = 600;

export const studio = {
  project: newProject() as Project,
  player: new StudioPlayer(),
  /** Timeline zoom. */
  pxPerSecond: 40,
};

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

/** Redraws everything that shows the project, updates the mix and saves soon. */
export function changed(save = true): void {
  for (const fn of listeners) fn();
  studio.player.mix(studio.project);
  if (!save) return;
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => saveProject(studio.project).catch(onSaveError), SAVE_DELAY_MS);
}
