/**
 * Keyboard shortcuts, as in most DAWs: Space plays and stops, R records, K
 * toggles the metronome, Return goes to the start, C toggles cycle, I the
 * inspector, X the mixer, P the piano roll, M and S mute and solo the
 * selected track, the arrow keys move between tracks, and Delete removes the
 * selected clip, or the selected track if no clip is selected. While the
 * piano roll is open, its own keys come first (see roll-controls.ts); while
 * the keyboard is open, the letter keys play notes (see keyboard.ts).
 * With Ctrl (⌘ on a Mac): Z undoes, Shift Z or Y redoes, T splits at the
 * playhead, D duplicates the selected clip, S saves the project as a file
 * and K opens the keyboard.
 */

import type { Track } from "../../studio/model";
import { changed, selectedTrack, studio } from "../../studio/state";
import { select } from "./controls";
import { deleteSelectedClip, duplicateSelected, redoEdit, splitAtPlayhead, undoEdit } from "./commands";
import { toggleCycle } from "./cycle";
import { toggleRecord } from "./record";
import { toggleMetronome } from "./rec-settings";
import { togglePanel } from "./panels";
import { toggleRoll } from "./piano-roll";
import { toggleKeyboard, typingKey } from "./keyboard";
import { rollKey } from "./roll-controls";
import { saveProjectFile } from "./project-menu";
import { toStart, togglePlay, zoom, ZOOM_STEP } from "./transport";

/** Typing in these keeps its keys. Buttons keep Space and Return, which press them. */
function ownsKey(target: EventTarget | null, key: string): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.matches("input:not([type=range]), textarea, select")) return true;
  if (target.matches("input[type=range]")) return key.startsWith("Arrow") || key === "Home" || key === "End";
  return target.matches("button") && (key === " " || key === "Enter");
}

function moveSelection(step: number): void {
  const { tracks } = studio.project;
  const current = tracks.indexOf(selectedTrack()!);
  const next = tracks[Math.min(tracks.length - 1, Math.max(0, current + step))];
  if (next) select(next.id);
}

function toggleOnSelected(what: "mute" | "solo"): void {
  const t = selectedTrack();
  if (!t) return;
  t[what] = !t[what];
  changed();
}

const ACTIONS: Record<string, () => void> = {
  " ": () => void togglePlay(),
  Enter: toStart,
  Home: toStart,
  c: toggleCycle,
  r: toggleRecord,
  k: toggleMetronome,
  i: () => togglePanel("inspector"),
  x: () => togglePanel("mixer"),
  p: toggleRoll,
  m: () => toggleOnSelected("mute"),
  s: () => toggleOnSelected("solo"),
  ArrowUp: () => moveSelection(-1),
  ArrowDown: () => moveSelection(1),
  "=": () => zoom(ZOOM_STEP),
  "+": () => zoom(ZOOM_STEP),
  "-": () => zoom(1 / ZOOM_STEP),
};

/** Shortcuts with Ctrl or ⌘ held, by key (Shift + Z is "Z"). */
const WITH_MOD: Record<string, () => void> = {
  z: undoEdit,
  Z: redoEdit,
  y: redoEdit,
  t: splitAtPlayhead,
  d: duplicateSelected,
  s: () => void saveProjectFile(),
  k: toggleKeyboard,
};

function modKey(e: KeyboardEvent): boolean {
  if (!(e.metaKey || e.ctrlKey) || e.altKey) return false;
  const key = e.key.length === 1 && e.shiftKey ? e.key.toUpperCase() : e.key.length === 1 ? e.key.toLowerCase() : e.key;
  const action = WITH_MOD[key];
  // Leave undo in text fields to the field itself.
  if (!action || (e.target instanceof HTMLElement && e.target.matches("input:not([type=range]), textarea")))
    return false;
  e.preventDefault();
  action();
  return true;
}

export function initKeys(onRemove: (t: Track) => void): void {
  const remove = () => {
    const t = selectedTrack();
    if (!deleteSelectedClip() && t) onRemove(t);
  };
  ACTIONS.Delete = remove;
  ACTIONS.Backspace = remove;
  document.addEventListener("keydown", (e) => {
    if (document.querySelector("dialog[open]") || document.getElementById("studio-app")?.inert) return;
    if (!ownsKey(e.target, e.key) && typingKey(e)) return e.preventDefault();
    if (!e.altKey && !ownsKey(e.target, e.key) && rollKey(e)) return e.preventDefault();
    if (modKey(e)) return;
    if (e.metaKey || e.ctrlKey || e.altKey || ownsKey(e.target, e.key)) return;
    const action = ACTIONS[e.key.length === 1 ? e.key.toLowerCase() : e.key];
    // Recording and the metronome work before there are any tracks; the rest needs one.
    const anytime = action === toggleRecord || action === toggleMetronome;
    if (!action || (studio.project.tracks.length === 0 && !anytime)) return;
    e.preventDefault();
    action();
  });
}
