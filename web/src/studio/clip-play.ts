/** Plays one clip into a node, with its fades and crossfades: shared by live playback and rendering the mix. */

import type { Segment } from "./metronome";
import { clipGainAt, clipSpeed, sourceTime, type Faded } from "./model";

/** Points in a crossfade's curve: the gain is interpolated straight between them. */
const CURVE_POINTS = 64;

/**
 * Schedules a clip's gain with its fades, for a clip that starts playing
 * `from` seconds into itself at context time `at`: straight ramps for fades,
 * equal-power curves for crossfades.
 */
export function fadeGain(g: AudioParam, c: Faded, from: number, at: number): void {
  const time = (t: number) => at + t - from;
  const outStart = c.duration - c.fadeOut;
  const fade = (a: number, b: number, cross: boolean | undefined, to: number) => {
    if (b <= a) return;
    if (cross) {
      const curve = Float32Array.from({ length: CURVE_POINTS }, (_, i) =>
        clipGainAt(c, a + ((b - a) * i) / (CURVE_POINTS - 1)),
      );
      g.setValueCurveAtTime(curve, time(a), b - a);
    } else {
      g.setValueAtTime(clipGainAt(c, a), time(a));
      g.linearRampToValueAtTime(to, time(b));
    }
  };
  if (from < c.fadeIn) fade(from, c.fadeIn, c.crossIn, c.gain);
  const steady = Math.max(from, c.fadeIn);
  if (steady < outStart) g.setValueAtTime(c.gain, time(steady));
  if (c.fadeOut > 0) fade(Math.max(from, outStart), c.duration, c.crossOut, 0);
}

/**
 * Schedules the part of `c` that falls in `seg`, from `buffer` into `dest`:
 * its source, or, if `stretched`, the source already at the clip's speed and
 * pitch. A clip at another speed whose stretched copy isn't ready plays its
 * source faster or slower, like tape. Returns the source node, or nothing if
 * the clip is outside the segment.
 */
export function playClip(
  c: Faded,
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
