/**
 * The piano roll's bar and keys: the grid, velocity (of the selected notes,
 * or of new ones), quantize, delete, zoom and close. With the roll open,
 * Delete removes the selected notes, the arrow keys move them (Shift: by an
 * octave), Q quantizes, ⌘A selects every note and Escape closes the roll.
 * Opening: double-click a clip of notes, press P, or use Edit notes.
 */

import { $ } from "../../lib/dom";
import { checkpoint } from "../../studio/history";
import type { Note } from "../../studio/model";
import { emptyNotesClip, fitNotes, quantize } from "../../studio/notes";
import { changed, changedQuietly, studio } from "../../studio/state";
import { closeRoll, openRoll, placeNote, roll, rollTarget, showPianoRoll } from "./piano-roll";
import { hear } from "./roll-edit";
import { status } from "./status";
import { secondsAt } from "./timeline";
import { restart } from "./transport";

const MIN_PPS = 20;
const MAX_PPS = 800;
const ZOOM_STEP = 1.5;
const GRID_NAMES: Record<string, string> = { "1": "quarter", "0.5": "eighth", "0.25": "sixteenth", "0.125": "32nd" };

/** The selected notes, or every note if none is selected. */
function chosen(): Note[] {
  const notes = rollTarget()?.clip.notes ?? [];
  return roll.selected.size ? notes.filter((n) => roll.selected.has(n)) : notes;
}

function edit(fn: () => void): void {
  checkpoint();
  fn();
  const target = rollTarget();
  if (target) fitNotes(target.clip);
  changed();
  restart();
}

export function deleteNotes(): void {
  const target = rollTarget();
  if (!target || roll.selected.size === 0) return;
  edit(() => (target.clip.notes = target.clip.notes!.filter((n) => !roll.selected.has(n))));
  roll.selected.clear();
  changed(false);
}

export function quantizeNotes(): void {
  const target = rollTarget();
  if (!target) return;
  const notes = chosen();
  edit(() => quantize(studio.project, target.clip, notes, roll.grid));
  status(`Quantized ${notes.length} ${notes.length === 1 ? "note" : "notes"} to ${GRID_NAMES[roll.grid]} notes.`);
}

/** Moves the selected notes by `steps` semitones and `beats` grid steps. */
function nudge(steps: number, grids: number): void {
  const target = rollTarget();
  if (!target || roll.selected.size === 0) return;
  const shift = (60 / studio.project.tempo) * roll.grid * grids;
  edit(() => {
    for (const n of roll.selected) {
      n.pitch = Math.max(0, Math.min(127, n.pitch + steps));
      n.start = Math.max(target.clip.offset, n.start + shift);
    }
  });
  const first = roll.selected.values().next().value;
  if (steps && first) hear(target.track, first.pitch, first.velocity);
}

function zoomRoll(factor: number): void {
  roll.pxPerSecond = Math.min(MAX_PPS, Math.max(MIN_PPS, roll.pxPerSecond * factor));
  showPianoRoll();
}

/** Handles a key while the roll is open. Returns whether it did. */
export function rollKey(e: KeyboardEvent): boolean {
  const target = rollTarget();
  if (!target) return false;
  const mod = e.metaKey || e.ctrlKey;
  const octave = e.shiftKey ? 12 : 1;
  const keys: Record<string, () => void> = {
    Delete: deleteNotes,
    Backspace: deleteNotes,
    q: quantizeNotes,
    Escape: () => (roll.selected.size ? (roll.selected.clear(), changed(false)) : closeRoll()),
    ArrowUp: () => nudge(octave, 0),
    ArrowDown: () => nudge(-octave, 0),
    ArrowLeft: () => nudge(0, -1),
    ArrowRight: () => nudge(0, 1),
  };
  if (mod && e.key.toLowerCase() === "a") {
    for (const n of target.clip.notes!) roll.selected.add(n);
    changed(false);
    return true;
  }
  const fn = mod ? undefined : keys[e.key];
  const needsNotes = e.key.startsWith("Arrow") || e.key === "Delete" || e.key === "Backspace";
  if (!fn || (needsNotes && roll.selected.size === 0)) return false;
  fn();
  return true;
}

/** Velocity: one undo step per drag. */
function initVelocity(): void {
  let dragging = false;
  const slider = $<HTMLInputElement>("roll-velocity");
  slider.addEventListener("input", () => {
    const v = Number(slider.value);
    $("roll-velocity-value").textContent = String(v);
    const target = rollTarget();
    if (!target || roll.selected.size === 0) return void (roll.velocity = v);
    if (!dragging) checkpoint();
    dragging = true;
    for (const n of roll.selected) n.velocity = v;
    for (const el of document.querySelectorAll<HTMLElement>("#roll-notes .roll-note.selected"))
      placeNote(el, target.clip, target.clip.notes![Number(el.dataset.i)]);
    changedQuietly();
  });
  slider.addEventListener("change", () => {
    if (!dragging) return;
    dragging = false;
    changed();
    restart();
  });
}

export function initRollControls(): void {
  initVelocity();
  $("roll-grid").addEventListener("change", (e) => {
    roll.grid = Number((e.target as HTMLSelectElement).value);
    showPianoRoll();
  });
  $("roll-quantize").addEventListener("click", quantizeNotes);
  $("roll-delete").addEventListener("click", deleteNotes);
  $("roll-zoom-in").addEventListener("click", () => zoomRoll(ZOOM_STEP));
  $("roll-zoom-out").addEventListener("click", () => zoomRoll(1 / ZOOM_STEP));
  $("roll-close").addEventListener("click", closeRoll);
  $("lanes").addEventListener("dblclick", (e) => {
    const target = e.target as HTMLElement;
    const id = target.closest<HTMLElement>(".clip.notes")?.dataset.clip;
    if (id) return openRoll(id);
    if (!target.matches(".lane")) return;
    // An empty place on an instrument track: a new clip of notes there.
    const t = studio.project.tracks.find((x) => x.id === target.closest<HTMLElement>("[data-track]")?.dataset.track);
    if (t?.kind !== "instrument") return;
    checkpoint();
    const clip = emptyNotesClip(studio.project, secondsAt(e.clientX));
    t.clips.push(clip);
    changed();
    openRoll(clip.id);
  });
}
