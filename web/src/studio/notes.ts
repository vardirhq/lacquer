/**
 * Note edits for the piano roll, on the project data: placing notes on the
 * beat grid, keeping a clip long enough for its notes, and quantizing.
 * Notes are in seconds from the clip's start before trimming (see model.ts);
 * the grid is the project's, so a note snaps to the same bars the ruler shows.
 */

import { newId, secondsPerBeat, type Clip, type Note, type Project } from "./model";

/** Grid choices, in beats: quarter, eighth, sixteenth and thirty-second notes in 4/4. */
export const GRIDS = [1, 0.5, 0.25, 0.125];
export const DEFAULT_GRID = 0.25;
export const DEFAULT_VELOCITY = 100;
/** The shortest a note can be made, in seconds. */
export const MIN_NOTE = 0.02;
/** A new empty clip of notes is this many bars long. */
const NEW_CLIP_BARS = 4;

/** Where a note starts on the timeline, in seconds. */
export const noteTime = (c: Clip, n: Note) => c.start + n.start - c.offset;

/** The note start (in the clip's own time) for timeline time `t`. */
export const clipTime = (c: Clip, t: number) => t - c.start + c.offset;

/** Timeline time `t` moved to the nearest grid line, `grid` beats apart. */
export function snapTo(p: Project, t: number, grid: number): number {
  const step = secondsPerBeat(p) * grid;
  return Math.round(t / step) * step;
}

/** Makes a clip long enough to play all its notes, and never starts a note before the clip's start. */
export function fitNotes(c: Clip): void {
  let end = c.duration;
  for (const n of c.notes ?? []) {
    n.start = Math.max(c.offset, n.start);
    end = Math.max(end, n.start + n.length - c.offset);
  }
  c.duration = end;
}

/** Moves each of `notes` to the nearest grid line, and their lengths to whole grid steps (at least one). */
export function quantize(p: Project, c: Clip, notes: Note[], grid: number): void {
  const step = secondsPerBeat(p) * grid;
  for (const n of notes) {
    n.start = clipTime(c, snapTo(p, noteTime(c, n), grid));
    n.length = Math.max(1, Math.round(n.length / step)) * step;
  }
  fitNotes(c);
}

/** An empty clip of notes, four bars long, starting at the bar that holds `at` seconds. */
export function emptyNotesClip(p: Project, at: number): Clip {
  const bar = secondsPerBeat(p) * p.beatsPerBar;
  const start = Math.floor(at / bar + 1e-9) * bar;
  return {
    id: newId(),
    sourceId: "",
    notes: [],
    start,
    offset: 0,
    duration: bar * NEW_CLIP_BARS,
    gain: 1,
    fadeIn: 0,
    fadeOut: 0,
  };
}
