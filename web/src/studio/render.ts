/**
 * Renders the mix offline, faster than real time: the same graph as live
 * playback (each track's effects, fader, pan and reverb send, the shared
 * reverb and the master fader), with every clip and its fades, into one
 * stereo buffer.
 */

import { playClip } from "./clip-play";
import { MAX_TAIL, ReverbBus, TrackChain } from "./fx";
import { audible, dbToGain, projectEnd, type Project } from "./model";
import { sourceAudio } from "./sources";

export interface RenderRange {
  from: number;
  to: number;
}

/** The whole song, plus the reverb's tail when any track sends to it. */
export function songRange(p: Project): RenderRange {
  const sends = p.tracks.some((t) => t.fx.send > -60 && audible(p, t));
  const tail = sends ? Math.min(MAX_TAIL, p.reverb.decay * 1.2) : 0;
  return { from: 0, to: projectEnd(p) + tail };
}

export async function renderMix(p: Project, range: RenderRange, sampleRate: number): Promise<AudioBuffer> {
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
  for (const t of p.tracks) {
    if (!audible(p, t)) continue;
    const chain = new TrackChain(ctx);
    chain.apply(t.fx);
    const fader = ctx.createGain();
    fader.gain.value = dbToGain(t.volumeDb);
    const pan = ctx.createStereoPanner();
    pan.pan.value = t.pan;
    chain.output.connect(fader).connect(pan).connect(master);
    const send = ctx.createGain();
    send.gain.value = dbToGain(t.fx.send);
    pan.connect(send).connect(reverb.input);
    for (const c of t.clips) {
      const audio = sourceAudio(c.sourceId);
      if (audio) playClip(c, audio.buffer, chain.input, seg);
    }
  }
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
