/**
 * Plays any number of versions of one track and switches between them at
 * the same moment, for blind comparison. Each version has its own gain (to
 * match loudness) and time offset (to line it up), and a switch crossfades
 * over a few milliseconds so it doesn't click.
 */

import type { Stereo } from "./audio";

/** Crossfade length when switching versions, in seconds. */
const FADE_S = 0.015;

export interface Version {
  audio: Stereo;
  /** Linear gain applied on playback. */
  gain: number;
  /** Where this version's moment t is, in seconds: t + offset. */
  offset: number;
}

export class Switcher {
  private audioContext: AudioContext | undefined;
  private buffers: AudioBuffer[] = [];
  private versions: Version[] = [];
  private live: { source: AudioBufferSourceNode; gain: GainNode } | undefined;
  private startedAt = 0;
  private from = 0;
  current = 0;
  onEnded: () => void = () => {};

  /** Made on first use, so the browser sees it start from a click. */
  private get ctx(): AudioContext {
    return (this.audioContext ??= new AudioContext());
  }

  load(versions: Version[]): void {
    this.stop();
    this.from = 0;
    this.current = 0;
    this.versions = versions;
    this.buffers = versions.map(({ audio }) => {
      const b = this.ctx.createBuffer(2, audio.left.length, audio.sampleRate);
      b.copyToChannel(audio.left as Float32Array<ArrayBuffer>, 0);
      b.copyToChannel(audio.right as Float32Array<ArrayBuffer>, 1);
      return b;
    });
  }

  /** The length all versions share, in the first version's time. */
  get duration(): number {
    return Math.min(...this.versions.map((v, i) => this.buffers[i].duration - Math.max(0, v.offset)));
  }

  get playing(): boolean {
    return this.live !== undefined;
  }

  get position(): number {
    return this.live ? Math.min(this.duration, this.ctx.currentTime - this.startedAt) : this.from;
  }

  /** Starts version `i` at `at` seconds, fading in. */
  private start(i: number, at: number): void {
    const { ctx } = this;
    const source = ctx.createBufferSource();
    const gain = ctx.createGain();
    source.buffer = this.buffers[i];
    source.connect(gain).connect(ctx.destination);
    const now = ctx.currentTime;
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(this.versions[i].gain, now + FADE_S);
    const into = Math.max(0, at + this.versions[i].offset);
    source.start(now, into, Math.max(0, this.duration - at));
    source.addEventListener("ended", () => {
      if (this.live?.source !== source) return;
      this.live = undefined;
      this.from = 0;
      this.onEnded();
    });
    this.live = { source, gain };
    this.startedAt = now - at;
  }

  /** Fades out whatever is playing. */
  private fadeOut(): void {
    if (!this.live) return;
    const { source, gain } = this.live;
    const now = this.ctx.currentTime;
    gain.gain.setValueAtTime(gain.gain.value, now);
    gain.gain.linearRampToValueAtTime(0, now + FADE_S);
    source.stop(now + FADE_S);
    this.live = undefined;
  }

  play(): void {
    if (this.playing || !this.buffers.length) return;
    void this.ctx.resume();
    if (this.from >= this.duration) this.from = 0;
    this.start(this.current, this.from);
  }

  stop(): void {
    if (!this.live) return;
    this.from = this.position;
    this.fadeOut();
  }

  /** Switches to version `i`, at the same moment if playing. */
  select(i: number): void {
    if (i === this.current || i >= this.buffers.length) return;
    this.current = i;
    if (!this.live) return;
    const at = this.position;
    this.fadeOut();
    this.start(i, at);
  }

  seek(seconds: number): void {
    const at = Math.max(0, Math.min(seconds, this.duration));
    if (!this.live) {
      this.from = at;
      return;
    }
    this.fadeOut();
    this.start(this.current, at);
  }
}
