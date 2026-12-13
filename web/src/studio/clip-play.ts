/** Plays one clip into a node, with its fades: shared by live playback and rendering the mix. */

import type { Segment } from "./metronome";
import { clipGainAt, clipSpeed, sourceTime, type Clip } from "./model";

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
 * Schedules the part of `c` that falls in `seg`, from `buffer` into `dest`:
 * its source, or, if `stretched`, the source already at the clip's speed and
 * pitch. A clip at another speed whose stretched copy isn't ready plays its
 * source faster or slower, like tape. Returns the source node, or nothing if
 * the clip is outside the segment.
 */
export function playClip(
  c: Clip,
  buffer: AudioBuffer,
  dest: AudioNode,
  seg: Segment,
  stretched = false,
): AudioBufferSourceNode | undefined {
  const start = Math.max(seg.from, c.start);
  const stop = Math.min(seg.to, c.start + c.duration);
  if (stop <= start) return undefined;
  const ctx = dest.context;
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  // Seconds of `buffer` per second of the timeline.
  const rate = stretched ? 1 : clipSpeed(c);
  src.playbackRate.value = rate;
  const clipGain = ctx.createGain();
  fadeGain(clipGain.gain, c, start - c.start, seg.at + start - seg.from);
  src.connect(clipGain).connect(dest);
  const from = stretched ? c.offset / clipSpeed(c) + start - c.start : sourceTime(c, start - c.start);
  src.start(seg.at + start - seg.from, from, (stop - start) * rate);
  return src;
}
