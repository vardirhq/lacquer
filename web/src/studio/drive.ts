/**
 * Saturation as Web Audio nodes: a soft clipper (tanh, oversampled four times
 * so its new harmonics don't fold back down as aliasing) between a gain that
 * pushes the sound into it and one that brings it back, so quiet sounds pass
 * at the same level and only the peaks are rounded off. Then a low-pass for
 * tone and an output gain. Off, the clipper is taken out of the sound.
 */

import { dbToGain } from "./model";
import { MAX_TONE, type Drive } from "./fx-model";

/** The clipper's curve covers inputs up to this many times its knee, so loud peaks aren't cut flat. */
const HEADROOM = 64;
const CURVE_POINTS = 16_385;
const SMOOTHING = 0.02;

let curve: Float32Array<ArrayBuffer> | undefined;

/** tanh over the curve's whole range: the knee at 1/HEADROOM of it. */
function tanhCurve(): Float32Array<ArrayBuffer> {
  curve ??= Float32Array.from({ length: CURVE_POINTS }, (_, i) =>
    Math.tanh(HEADROOM * ((2 * i) / (CURVE_POINTS - 1) - 1)),
  );
  return curve;
}

export class DriveStage {
  readonly input: GainNode;
  readonly output: GainNode;
  private shaper: WaveShaperNode;
  private back: GainNode;
  private tone: BiquadFilterNode;
  private on: boolean | undefined;

  constructor(ctx: BaseAudioContext) {
    this.input = ctx.createGain();
    this.shaper = ctx.createWaveShaper();
    this.shaper.oversample = "4x";
    this.back = ctx.createGain();
    this.tone = ctx.createBiquadFilter();
    this.tone.type = "lowpass";
    this.tone.Q.value = Math.SQRT1_2;
    this.output = ctx.createGain();
    this.input.connect(this.shaper).connect(this.back).connect(this.tone).connect(this.output);
  }

  /** Sets the stage: smoothly from context time `now`, or at once when rendering (no `now`). */
  apply(d: Drive, now?: number): void {
    const set = (p: AudioParam, v: number) =>
      now === undefined ? (p.value = v) : p.setTargetAtTime(v, now, SMOOTHING);
    if (d.on !== this.on) this.shaper.curve = d.on ? tanhCurve() : null;
    this.on = d.on;
    const push = dbToGain(d.drive);
    set(this.input.gain, d.on ? push / HEADROOM : 1);
    set(this.back.gain, d.on ? 1 / push : 1);
    // At the Nyquist frequency a low-pass lets everything through.
    const nyquist = this.tone.context.sampleRate / 2;
    set(this.tone.frequency, d.on && d.tone < MAX_TONE ? Math.min(d.tone, nyquist) : nyquist);
    set(this.output.gain, d.on ? dbToGain(d.output) : 1);
  }
}
