/** Plays one clip into a node, with its fades: shared by live playback and rendering the mix. */

import type { Segment } from "./metronome";
import { clipGainAt, type Clip } from "./model";

/**
 * Schedules a clip's gain with its fades (linear ramps), for a clip that
 * starts playing `from` seconds into itself at context time `at`.
 */
export function fadeGain(g: AudioParam, c: Clip, from: number, at: number): void {
  const time = (t: number) => at + t - from;
  g.setValueAtTime(clipGainAt(c, from), at);
  if (from < c.fadeIn) g.linearRampToValueAtTime(c.gain, time(c.fadeIn));
  if (c.fadeOut <= 0) return;
  const fadeStart = c.duration - c.fadeOut;
  if (from < fadeStart) g.setValueAtTime(c.gain, time(fadeStart));
  g.linearRampToValueAtTime(0, time(c.duration));
}

/**
 * Schedules the part of `c` that falls in `seg`, from `buffer` into `dest`.
 * Returns the source node, or nothing if the clip is outside the segment.
 */
export function playClip(
  c: Clip,
  buffer: AudioBuffer,
  dest: AudioNode,
  seg: Segment,
): AudioBufferSourceNode | undefined {
  const start = Math.max(seg.from, c.start);
  const stop = Math.min(seg.to, c.start + c.duration);
  if (stop <= start) return undefined;
  const ctx = dest.context;
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  const clipGain = ctx.createGain();
  fadeGain(clipGain.gain, c, start - c.start, seg.at + start - seg.from);
  src.connect(clipGain).connect(dest);
  src.start(seg.at + start - seg.from, c.offset + start - c.start, stop - start);
  return src;
}
