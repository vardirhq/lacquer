/**
 * Editing in the piano roll. With a mouse: click an empty place to draw a
 * note (drag to set its length), drag a note to move it, drag its right end
 * to lengthen it, double-click it to delete it; Shift-click selects several.
 * With a finger: tap an empty place to add a note, drag a note to move it or
 * its right end to lengthen it, and delete the selected notes with Delete; the
 * roll scrolls from anywhere else. Notes
 * snap to the roll's grid; hold Alt (Option) to place them freely. Each
 * gesture is one step to undo.
 */

import { $ } from "../../lib/dom";
import { checkpoint } from "../../studio/history";
import { loadInstrument } from "../../studio/instruments";
import type { Clip, Note, Track } from "../../studio/model";
import { clipTime, fitNotes, MIN_NOTE, noteTime, snapTo } from "../../studio/notes";
import { changed, studio } from "../../studio/state";
import { placeNote, roll, rollTarget, rowPx, showSelection } from "./piano-roll";
import { restart } from "./transport";

/** Movement under this many px is a tap, not a drag. */
const DRAG_PX = 4;
/** How close to a note's right end a press lengthens it rather than moving it, in px. */
const edgePx = () => (matchMedia("(pointer: coarse)").matches ? 16 : 7);

type Kind = "move" | "resize";

interface Drag {
  kind: Kind;
  clip: Clip;
  track: Track;
  grabbed: Note;
  /** Where each selected note was when the drag began. */
  from: Map<Note, Note>;
  x: number;
  y: number;
  moved: boolean;
  pitch: number;
}

/** Plays a note on the open clip's instrument, so it can be heard as it is placed. */
export function hear(track: Track, pitch: number, velocity = roll.velocity): void {
  void loadInstrument(track.instrument ?? "").then(() =>
    studio.player.audition(studio.project, track, pitch, velocity),
  );
}

/** The pitch and timeline time under a point in the roll. */
function pointAt(e: PointerEvent, c: Clip): { pitch: number; at: number } {
  const r = $("roll-area").getBoundingClientRect();
  const pitch = 127 - Math.floor((e.clientY - r.top) / rowPx());
  return { pitch: Math.max(0, Math.min(127, pitch)), at: c.start + (e.clientX - r.left) / roll.pxPerSecond };
}

function redrawSelected(c: Clip): void {
  for (const el of document.querySelectorAll<HTMLElement>("#roll-notes .roll-note")) {
    const n = c.notes![Number(el.dataset.i)];
    if (roll.selected.has(n) || el.classList.contains("selected")) placeNote(el, c, n);
  }
}

function dragTo(d: Drag, e: PointerEvent): void {
  const p = studio.project;
  const dt = (e.clientX - d.x) / roll.pxPerSecond;
  const free = e.altKey;
  const start = d.from.get(d.grabbed)!;
  if (d.kind === "move") {
    const at = noteTime(d.clip, start) + dt;
    const delta = (free ? at : snapTo(p, at, roll.grid)) - noteTime(d.clip, start);
    const steps = Math.round(-(e.clientY - d.y) / rowPx());
    for (const [n, was] of d.from) {
      n.start = Math.max(d.clip.offset, was.start + delta);
      n.pitch = Math.max(0, Math.min(127, was.pitch + steps));
    }
    if (d.grabbed.pitch !== d.pitch && e.pointerType === "mouse") hear(d.track, d.grabbed.pitch, d.grabbed.velocity);
    d.pitch = d.grabbed.pitch;
  } else {
    const end = noteTime(d.clip, start) + start.length + dt;
    const delta = (free ? end : snapTo(p, end, roll.grid)) - (noteTime(d.clip, start) + start.length);
    for (const [n, was] of d.from) n.length = Math.max(MIN_NOTE, was.length + delta);
  }
  redrawSelected(d.clip);
}

function follow(d: Drag, area: HTMLElement, pointerId: number): void {
  area.setPointerCapture(pointerId);
  const move = (m: PointerEvent) => {
    if (!d.moved && Math.hypot(m.clientX - d.x, m.clientY - d.y) < DRAG_PX) return;
    if (!d.moved) checkpoint();
    d.moved = true;
    dragTo(d, m);
  };
  const up = () => {
    area.removeEventListener("pointermove", move);
    area.removeEventListener("pointerup", up);
    area.removeEventListener("lostpointercapture", up);
    if (!d.moved) return showSelection();
    fitNotes(d.clip);
    changed();
    restart();
  };
  area.addEventListener("pointermove", move);
  area.addEventListener("pointerup", up);
  area.addEventListener("lostpointercapture", up);
}

