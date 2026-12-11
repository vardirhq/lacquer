/**
 * Keyboard shortcuts, as in most DAWs: Space plays and stops, Return goes to
 * the start, C toggles cycle, I the inspector, X the mixer, M and S mute and
 * solo the selected track, the arrow keys move between tracks,
 * and Delete removes the selected track (after asking).
 */

import type { Track } from "../../studio/model";
import { changed, selectedTrack, studio } from "../../studio/state";
import { select } from "./controls";
import { toggleCycle } from "./cycle";
import { togglePanel } from "./panels";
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
  i: () => togglePanel("inspector"),
  x: () => togglePanel("mixer"),
  m: () => toggleOnSelected("mute"),
  s: () => toggleOnSelected("solo"),
  ArrowUp: () => moveSelection(-1),
  ArrowDown: () => moveSelection(1),
  "=": () => zoom(ZOOM_STEP),
  "+": () => zoom(ZOOM_STEP),
  "-": () => zoom(1 / ZOOM_STEP),
};

export function initKeys(onRemove: (t: Track) => void): void {
  const remove = () => {
    const t = selectedTrack();
    if (t) onRemove(t);
  };
  ACTIONS.Delete = remove;
  ACTIONS.Backspace = remove;
  document.addEventListener("keydown", (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || ownsKey(e.target, e.key)) return;
    const action = ACTIONS[e.key.length === 1 ? e.key.toLowerCase() : e.key];
    if (!action || studio.project.tracks.length === 0) return;
    e.preventDefault();
    action();
  });
}
