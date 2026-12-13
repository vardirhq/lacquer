/**
 * Plays the stems together, in sync, each through its own gain so it can be
 * muted or soloed while playing (with a short ramp, so switching doesn't click).
 */

import type { Stereo } from "../../lib/audio";

/** Ramp time when a stem is muted or unmuted, in seconds. */
const RAMP = 0.015;

const view = (b: AudioBuffer): Stereo => ({
  left: b.getChannelData(0),
  right: b.getChannelData(1),
  sampleRate: b.sampleRate,
});

export class StemPlayer {
  private ctx: AudioContext | undefined;
  private buffers: AudioBuffer[] = [];
  private gains: GainNode[] = [];
  private sources: AudioBufferSourceNode[] = [];
  private startedAt = 0;
  private offset = 0;
  muted: boolean[] = [];
  soloed: boolean[] = [];
  onEnded: () => void = () => {};

  get playing(): boolean {
    return this.sources.length > 0;
  }

  get sampleRate(): number {
    return this.buffers[0]?.sampleRate ?? 0;
  }

  get duration(): number {
    return this.buffers[0]?.duration ?? 0;
  }

  /** Playback position in seconds. */
  get position(): number {
    if (this.playing && this.ctx) return Math.min(this.duration, this.ctx.currentTime - this.startedAt);
    return this.offset;
  }

  /**
   * Replaces the stems, stopped at the start. Returns them as views of the
   * player's own buffers, so the caller can drop its copies and the audio is
   * held once.
   */
  load(stems: Stereo[]): Stereo[] {
    this.stop();
    this.ctx ??= new AudioContext();
    const ctx = this.ctx;
    this.buffers = stems.map((s) => this.buffer(s));
    this.gains = stems.map(() => {
      const g = ctx.createGain();
      g.connect(ctx.destination);
      return g;
    });
    this.muted = stems.map(() => false);
    this.soloed = stems.map(() => false);
    this.offset = 0;
    this.applyGains(false);
    return this.buffers.map(view);
  }

  /** Swaps stem `i` for `stem`, carrying on from the same place if playing. Returns it as `load` does. */
  replace(i: number, stem: Stereo): Stereo {
    const was = this.playing;
    this.pause();
    this.buffers[i] = this.buffer(stem);
    if (was) this.play();
    return view(this.buffers[i]);
  }

  private buffer(s: Stereo): AudioBuffer {
    const b = this.ctx!.createBuffer(2, s.left.length, s.sampleRate);
    b.getChannelData(0).set(s.left);
    b.getChannelData(1).set(s.right);
    return b;
  }

  /** Whether stem `i` is heard: not muted, and soloed if any stem is. */
  audible(i: number): boolean {
    const anySolo = this.soloed.some(Boolean);
    return anySolo ? this.soloed[i] : !this.muted[i];
  }

  private applyGains(ramp = true): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    this.gains.forEach((g, i) => {
      const to = this.audible(i) ? 1 : 0;
      g.gain.cancelScheduledValues(now);
      if (ramp) g.gain.setTargetAtTime(to, now, RAMP / 3);
      else g.gain.value = to;
    });
  }

  toggleMute(i: number): void {
    this.muted[i] = !this.muted[i];
    this.applyGains();
  }

  toggleSolo(i: number): void {
    this.soloed[i] = !this.soloed[i];
    this.applyGains();
  }

  play(): void {
    const ctx = this.ctx;
    if (!ctx || this.playing || !this.buffers.length) return;
    void ctx.resume();
    if (this.offset >= this.duration) this.offset = 0;
    const when = ctx.currentTime + 0.02;
    this.sources = this.buffers.map((buffer, i) => {
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.connect(this.gains[i]);
      src.start(when, this.offset);
      return src;
    });
    const first = this.sources[0];
    first.addEventListener("ended", () => {
      if (this.sources[0] !== first) return;
      this.sources = [];
      this.offset = 0;
      this.onEnded();
    });
    this.startedAt = when - this.offset;
  }

  pause(): void {
    if (!this.playing || !this.ctx) return;
    this.offset = Math.max(0, this.ctx.currentTime - this.startedAt);
    this.stop();
  }

  seek(seconds: number): void {
    const was = this.playing;
    this.pause();
    this.offset = Math.max(0, Math.min(seconds, this.duration));
    if (was) this.play();
  }

  private stop(): void {
    const sources = this.sources;
    this.sources = [];
    for (const s of sources) s.stop();
  }
}
