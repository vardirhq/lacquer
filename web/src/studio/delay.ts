/**
 * The shared delay as Web Audio nodes: a stereo delay whose time follows the
 * tempo, each repeat fed back through a low-pass so it fades and darkens.
 * Ping-pong sends the sound (both sides together) into the left delay, whose
 * repeats cross to the right and back; otherwise each side repeats on its own.
 */

import type { Delay } from "./fx-model";

/** The longest delay made, in seconds: two beats at 40 BPM. */
export const MAX_DELAY_S = 3;
/** The repeats are counted as gone once they fall this far, in dB, for the length of the render's tail. */
const TAIL_DB = -60;
const MAX_TAIL_S = 10;
const SMOOTHING = 0.03;

/** The delay time in seconds at `tempo`. */
export const delaySeconds = (d: Delay, tempo: number) => Math.min(MAX_DELAY_S, (d.beats * 60) / tempo);

/** How long the repeats last after the sound stops, in seconds. */
export function delayTail(d: Delay, tempo: number): number {
  const repeats = d.feedback > 0 ? TAIL_DB / (20 * Math.log10(d.feedback)) : 1;
  return Math.min(MAX_TAIL_S, (repeats + 1) * delaySeconds(d, tempo));
}

export class DelayBus {
  readonly input: GainNode;
  readonly output: ChannelMergerNode;
  private split: ChannelSplitterNode;
  private lines: DelayNode[];
  private tones: BiquadFilterNode[];
  private backs: GainNode[];
  /** Ping-pong's input: both sides summed. */
  private mono: GainNode;
  private pingPong: boolean | undefined;

  constructor(private ctx: BaseAudioContext) {
    this.input = ctx.createGain();
    this.split = ctx.createChannelSplitter(2);
    this.output = ctx.createChannelMerger(2);
    this.mono = ctx.createGain();
    this.mono.channelCount = 1;
    this.mono.channelCountMode = "explicit";
    this.mono.channelInterpretation = "speakers";
    this.lines = [0, 1].map(() => ctx.createDelay(MAX_DELAY_S));
    this.tones = [0, 1].map(() => Object.assign(ctx.createBiquadFilter(), { type: "lowpass" }));
    this.backs = [0, 1].map(() => ctx.createGain());
    this.input.connect(this.split);
    this.input.connect(this.mono);
    for (const [i, line] of this.lines.entries()) {
      line.connect(this.output, 0, i);
      line.connect(this.tones[i]).connect(this.backs[i]);
    }
  }

  /** Wires the input and the feedback for ping-pong or plain stereo. */
  private route(pingPong: boolean): void {
    this.split.disconnect();
    this.mono.disconnect();
    for (const b of this.backs) b.disconnect();
    if (pingPong) {
      // Mixed down to mono, (L + R) / 2, so a centred sound doesn't get louder.
      this.mono.connect(this.lines[0]);
      this.backs[0].connect(this.lines[1]);
      this.backs[1].connect(this.lines[0]);
    } else {
      for (const [i, line] of this.lines.entries()) {
        this.split.connect(line, i);
        this.backs[i].connect(line);
      }
    }
    this.pingPong = pingPong;
  }

  /** Sets the delay: smoothly from context time `now`, or at once when rendering (no `now`). */
  apply(d: Delay, tempo: number, now?: number): void {
    const set = (p: AudioParam, v: number) =>
      now === undefined ? (p.value = v) : p.setTargetAtTime(v, now, SMOOTHING);
    if (this.pingPong !== d.pingPong >= 0.5) this.route(d.pingPong >= 0.5);
    const time = delaySeconds(d, tempo);
    for (const line of this.lines) set(line.delayTime, time);
    for (const t of this.tones) set(t.frequency, Math.min(d.tone, this.ctx.sampleRate / 2));
    for (const b of this.backs) set(b.gain, Math.min(0.9, Math.max(0, d.feedback)));
  }
}
