/**
 * Automation: a track's level and pan drawn as lines of points over time.
 * The level line rides on top of the fader (0 dB leaves it as set), so the
 * fader still sets the track's overall level; the pan line replaces the pan
 * knob while it has points. Between points the value moves in a straight line;
 * before the first and after the last it holds.
 */

import type { Segment } from "./metronome";
import { dbToGain, type AutoParam, type AutoPoint, type Track } from "./model";

/** The range of each line: the level in dB (−48 is near silence) and the pan from left to right. */
export const AUTO_RANGE: Record<AutoParam, [number, number]> = { volume: [-48, 6], pan: [-1, 1] };
/** Ramps are cut into steps of at most this much (dB, or pan), so the level moves evenly in dB, as heard. */
const STEP: Record<AutoParam, number> = { volume: 1, pan: 0.25 };
/** At or below this level the track is silent, in dB. */
const SILENT_DB = -47.5;

export const autoPoints = (t: Track, param: AutoParam): AutoPoint[] => t.automation?.[param] ?? [];

/** Whether a track has a line for `param`. */
export const automated = (t: Track, param: AutoParam) => autoPoints(t, param).length > 0;

/** The line's value at `time`, or `fallback` if it has no points. */
export function valueAt(points: AutoPoint[], time: number, fallback: number): number {
  if (points.length === 0) return fallback;
  if (time <= points[0].time) return points[0].value;
  for (let i = 1; i < points.length; i++) {
    const [a, b] = [points[i - 1], points[i]];
    if (time < b.time) return a.value + ((b.value - a.value) * (time - a.time)) / (b.time - a.time || 1);
  }
  return points[points.length - 1].value;
}

/** What the audio graph is set to for a value: a gain for the level, the pan as it is. */
export function paramValue(param: AutoParam, value: number): number {
  return param === "pan" ? value : value <= SILENT_DB ? 0 : dbToGain(value);
}

/** The value at `from`, every point between `from` and `to`, and the value at `to`, with steps in between. */
function path(points: AutoPoint[], param: AutoParam, from: number, to: number): AutoPoint[] {
  const corners = [
    { time: from, value: valueAt(points, from, 0) },
    ...points.filter((p) => p.time > from && p.time < to),
    { time: to, value: valueAt(points, to, 0) },
  ];
  const out = [corners[0]];
  for (let i = 1; i < corners.length; i++) {
    const [a, b] = [corners[i - 1], corners[i]];
    const steps = Math.max(1, Math.ceil(Math.abs(b.value - a.value) / STEP[param]));
    for (let k = 1; k <= steps; k++) {
      out.push({ time: a.time + ((b.time - a.time) * k) / steps, value: a.value + ((b.value - a.value) * k) / steps });
    }
  }
  return out;
}

/** Schedules the line on `target` for one stretch of the timeline, played from context time `seg.at`. */
export function scheduleLine(target: AudioParam, t: Track, param: AutoParam, seg: Segment): void {
  const points = autoPoints(t, param);
  if (points.length === 0 || seg.to <= seg.from) return;
  const [first, ...rest] = path(points, param, seg.from, seg.to);
  const time = (s: number) => seg.at + s - seg.from;
  target.setValueAtTime(paramValue(param, first.value), seg.at);
  for (const p of rest) target.linearRampToValueAtTime(paramValue(param, p.value), time(p.time));
}

/** Keeps a value inside the line's range. */
export const clampValue = (param: AutoParam, v: number) =>
  Math.min(AUTO_RANGE[param][1], Math.max(AUTO_RANGE[param][0], v));

/** Adds a point to a track's line, keeping it in time order. Returns it. */
export function addPoint(t: Track, param: AutoParam, time: number, value: number): AutoPoint {
  const point = { time: Math.max(0, time), value: clampValue(param, value) };
  const points = [...autoPoints(t, param), point];
  points.sort((a, b) => a.time - b.time);
  t.automation = { ...t.automation, [param]: points };
  return point;
}

/** Moves a point, no further than the points either side of it. */
export function movePoint(t: Track, param: AutoParam, point: AutoPoint, time: number, value: number): void {
  const points = autoPoints(t, param);
  const i = points.indexOf(point);
  const lo = i > 0 ? points[i - 1].time : 0;
  const hi = i < points.length - 1 ? points[i + 1].time : Infinity;
  point.time = Math.min(hi, Math.max(lo, time));
  point.value = clampValue(param, value);
}

export function removePoint(t: Track, param: AutoParam, point: AutoPoint): void {
  t.automation = { ...t.automation, [param]: autoPoints(t, param).filter((p) => p !== point) };
}

export function clearLine(t: Track, param: AutoParam): void {
  t.automation = { ...t.automation, [param]: [] };
}

/** Moves every point with the bars when the tempo changes to `scale` times as slow. */
export function rescaleAutomation(t: Track, scale: number): void {
  for (const points of Object.values(t.automation ?? {})) for (const p of points) p.time *= scale;
}
