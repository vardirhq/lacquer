/**
 * Renders the mix offline, faster than real time: the same graph as live
 * playback (strip-graph.ts: every track's strip, the shared reverb and delay,
 * and the master's effects and fader), with every clip (stretched where it is) and its fades and every
 * instrument track's notes, into one stereo buffer.
 */

import { playClip } from "./clip-play";
import { crossfaded } from "./crossfade";
import { delayTail } from "./delay";
import { MAX_TAIL } from "./fx";
import { loadInstruments } from "./instruments";
import { scheduleLine } from "./automation";
import type { Segment } from "./metronome";
import { audible, isStretched, projectEnd, type Project, type Track } from "./model";
import { EVERYTHING, scheduleNotes } from "./note-play";
import { sourceAudio } from "./sources";
import { allStretched, stretchedAudio } from "./stretched";
import { applyBuses, applyTrack, makeBuses, makeStrip, type Buses } from "./strip-graph";

export interface RenderRange {
  from: number;
  to: number;
}

/** Time for the last notes to die away after they are let go, in seconds. */
const RELEASE_TAIL = 1.5;

/** The whole song, plus the reverb's and the delay's tails where tracks send to them, or time for notes to fade. */
export function songRange(p: Project): RenderRange {
  const heard = p.tracks.filter((t) => audible(p, t));
  const reverb = heard.some((t) => t.fx.send > -60) ? Math.min(MAX_TAIL, p.reverb.decay * 1.2) : 0;
  const delay = heard.some((t) => t.fx.echo > -60) ? delayTail(p.delay, p.tempo) : 0;
  const notes = heard.some((t) => t.kind === "instrument") ? RELEASE_TAIL : 0;
  return { from: 0, to: projectEnd(p) + Math.max(reverb, delay, notes) };
}

/** Name unavailable sources once, only for audio clips actually scheduled in this range. */
export function missingAudio(p: Project, range: RenderRange): string[] {
  const missing = new Set<string>();
  const names = new Map(p.sources.map((s) => [s.id, s.name]));
  for (const track of p.tracks) {
    if (track.kind !== "audio" || !audible(p, track)) continue;
    for (const clip of track.clips) {
      if (clip.start >= range.to || clip.start + clip.duration <= range.from) continue;
      if (!sourceAudio(clip.sourceId)) missing.add(names.get(clip.sourceId) ?? track.name);
    }
  }
  return [...missing];
}

/** Builds one track's strip into the buses, and schedules its automation, clips and notes. */
function renderTrack(p: Project, t: Track, buses: Buses, seg: Segment): void {
  const s = makeStrip(buses.master.input.context, buses.master.input, true, buses);
  applyTrack(s, t, p);
  scheduleLine(s.auto!.gain, t, "volume", seg);
  scheduleLine(s.pan.pan, t, "pan", seg);
  for (const c of crossfaded(t)) {
    const audio = sourceAudio(c.sourceId);
    const copy = isStretched(c) ? stretchedAudio(c) : undefined;
    if (audio) playClip(c, copy ?? audio.buffer, s.input, seg, copy !== undefined);
  }
  scheduleNotes([t], [seg], EVERYTHING, () => s.input);
}

export async function renderMix(p: Project, range: RenderRange, sampleRate: number): Promise<AudioBuffer> {
  await Promise.all([loadInstruments(p), allStretched(p)]);
  const length = Math.max(1, Math.ceil((range.to - range.from) * sampleRate));
  const ctx = new OfflineAudioContext(2, length, sampleRate);
  const buses = makeBuses(ctx, ctx.destination);
  applyBuses(buses, p);
  const seg = { at: 0, from: range.from, to: range.to };
  for (const t of p.tracks) if (audible(p, t)) renderTrack(p, t, buses, seg);
  return ctx.startRendering();
}

/** The highest sample in a buffer, in dBFS. */
export function peakDb(buffer: AudioBuffer): number {
  let peak = 0;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    for (const x of buffer.getChannelData(c)) peak = Math.max(peak, Math.abs(x));
  }
  return peak > 0 ? 20 * Math.log10(peak) : -Infinity;
}
