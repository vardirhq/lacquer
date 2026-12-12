/**
 * Schedules the notes of instrument tracks: shared by live playback, which
 * schedules a little ahead of the playhead so it follows cycle jumps, and
 * rendering the mix, which schedules everything at once.
 */

import { playNote } from "./instruments";
import type { Segment } from "./metronome";
import type { Clip, Track } from "./model";

/** Context times to schedule between: after `after`, up to `horizon`. */
export interface Span {
  after: number;
  horizon: number;
}

export const EVERYTHING: Span = { after: -Infinity, horizon: Infinity };

interface Target {
  track: Track;
  seg: Segment;
  span: Span;
  dest: AudioNode;
  /** Collects the nodes made. */
  out: AudioScheduledSourceNode[];
}

/** Schedules one clip's notes that start inside the segment and span. */
function clipNotes(c: Clip, { track, seg, span, dest, out }: Target): void {
  const clipEnd = c.start + c.duration;
  const segEnd = seg.at + seg.to - seg.from;
  for (const n of c.notes ?? []) {
    const at = c.start + n.start - c.offset;
    if (at < c.start || at >= clipEnd || at < seg.from || at >= seg.to) continue;
    const when = seg.at + at - seg.from;
    if (when <= span.after || when > span.horizon) continue;
    const length = Math.min(at + n.length, clipEnd) - at;
    const event = { pitch: n.pitch, velocity: n.velocity, when, length: Math.min(length, segEnd - when), gain: c.gain };
    out.push(...playNote(track.instrument, dest, event));
  }
}

/**
 * Schedules the notes of `tracks` that fall in `segments` and start in
 * `span`, into each track's input. Returns the nodes made, to stop them.
 */
export function scheduleNotes(
  tracks: Track[],
  segments: Segment[],
  span: Span,
  input: (t: Track) => AudioNode,
): AudioScheduledSourceNode[] {
  const out: AudioScheduledSourceNode[] = [];
  for (const track of tracks) {
    if (track.kind !== "instrument") continue;
    const dest = input(track);
    for (const seg of segments) for (const c of track.clips) clipNotes(c, { track, seg, span, dest, out });
  }
  return out;
}
