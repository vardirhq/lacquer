/**
 * The mix as an audio graph, shared by the player and the render: each
 * track's strip (its effects, level automation, fader, pan, level meter, and
 * sends to the reverb and the delay), the two shared effects with their return
 * strips, and the master strip with its own effects. Settings are applied
 * smoothly from a context time while playing, or at once when rendering.
 */

import { automated, autoPoints, paramValue, valueAt } from "./automation";
import { DelayBus } from "./delay";
import { ReverbBus, TrackChain } from "./fx";
import { audible, dbToGain, type Project, type Track } from "./model";

/** Samples a meter reads at a time. */
export const METER_SAMPLES = 1024;
const SMOOTHING = 0.01;

export interface Strip {
  /** Where sound enters: the effects chain on a track or the master, the fader on a return. */
  input: AudioNode;
  chain?: TrackChain;
  /** The level automation, before the fader. */
  auto?: GainNode;
  gain: GainNode;
  pan: StereoPannerNode;
  meter: AnalyserNode;
  /** Post-fader sends to the reverb and the delay. */
  send?: GainNode;
  echo?: GainNode;
}

/** A strip into `out`, with effects if `chain`, and, on a track, level automation and sends to `buses`. */
export function makeStrip(ctx: BaseAudioContext, out: AudioNode, chain: boolean, buses?: Buses): Strip {
  const gain = ctx.createGain();
  const s: Strip = { input: gain, gain, pan: ctx.createStereoPanner(), meter: ctx.createAnalyser() };
  s.meter.fftSize = METER_SAMPLES;
  s.gain.connect(s.pan).connect(out);
  s.pan.connect(s.meter);
  let last: AudioNode = gain;
  if (buses) {
    s.auto = ctx.createGain();
    s.auto.connect(gain);
    last = s.auto;
    s.send = ctx.createGain();
    s.echo = ctx.createGain();
    s.pan.connect(s.send).connect(buses.reverb.input);
    s.pan.connect(s.echo).connect(buses.delay.input);
  }
  if (chain) {
    s.chain = new TrackChain(ctx);
    s.chain.output.connect(last);
    s.input = s.chain.input;
  } else s.input = last;
  return s;
}

export interface Buses {
  master: Strip;
  reverb: ReverbBus;
  reverbReturn: Strip;
  delay: DelayBus;
  delayReturn: Strip;
}

/** The master strip into `out`, and the shared reverb and delay returning into it. */
export function makeBuses(ctx: BaseAudioContext, out: AudioNode): Buses {
  const master = makeStrip(ctx, out, true);
  const reverb = new ReverbBus(ctx);
  const reverbReturn = makeStrip(ctx, master.input, false);
  reverb.output.connect(reverbReturn.input);
  const delay = new DelayBus(ctx);
  const delayReturn = makeStrip(ctx, master.input, false);
  delay.output.connect(delayReturn.input);
  return { master, reverb, reverbReturn, delay, delayReturn };
}

/** A setter: smoothly from `now`, or at once without it. */
const setter = (now?: number) => (p: AudioParam, v: number) =>
  now === undefined ? (p.value = v) : p.setTargetAtTime(v, now, SMOOTHING);

/** Applies the master, its effects and the two returns. */
export function applyBuses(b: Buses, p: Project, now?: number): void {
  const set = setter(now);
  set(b.master.gain.gain, dbToGain(p.masterDb));
  b.master.chain!.apply(p.master, now);
  b.reverb.apply(p.reverb);
  set(b.reverbReturn.gain.gain, dbToGain(p.reverb.returnDb));
  b.delay.apply(p.delay, p.tempo, now);
  set(b.delayReturn.gain.gain, dbToGain(p.delay.returnDb));
}

/** Applies a track's effects, fader (silent if muted, or another track is soloed), pan and sends. */
export function applyTrack(s: Strip, t: Track, p: Project, now?: number): void {
  const set = setter(now);
  set(s.gain.gain, audible(p, t) ? dbToGain(t.volumeDb) : 0);
  if (!automated(t, "pan")) set(s.pan.pan, t.pan);
  s.chain!.apply(t.fx, now);
  set(s.send!.gain, dbToGain(t.fx.send));
  set(s.echo!.gain, dbToGain(t.fx.echo));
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

/** Unplugs a removed track's strip. */
export function unplug(s: Strip): void {
  s.pan.disconnect();
  s.send?.disconnect();
  s.echo?.disconnect();
}
