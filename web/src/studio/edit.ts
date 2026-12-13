/**
 * Clip edits on the project data: moving, trimming, splitting, fading,
 * duplicating and deleting. None of them touch audio; they only change where
 * a clip sits and which stretch of its source it plays.
 */

import { clipSpeed, newId, sourceTime, type Clip, type Project, type Track } from "./model";

/** The shortest a clip can be trimmed to, in seconds. */
export const MIN_CLIP = 0.02;

export interface Found {
  track: Track;
  clip: Clip;
}

export function findClip(p: Project, id: string): Found | undefined {
  for (const track of p.tracks) {
    const clip = track.clips.find((c) => c.id === id);
    if (clip) return { track, clip };
  }
  return undefined;
}

/** How far a clip can reach: the end of its audio; a clip of notes can be made as long as wanted. */
const sourceLength = (p: Project, c: Clip) =>
  c.notes ? Infinity : (p.sources.find((s) => s.id === c.sourceId)?.duration ?? c.duration);

/** A copy of a clip with its own notes, so editing one doesn't change the other. */
const copyOf = (c: Clip, changes: Partial<Clip>): Clip => ({
  ...c,
  id: newId(),
  ...(c.notes && { notes: c.notes.map((n) => ({ ...n })) }),
  ...changes,
});

/** Keeps fades inside the clip after its length changes. */
function fitFades(c: Clip): void {
  c.fadeIn = Math.min(c.fadeIn, c.duration);
  c.fadeOut = Math.min(c.fadeOut, c.duration - c.fadeIn);
}

/** Moves a clip to `start` seconds on `to` (its own track if the same). */
export function moveClip(p: Project, id: string, to: Track, start: number): void {
  const found = findClip(p, id);
  if (!found) return;
  found.clip.start = Math.max(0, start);
  if (found.track === to) return;
  found.track.clips = found.track.clips.filter((c) => c !== found.clip);
  to.clips.push(found.clip);
}

/** Moves a clip's left edge to `start`, revealing or hiding the start of its source. Its right edge stays. */
export function trimStart(c: Clip, start: number): void {
  const end = c.start + c.duration;
  const speed = clipSpeed(c);
  const s = Math.min(end - MIN_CLIP, Math.max(c.start - c.offset / speed, 0, start));
  c.offset += (s - c.start) * speed;
  c.duration = end - s;
  c.start = s;
  fitFades(c);
}

/** Moves a clip's right edge to `end`, no further than the end of its source. */
export function trimEnd(p: Project, c: Clip, end: number): void {
  const longest = (sourceLength(p, c) - c.offset) / clipSpeed(c);
  c.duration = Math.min(longest, Math.max(MIN_CLIP, end - c.start));
  fitFades(c);
}

/** Sets a fade's length, leaving room for the other fade. */
export function setFade(c: Clip, which: "fadeIn" | "fadeOut", seconds: number): void {
  const other = which === "fadeIn" ? c.fadeOut : c.fadeIn;
  c[which] = Math.min(c.duration - other, Math.max(0, seconds));
}

/** Splits a clip in two at `at` seconds on the timeline. Returns the new right-hand clip, if `at` is inside it. */
export function splitClip(t: Track, c: Clip, at: number): Clip | undefined {
  const cut = at - c.start;
  if (cut < MIN_CLIP || c.duration - cut < MIN_CLIP) return undefined;
  const right = copyOf(c, { start: at, offset: sourceTime(c, cut), duration: c.duration - cut, fadeIn: 0 });
  c.duration = cut;
  c.fadeOut = 0;
  fitFades(c);
  fitFades(right);
  t.clips.splice(t.clips.indexOf(c) + 1, 0, right);
  return right;
}

/** A copy of a clip placed straight after it on the same track. */
export function duplicateClip(t: Track, c: Clip): Clip {
  const copy = copyOf(c, { start: c.start + c.duration });
  t.clips.push(copy);
  return copy;
}

export function deleteClip(p: Project, id: string): void {
  for (const t of p.tracks) t.clips = t.clips.filter((c) => c.id !== id);
}
