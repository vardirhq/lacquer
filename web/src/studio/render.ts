/**
 * Renders the mix offline, faster than real time: the same graph as live
 * playback (each track's effects, automation, fader, pan and reverb send, the shared
 * reverb and the master fader), with every clip (stretched where it is) and its fades and every
 * instrument track's notes, into one stereo buffer.
 */

import { playClip } from "./clip-play";
import { crossfaded } from "./crossfade";
import { MAX_TAIL, ReverbBus, TrackChain } from "./fx";
import { loadInstruments } from "./instruments";
import { scheduleLine } from "./automation";
import type { Segment } from "./metronome";
import { audible, dbToGain, isStretched, projectEnd, type Project, type Track } from "./model";
import { EVERYTHING, scheduleNotes } from "./note-play";
import { sourceAudio } from "./sources";
import { allStretched, stretchedAudio } from "./stretched";

export interface RenderRange {
  from: number;
  to: number;
}

/** Time for the last notes to die away after they are let go, in seconds. */
const RELEASE_TAIL = 1.5;

/** The whole song, plus the reverb's tail when any track sends to it, or time for the last notes to fade. */
export function songRange(p: Project): RenderRange {
  const sends = p.tracks.some((t) => t.fx.send > -60 && audible(p, t));
  const notes = p.tracks.some((t) => t.kind === "instrument" && audible(p, t));
  const tail = Math.max(sends ? Math.min(MAX_TAIL, p.reverb.decay * 1.2) : 0, notes ? RELEASE_TAIL : 0);
  return { from: 0, to: projectEnd(p) + tail };
}

/** Builds one track's effects, automation, fader, pan and send into `to`, and schedules its clips and notes. */
function renderTrack(t: Track, to: { master: AudioNode; reverb: AudioNode }, seg: Segment): void {
  const ctx = to.master.context;
  const chain = new TrackChain(ctx);
  chain.apply(t.fx);
  const auto = ctx.createGain();
  const fader = ctx.createGain();
  fader.gain.value = dbToGain(t.volumeDb);
  const pan = ctx.createStereoPanner();
  pan.pan.value = t.pan;
  chain.output.connect(auto).connect(fader).connect(pan).connect(to.master);
  scheduleLine(auto.gain, t, "volume", seg);
  scheduleLine(pan.pan, t, "pan", seg);
  const send = ctx.createGain();
  send.gain.value = dbToGain(t.fx.send);
  pan.connect(send).connect(to.reverb);
  for (const c of crossfaded(t)) {
    const audio = sourceAudio(c.sourceId);
    const copy = isStretched(c) ? stretchedAudio(c) : undefined;
    if (audio) playClip(c, copy ?? audio.buffer, chain.input, seg, copy !== undefined);
  }
  scheduleNotes([t], [seg], EVERYTHING, () => chain.input);
}

export async function renderMix(p: Project, range: RenderRange, sampleRate: number): Promise<AudioBuffer> {
  await Promise.all([loadInstruments(p), allStretched(p)]);
  const length = Math.max(1, Math.ceil((range.to - range.from) * sampleRate));
  const ctx = new OfflineAudioContext(2, length, sampleRate);
  const master = ctx.createGain();
  master.gain.value = dbToGain(p.masterDb);
  master.connect(ctx.destination);
  const reverb = new ReverbBus(ctx);
  reverb.apply(p.reverb);
  const reverbReturn = ctx.createGain();
  reverbReturn.gain.value = dbToGain(p.reverb.returnDb);
  reverb.output.connect(reverbReturn).connect(master);
  const seg = { at: 0, from: range.from, to: range.to };
  for (const t of p.tracks) if (audible(p, t)) renderTrack(t, { master, reverb: reverb.input }, seg);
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
