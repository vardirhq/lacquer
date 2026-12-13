/**
 * One channel strip of the player's audio graph: a track's effects, its level
 * automation, fader, pan, level meter and reverb send; or, without a track,
 * just the fader, pan and meter (the master and the reverb's return).
 */

import { autoPoints, paramValue, valueAt } from "./automation";
import { TrackChain } from "./fx";
import type { Track } from "./model";

/** Samples a meter reads at a time. */
export const METER_SAMPLES = 1024;

export interface Strip {
  /** Where sound enters: the effects chain on a track, the fader elsewhere. */
  input: AudioNode;
  chain?: TrackChain;
  /** The level automation, before the fader. */
  auto?: GainNode;
  gain: GainNode;
  pan: StereoPannerNode;
  meter: AnalyserNode;
  /** Post-fader send to the reverb. */
  send?: GainNode;
}

/** A strip into `out`; a track's strip, with effects and a send to `reverb`, if `reverb` is given. */
export function makeStrip(ctx: AudioContext, out: AudioNode, reverb?: AudioNode): Strip {
  const gain = ctx.createGain();
  const s: Strip = { input: gain, gain, pan: ctx.createStereoPanner(), meter: ctx.createAnalyser() };
  s.meter.fftSize = METER_SAMPLES;
  s.gain.connect(s.pan).connect(out);
  s.pan.connect(s.meter);
  if (reverb) {
    s.chain = new TrackChain(ctx);
    s.auto = ctx.createGain();
    s.chain.output.connect(s.auto).connect(gain);
    s.input = s.chain.input;
    s.send = ctx.createGain();
    s.pan.connect(s.send).connect(reverb);
  }
  return s;
}

/** Stops a track strip's automation ramps, holding each line's value at `time` on the timeline. */
export function holdLines(s: Strip, t: Track, time: number): void {
  for (const [param, target] of [
    ["volume", s.auto!.gain],
    ["pan", s.pan.pan],
  ] as const) {
    target.cancelScheduledValues(0);
    const fallback = param === "pan" ? t.pan : 0;
    target.value = paramValue(param, valueAt(autoPoints(t, param), time, fallback));
  }
}
