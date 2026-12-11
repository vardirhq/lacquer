/** Editing commands for the buttons and keys: split, duplicate, delete, undo, redo and snap. */

import { $ } from "../../lib/dom";
import { deleteClip, duplicateClip, findClip, splitClip } from "../../studio/edit";
import { canRedo, canUndo, checkpoint, redo, undo } from "../../studio/history";
import { changed, selectedTrack, studio } from "../../studio/state";
import { selectClip } from "./clips";
import { restart } from "./transport";

/** Makes one undoable edit: remembers the project, runs `fn`, then redraws, saves and updates playback. */
export function edit(fn: () => void): void {
  checkpoint();
  fn();
  changed();
  restart();
}

/**
 * Splits at the playhead: the selected clip if the playhead is inside it,
 * otherwise every clip on the selected track that the playhead crosses.
 */
export function splitAtPlayhead(): void {
  const at = studio.player.position();
  const found = findClip(studio.project, studio.selectedClip);
  const inside = (c: { start: number; duration: number }) => at > c.start && at < c.start + c.duration;
  const track = found && inside(found.clip) ? found.track : selectedTrack();
  if (!track) return;
  const clips = found && inside(found.clip) ? [found.clip] : track.clips.filter(inside);
  if (clips.length === 0) return;
  edit(() => {
    for (const c of clips) {
      const right = splitClip(track, c, at);
      if (right && c.id === studio.selectedClip) studio.selectedClip = right.id;
    }
  });
}

export function duplicateSelected(): void {
  const found = findClip(studio.project, studio.selectedClip);
  if (!found) return;
  edit(() => (studio.selectedClip = duplicateClip(found.track, found.clip).id));
}

/** Deletes the selected clip. Returns false if no clip is selected. */
export function deleteSelectedClip(): boolean {
  const id = studio.selectedClip;
  if (!findClip(studio.project, id)) return false;
  edit(() => {
    deleteClip(studio.project, id);
    studio.selectedClip = "";
  });
  return true;
}

function afterHistory(moved: boolean): void {
  if (!moved) return;
  if (!findClip(studio.project, studio.selectedClip)) studio.selectedClip = "";
  $<HTMLInputElement>("project-name").value = studio.project.name;
  changed();
  restart();
}

export const undoEdit = () => afterHistory(undo());
export const redoEdit = () => afterHistory(redo());

/** Snap is a setting, not an edit, so it isn't undone with the edits. */
export function toggleSnap(): void {
  studio.project.snap = !studio.project.snap;
  changed();
}

/** Shows which commands can be used right now. */
export function showCommands(): void {
  $<HTMLButtonElement>("undo").disabled = !canUndo();
  $<HTMLButtonElement>("redo").disabled = !canRedo();
  $("snap").setAttribute("aria-pressed", String(studio.project.snap));
}

export function initCommands(): void {
  $("undo").addEventListener("click", undoEdit);
  $("redo").addEventListener("click", redoEdit);
  $("split").addEventListener("click", splitAtPlayhead);
  $("snap").addEventListener("click", toggleSnap);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && studio.selectedClip) selectClip("");
  });
}
