/** Draws the notes of a clip on an instrument track: a bar per note, higher notes higher, in its clip's canvas. */

import type { Clip, Note } from "../../studio/model";

const NOTE_COLOR = "#f2b544";
/** The fewest semitones a clip's drawing spans, so a few close notes don't fill it top to bottom. */
const MIN_RANGE = 12;
/** Most canvas pixels drawn per clip; wider clips are stretched. */
const MAX_CANVAS_PX = 4096;

/** The notes a clip plays: those starting inside its trimmed stretch. */
export const heardNotes = (c: Clip): Note[] =>
  (c.notes ?? []).filter((n) => n.start >= c.offset && n.start < c.offset + c.duration);

/** The lowest pitch drawn and how many semitones the drawing spans. */
function pitchRange(notes: Note[]): { low: number; span: number } {
  let low = 127;
  let high = 0;
  for (const n of notes) {
    low = Math.min(low, n.pitch);
    high = Math.max(high, n.pitch);
  }
  if (notes.length === 0) return { low: 60 - MIN_RANGE / 2, span: MIN_RANGE };
  const pad = Math.max(0, MIN_RANGE - (high - low + 1)) / 2;
  return { low: low - Math.ceil(pad), span: Math.max(MIN_RANGE, high - low + 1) };
}

/** Draws a clip's notes into a `w` by `h` box starting at `x0` on `g`: the clip's length fills the width. */
export function paintNotes(g: CanvasRenderingContext2D, c: Clip, box: { x0: number; w: number; h: number }): void {
  const notes = heardNotes(c);
  const { low, span } = pitchRange(notes);
  const row = box.h / (span + 1);
  const px = box.w / c.duration;
  g.fillStyle = NOTE_COLOR;
  for (const n of notes) {
    const x = box.x0 + (n.start - c.offset) * px;
    const w = Math.max(1, Math.min(n.length, c.offset + c.duration - n.start) * px - 1);
    const y = box.h - (n.pitch - low + 1) * row;
    g.fillRect(x, y, w, Math.max(1.5, row * 0.8));
  }
}

/** Draws a clip's notes into its own canvas on the timeline. */
export function drawNotes(canvas: HTMLCanvasElement, c: Clip, widthPx: number): void {
  const scale = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.max(1, Math.min(MAX_CANVAS_PX, Math.round(widthPx * scale)));
  const h = Math.round(canvas.clientHeight * scale) || 64;
  canvas.width = w;
  canvas.height = h;
  paintNotes(canvas.getContext("2d")!, c, { x0: 0, w, h });
}
