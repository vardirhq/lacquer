/**
 * The piano roll: the notes of one clip on an instrument track, higher notes
 * higher, against the bars and beats of the project. A keyboard runs down
 * the left; tap a key to hear it. Notes are drawn as elements, so each can
 * be dragged with a finger without stopping the roll from scrolling; the
 * grid is CSS backgrounds, so a long clip needs no huge canvas. Editing is
 * in roll-edit.ts.
 */

import { $ } from "../../lib/dom";
import { findClip } from "../../studio/edit";
import { drumSounds, instrumentName, soundName } from "../../studio/instruments";
import { secondsPerBeat, type Clip, type Note, type Track } from "../../studio/model";
import { DEFAULT_GRID } from "../../studio/notes";
import { changed, selectedTrack, studio } from "../../studio/state";
import { PHONE, setView } from "./mobile";
import { setPanel } from "./panels";

/** Row height per note, in px: taller for fingers. */
export const rowPx = () => (matchMedia("(pointer: coarse)").matches ? 18 : 12);
/** Empty time shown after the clip, so notes can be drawn past its end, in bars. */
const ROOM_BARS = 1;
const BLACK_KEYS = new Set([1, 3, 6, 8, 10]);
const NAMES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];

/** What the roll is showing, and how. The selection holds the selected notes themselves. */
export const roll = {
  pxPerSecond: matchMedia("(pointer: coarse)").matches ? 160 : 100,
  grid: DEFAULT_GRID,
  velocity: 100,
  selected: new Set<Note>(),
};

export const noteName = (pitch: number) => `${NAMES[pitch % 12]}${Math.floor(pitch / 12) - 1}`;

/** The open clip and its track, if the roll is open. */
export function rollTarget(): { clip: Clip; track: Track } | undefined {
  const found = studio.rollClip ? findClip(studio.project, studio.rollClip) : undefined;
  return found?.clip.notes ? found : undefined;
}

/** Twelve rows of white and black keys, from the top row (note 127) down, as a repeating background. */
function rowsBackground(row: number, black: string, white: string): string {
  const stops: string[] = [];
  for (let k = 0; k < 12; k++) {
    const colour = BLACK_KEYS.has((127 - k) % 12) ? black : white;
    stops.push(`${colour} ${k * row}px ${(k + 1) * row}px`);
  }
  return `repeating-linear-gradient(to bottom, ${stops.join(", ")})`;
}

const lines = (colour: string, every: number) =>
  `repeating-linear-gradient(to right, ${colour} 0 1px, transparent 1px ${every}px)`;

function drawGrid(c: Clip, width: number): void {
  const p = studio.project;
  const row = rowPx();
  const beat = secondsPerBeat(p) * roll.pxPerSecond;
  const bar = beat * p.beatsPerBar;
  const area = $("roll-area");
  area.style.width = `${width}px`;
  area.style.height = `${128 * row}px`;
  area.style.backgroundImage = [
    lines("var(--line-strong)", bar),
    lines("var(--line)", beat),
    lines("rgba(255, 255, 255, 0.035)", beat * roll.grid),
    rowsBackground(row, "rgba(0, 0, 0, 0.28)", "transparent"),
  ].join(", ");
  // The grid lines up with the project's bars, wherever the clip starts.
  const shift = -(((c.start - c.offset) * roll.pxPerSecond) % bar);
  area.style.backgroundPosition = `${shift}px 0, ${shift}px 0, ${shift}px 0, 0 0`;
  const end = $("roll-end");
  end.style.left = `${c.duration * roll.pxPerSecond}px`;
}

/** The keys down the side, labelled with each C, or on a drum kit with each drum. */
function drawKeys(instrument: string | undefined): void {
  const row = rowPx();
  const keys = $("roll-keys");
  keys.style.height = `${128 * row}px`;
  keys.style.backgroundImage = rowsBackground(row, "#1b1c1f", "#d9d6cf");
  const drums = drumSounds(instrument);
  $("roll").classList.toggle("drums", drums.length > 0);
  const marks = drums.length
    ? drums.map((d) => ({ ...d, cls: "drum" }))
    : Array.from({ length: 11 }, (_, octave) => ({ pitch: octave * 12, name: noteName(octave * 12), cls: "" }));
  const labels = marks.map(({ pitch, name, cls }) => {
    const label = document.createElement("span");
    label.className = cls;
    label.textContent = name;
    label.style.top = `${(127 - pitch) * row}px`;
    label.style.height = `${row}px`;
    return label;
  });
  keys.replaceChildren(...labels);
}

