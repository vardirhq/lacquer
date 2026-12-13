/**
 * Effects as Web Audio nodes. A track's chain (and the master's) is input →
 * low cut → low shelf → mid bell → high shelf → saturation (drive.ts) →
 * compressor → makeup gain, before its fader. An
 * effect that is off is set flat rather than unplugged, so switching it never
 * clicks. The shared reverb is a convolver fed by every track's send, with an
 * impulse response made here from decaying noise.
 */

import { DriveStage } from "./drive";
import { HIGH_SHELF_HZ, LOW_SHELF_HZ, MID_Q, MIN_LOW_CUT, type Eq, type Inserts, type Reverb } from "./fx-model";

/** Smoothing for parameter changes, in seconds. */
const SMOOTHING = 0.02;
/** The longest reverb tail made, in seconds. */
export const MAX_TAIL = 8;
/** A high-pass this low passes everything we can hear. */
const OPEN_HZ = 5;

function filters(ctx: BaseAudioContext): BiquadFilterNode[] {
  const types: BiquadFilterType[] = ["highpass", "lowshelf", "peaking", "highshelf"];
  return types.map((type) => {
    const f = ctx.createBiquadFilter();
    f.type = type;
    return f;
  });
}

/** Sets the four EQ filters, as plain values or as smoothed changes from `now`. */
function setEq(f: BiquadFilterNode[], eq: Eq, now?: number): void {
  const on = eq.on;
  const set = (p: AudioParam, v: number) => (now === undefined ? (p.value = v) : p.setTargetAtTime(v, now, SMOOTHING));
  set(f[0].frequency, on && eq.lowCut > MIN_LOW_CUT ? eq.lowCut : OPEN_HZ);
  set(f[1].frequency, LOW_SHELF_HZ);
  set(f[1].gain, on ? eq.low : 0);
  set(f[2].frequency, eq.midFreq);
  set(f[2].Q, MID_Q);
  set(f[2].gain, on ? eq.mid : 0);
  set(f[3].frequency, HIGH_SHELF_HZ);
  set(f[3].gain, on ? eq.high : 0);
}

export class TrackChain {
  readonly input: GainNode;
  readonly output: GainNode;
  private eq: BiquadFilterNode[];
  private drive: DriveStage;
  readonly comp: DynamicsCompressorNode;

  constructor(ctx: BaseAudioContext) {
    this.input = ctx.createGain();
    this.eq = filters(ctx);
    this.drive = new DriveStage(ctx);
    this.comp = ctx.createDynamicsCompressor();
    this.comp.knee.value = 6;
    this.output = ctx.createGain();
    let node: AudioNode = this.input;
    for (const n of this.eq) node = node.connect(n);
    node.connect(this.drive.input);
    this.drive.output.connect(this.comp).connect(this.output);
  }

  /** Sets the effects: smoothly from context time `now`, or at once when rendering (no `now`). */
  apply(fx: Inserts, now?: number): void {
    setEq(this.eq, fx.eq, now);
    this.drive.apply(fx.drive, now);
    const c = fx.comp;
    const smooth = (p: AudioParam, v: number) =>
      now === undefined ? (p.value = v) : p.setTargetAtTime(v, now, SMOOTHING);
    smooth(this.comp.threshold, c.on ? c.threshold : 0);
    smooth(this.comp.ratio, c.on ? c.ratio : 1);
    smooth(this.comp.attack, c.attack / 1000);
    smooth(this.comp.release, c.release / 1000);
    smooth(this.output.gain, c.on ? 10 ** (c.makeup / 20) : 1);
  }
}

/** Stereo decaying noise, darker as it fades: a plain-sounding room. */
function impulse(ctx: BaseAudioContext, decay: number, tone: number): AudioBuffer {
  const rate = ctx.sampleRate;
  const length = Math.round(Math.min(MAX_TAIL, decay * 1.2) * rate);
  const buf = ctx.createBuffer(2, Math.max(1, length), rate);
  // One-pole low-pass whose cutoff starts at `tone` and falls as the tail goes on.
  for (let ch = 0; ch < 2; ch++) {
    const data = buf.getChannelData(ch);
    let y = 0;
    for (let i = 0; i < length; i++) {
      const t = i / rate;
      const cutoff = tone * Math.exp(-t / decay);
      const a = 1 - Math.exp((-2 * Math.PI * Math.max(cutoff, 200)) / rate);
      y += a * (Math.random() * 2 - 1 - y);
      data[i] = y * Math.exp((-6.9 * t) / decay);
    }
  }
  return buf;
}

export class ReverbBus {
  readonly input: GainNode;
  readonly output: GainNode;
  private convolver: ConvolverNode;
  private made = "";

  constructor(private ctx: BaseAudioContext) {
    this.input = ctx.createGain();
    this.convolver = ctx.createConvolver();
    this.output = ctx.createGain();
    this.input.connect(this.convolver).connect(this.output);
  }

  apply(r: Reverb): void {
    const key = `${r.decay}/${r.tone}`;
    if (key !== this.made) {
      this.convolver.buffer = impulse(this.ctx, r.decay, r.tone);
      this.made = key;
    }
  }
}

let offline: OfflineAudioContext | undefined;

/** The EQ's response in dB at each frequency, for drawing its curve. */
export function eqResponse(eq: Eq, freqs: Float32Array<ArrayBuffer>): Float32Array {
  offline ??= new OfflineAudioContext(1, 1, 48000);
  const f = filters(offline);
  setEq(f, { ...eq, on: true });
  const total = new Float32Array(freqs.length).fill(1);
  const mag = new Float32Array(freqs.length);
  const phase = new Float32Array(freqs.length);
  for (const filter of f) {
    filter.getFrequencyResponse(freqs, mag, phase);
    for (let i = 0; i < freqs.length; i++) total[i] *= mag[i];
  }
  return total.map((m) => 20 * Math.log10(Math.max(m, 1e-6)));
}
