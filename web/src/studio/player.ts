/**
 * Plays a project through the Web Audio graph: each track has a gain and a
 * pan node into a master gain, and every clip that overlaps the play range
 * is scheduled as its own buffer source, to the sample.
 */

import { audible, dbToGain, type Project, type Track } from "./model";
import { sourceAudio } from "./sources";

interface Strip {
  gain: GainNode;
  pan: StereoPannerNode;
}

export class StudioPlayer {
  private ctx: AudioContext | undefined;
  private master: GainNode | undefined;
  private strips = new Map<string, Strip>();
  private playingSources: AudioBufferSourceNode[] = [];
  private startedAt = 0;
  private from = 0;
  private stopTimer = 0;
  /** Called when playback reaches the end of the project. */
  onEnded: () => void = () => {};

  get playing(): boolean {
    return this.playingSources.length > 0 || this.stopTimer !== 0;
  }

  /** The playhead in seconds. */
  position(): number {
    return this.playing && this.ctx ? this.from + this.ctx.currentTime - this.startedAt : this.from;
  }

  private context(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: "playback" });
      this.master = this.ctx.createGain();
      this.master.connect(this.ctx.destination);
    }
    return this.ctx;
  }

  private strip(track: Track): Strip {
    let s = this.strips.get(track.id);
    if (!s) {
      const ctx = this.context();
      s = { gain: ctx.createGain(), pan: ctx.createStereoPanner() };
      s.gain.connect(s.pan).connect(this.master!);
      this.strips.set(track.id, s);
    }
    return s;
  }

  /** Applies every track's volume, pan, mute and solo, live. */
  mix(p: Project): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    for (const t of p.tracks) {
      const s = this.strip(t);
      s.gain.gain.setTargetAtTime(audible(p, t) ? dbToGain(t.volumeDb) : 0, now, 0.01);
      s.pan.pan.setTargetAtTime(t.pan, now, 0.01);
    }
    for (const [id, s] of this.strips) {
      if (p.tracks.some((t) => t.id === id)) continue;
      s.pan.disconnect();
      this.strips.delete(id);
    }
  }

  /** Starts playing from `from` seconds, replacing anything already playing. */
  async play(p: Project, from: number, end: number): Promise<void> {
    this.stopSources();
    const ctx = this.context();
    await ctx.resume();
    this.mix(p);
    const when = ctx.currentTime + 0.05;
    for (const t of p.tracks) {
      for (const c of t.clips) {
        const audio = sourceAudio(c.sourceId);
        if (!audio || c.start + c.duration <= from) continue;
        const skip = Math.max(0, from - c.start);
        const src = ctx.createBufferSource();
        src.buffer = audio.buffer;
        const clipGain = ctx.createGain();
        clipGain.gain.value = c.gain;
        src.connect(clipGain).connect(this.strip(t).gain);
        src.start(when + Math.max(0, c.start - from), c.offset + skip, c.duration - skip);
        this.playingSources.push(src);
      }
    }
    this.from = from;
    this.startedAt = when;
    this.stopTimer = window.setTimeout(() => this.ended(), Math.max(0, end - from) * 1000 + 50);
  }

  private ended(): void {
    this.from = this.position();
    this.stopSources();
    this.onEnded();
  }

  /** Stops, keeping the playhead where it is. */
  pause(): void {
    this.from = this.position();
    this.stopSources();
  }

  /** Moves the playhead without playing. */
  setPosition(seconds: number): void {
    this.from = Math.max(0, seconds);
  }

  private stopSources(): void {
    for (const s of this.playingSources) {
      try {
        s.stop();
      } catch {
        // Already stopped.
      }
      s.disconnect();
    }
    this.playingSources = [];
    clearTimeout(this.stopTimer);
    this.stopTimer = 0;
  }
}