/** A note as the roll names it: "D2", or on a drum kit "Snare (D2)". */
const noteLabel = (instrument: string | undefined, pitch: number) => {
  const sound = soundName(instrument, pitch);
  return sound ? `${sound} (${noteName(pitch)})` : noteName(pitch);
};

/** Puts a note's element where its data says. */
export function placeNote(el: HTMLElement, c: Clip, n: Note): void {
  const row = rowPx();
  el.style.left = `${(n.start - c.offset) * roll.pxPerSecond}px`;
  el.style.top = `${(127 - n.pitch) * row}px`;
  el.style.width = `${Math.max(3, n.length * roll.pxPerSecond)}px`;
  el.style.height = `${row - 1}px`;
  el.style.setProperty("--v", String(0.35 + (0.65 * n.velocity) / 127));
  el.classList.toggle("selected", roll.selected.has(n));
}

function drawNotes(c: Clip, instrument: string | undefined): void {
  const els = (c.notes ?? []).map((n, i) => {
    const el = document.createElement("div");
    el.className = "roll-note";
    el.dataset.i = String(i);
    el.title = `${noteLabel(instrument, n.pitch)}, velocity ${n.velocity}`;
    placeNote(el, c, n);
    return el;
  });
  $("roll-notes").replaceChildren(...els);
}

/** Moves the roll's playhead to the player's position. */
export function showRollPlayhead(): void {
  const target = rollTarget();
  if (!target) return;
  const x = (studio.player.position() - target.clip.start) * roll.pxPerSecond;
  $("roll-playhead").style.transform = `translateX(${x}px)`;
}

/** Marks the selected notes, without redrawing the rest, so a double-click still lands on the same note. */
export function showSelection(): void {
  const target = rollTarget();
  if (!target) return;
  for (const el of document.querySelectorAll<HTMLElement>("#roll-notes .roll-note"))
    el.classList.toggle("selected", roll.selected.has(target.clip.notes![Number(el.dataset.i)]));
  showVelocity();
}

/** Shows the velocity of the selected notes, or the one new notes get. */
function showVelocity(): void {
  const first = roll.selected.values().next().value;
  const v = first ? first.velocity : roll.velocity;
  $<HTMLInputElement>("roll-velocity").value = String(v);
  $("roll-velocity-value").textContent = String(v);
  $<HTMLButtonElement>("roll-delete").disabled = roll.selected.size === 0;
}

/** Redraws the roll, or closes it once its clip is gone. */
export function showPianoRoll(): void {
  const box = $("roll");
  const target = rollTarget();
  if (!target) {
    box.hidden = true;
    studio.rollClip = "";
    return;
  }
  const { clip, track } = target;
  for (const n of roll.selected) if (!clip.notes!.includes(n)) roll.selected.delete(n);
  box.hidden = false;
  const instrument = instrumentName(track.instrument);
  $("roll-title").textContent = track.name === instrument ? track.name : `${track.name} · ${instrument}`;
  const bar = secondsPerBeat(studio.project) * studio.project.beatsPerBar;
  const width = Math.max($("roll-scroll").clientWidth, (clip.duration + bar * ROOM_BARS) * roll.pxPerSecond);
  drawKeys(track.instrument);
  drawGrid(clip, width);
  drawNotes(clip, track.instrument);
  showVelocity();
  showRollPlayhead();
}

/** Scrolls to the clip's notes, or to middle C if it has none. */
function scrollToNotes(c: Clip): void {
  const notes = c.notes ?? [];
  const middle = notes.length ? notes.reduce((sum, n) => sum + n.pitch, 0) / notes.length : 60;
  const scroll = $("roll-scroll");
  scroll.scrollTop = (127 - middle) * rowPx() - scroll.clientHeight / 2;
  scroll.scrollLeft = 0;
}

/** Opens the piano roll on a clip of notes, in place of the mixer. */
export function openRoll(clipId: string): void {
  studio.rollClip = clipId;
  roll.selected.clear();
  const target = rollTarget();
  if (!target) return;
  setPanel("mixer", false);
  // On a phone, the Timeline's edit bar keeps undo and redo at hand under the roll.
  if (PHONE.matches) setView("timeline");
  studio.selectedClip = clipId;
  changed(false);
  scrollToNotes(target.clip);
}

/** Opens the roll on the selected clip of notes, or closes it. */
export function toggleRoll(): void {
  if (studio.rollClip) return closeRoll();
  const found = findClip(studio.project, studio.selectedClip);
  const clip = found?.clip.notes ? found.clip : selectedTrack()?.clips.find((c) => c.notes);
  if (clip) openRoll(clip.id);
}

export function closeRoll(): void {
  studio.rollClip = "";
  roll.selected.clear();
  changed(false);
}
