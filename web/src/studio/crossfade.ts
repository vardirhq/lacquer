/**
 * Crossfades: where a clip starts before the one before it on the same track
 * has ended, the two cross over the overlap, the earlier fading out as the
 * later fades in, with equal-power curves so the level holds steady between
 * unrelated sounds. Nothing is stored: the overlap is the crossfade, so moving
 * or trimming a clip changes it, and pulling the clips apart removes it. A
 * longer fade set by hand is kept.
 */

import type { Clip, Faded, Track } from "./model";

/** Fits both fades inside the clip, shortening them in proportion if they would meet past each other. */
function fit(c: Faded): void {
  const total = c.fadeIn + c.fadeOut;
  if (total <= c.duration) return;
  c.fadeIn *= c.duration / total;
  c.fadeOut *= c.duration / total;
}

/** The track's clips as they play, with their crossfades. Clips of notes are left as they are. */
export function crossfaded(t: Track): Faded[] {
  const clips: Faded[] = t.clips.map((c) => ({ ...c }));
  const audio = clips.filter((c) => !c.notes);
  audio.sort((a, b) => a.start - b.start);
  for (const [i, b] of audio.entries()) {
    const end = b.start + b.duration;
    // The earlier clip reaching furthest into this one, if this one goes on past it.
    let a: Faded | undefined;
    for (const x of audio.slice(0, i)) {
      const xEnd = x.start + x.duration;
      if (x.start < b.start && xEnd > b.start && xEnd < end && (!a || xEnd > a.start + a.duration)) a = x;
    }
    if (!a) continue;
    const overlap = a.start + a.duration - b.start;
    if (overlap > b.fadeIn) [b.fadeIn, b.crossIn] = [overlap, true];
    if (overlap > a.fadeOut) [a.fadeOut, a.crossOut] = [overlap, true];
  }
  for (const c of audio) fit(c);
  return clips;
}

/** One clip with its crossfades on its track: for drawing it. */
export function crossfadedClip(t: Track, c: Clip): Faded {
  return crossfaded(t).find((x) => x.id === c.id) ?? c;
}
