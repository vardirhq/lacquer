/**
 * Undo and redo. Before each edit the project is copied (as JSON, without the
 * audio, which edits never change), so undoing puts the copy back.
 */

import { studio } from "./state";

/** How many edits can be undone. */
const LIMIT = 200;

const past: string[] = [];
const future: string[] = [];

const snapshot = () => JSON.stringify(studio.project);
let listener: () => void = () => {};

/** Calls `fn` whenever there is a new edit to undo. */
export function onCheckpoint(fn: () => void): void {
  listener = fn;
}

/** Call before changing the project, once per edit. */
export function checkpoint(): void {
  past.push(snapshot());
  if (past.length > LIMIT) past.shift();
  future.length = 0;
  listener();
}

function swap(from: string[], to: string[]): boolean {
  const prev = from.pop();
  if (!prev) return false;
  to.push(snapshot());
  // Snap is a setting, not an edit: keep it as it is now.
  const { snap, favorite } = studio.project;
  studio.project = { ...JSON.parse(prev), snap, favorite };
  return true;
}

/** Puts back the project as it was before the last edit. Returns whether there was one. */
export const undo = () => swap(past, future);
export const redo = () => swap(future, past);
export const canUndo = () => past.length > 0;
export const canRedo = () => future.length > 0;

/** Forgets all edits, for a project just opened. */
export function clearHistory(): void {
  past.length = 0;
  future.length = 0;
}