const snapshot = (n: Note): Note => ({ ...n });

function pressNote(e: PointerEvent, el: HTMLElement, target: { clip: Clip; track: Track }): void {
  const n = target.clip.notes![Number(el.dataset.i)];
  if (e.shiftKey) {
    if (roll.selected.has(n)) roll.selected.delete(n);
    else roll.selected.add(n);
    return showSelection();
  }
  if (!roll.selected.has(n)) {
    roll.selected.clear();
    roll.selected.add(n);
  }
  if (e.pointerType === "mouse") hear(target.track, n.pitch, n.velocity);
  const r = el.getBoundingClientRect();
  // The right end lengthens; on a short note, only its last third, so it can still be moved.
  const kind: Kind = r.right - e.clientX <= Math.min(edgePx(), r.width / 3) ? "resize" : "move";
  const from = new Map([...roll.selected].map((x) => [x, snapshot(x)]));
  const d: Drag = { kind, ...target, grabbed: n, from, x: e.clientX, y: e.clientY, moved: false, pitch: n.pitch };
  showSelection();
  follow(d, $("roll-area"), e.pointerId);
}

/** Adds a note at a point, from the grid line before it, one grid step long. */
function addNote(e: PointerEvent, target: { clip: Clip; track: Track }): Note {
  const { clip, track } = target;
  const { pitch, at } = pointAt(e, clip);
  const step = (60 / studio.project.tempo) * roll.grid;
  const start = e.altKey ? at : Math.floor(at / step + 1e-9) * step;
  const n: Note = { pitch, start: Math.max(clip.offset, clipTime(clip, start)), length: step, velocity: roll.velocity };
  checkpoint();
  clip.notes!.push(n);
  fitNotes(clip);
  roll.selected.clear();
  roll.selected.add(n);
  hear(track, pitch, n.velocity);
  return n;
}

function pressEmpty(e: PointerEvent, target: { clip: Clip; track: Track }): void {
  if (e.pointerType === "mouse") {
    // Drawn, then dragged to set its length: one step to undo, so the drag doesn't add another.
    const n = addNote(e, target);
    changed();
    const from = new Map([[n, snapshot(n)]]);
    const d: Drag = {
      kind: "resize",
      ...target,
      grabbed: n,
      from,
      x: e.clientX,
      y: e.clientY,
      moved: true,
      pitch: n.pitch,
    };
    return follow(d, $("roll-area"), e.pointerId);
  }
  // A finger: a tap adds a note; a swipe scrolls.
  const x = e.clientX;
  const y = e.clientY;
  const area = $("roll-area");
  const up = (u: PointerEvent) => {
    area.removeEventListener("pointerup", up);
    if (Math.hypot(u.clientX - x, u.clientY - y) >= DRAG_PX) return;
    addNote(e, target);
    changed();
    restart();
  };
  area.addEventListener("pointerup", up);
}

export function initRollEdit(): void {
  const area = $("roll-area");
  area.addEventListener("pointerdown", (e) => {
    const target = rollTarget();
    if (!target || e.button !== 0) return;
    const note = (e.target as HTMLElement).closest<HTMLElement>(".roll-note");
    if (note) pressNote(e, note, target);
    else pressEmpty(e, target);
  });
  area.addEventListener("dblclick", (e) => {
    const target = rollTarget();
    // The press captured the pointer, so the event's target is the roll: find the note under the pointer.
    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>(".roll-note");
    if (!target || !el) return;
    checkpoint();
    target.clip.notes!.splice(Number(el.dataset.i), 1);
    roll.selected.clear();
    changed();
    restart();
  });
  $("roll-keys").addEventListener("pointerdown", (e) => {
    const target = rollTarget();
    const r = $("roll-keys").getBoundingClientRect();
    if (target) hear(target.track, 127 - Math.floor((e.clientY - r.top) / rowPx()));
  });
}
