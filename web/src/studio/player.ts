/**
 * Plays a project through the Web Audio graph: each track has a gain, a pan
 * and a level meter into the master fader. Playback is a run of segments
 * (one stretch of the timeline each), so cycle mode can queue the next pass
 * to the sample before the current one ends.
 */

import { audible, clipGainAt, dbToGain, type Clip, type Project, type Track } from "./model";
import { sourceAudio } from "./sources";

/** Queue the next cycle pass this long before the current one ends, in seconds. */
const LOOKAHEAD = 0.3;
/** Delay before the first sound, so every clip starts together, in seconds. */
const START_DELAY = 0.05;
const SMOOTHING = 0.01;

interface Strip {
  gain: GainNode;
  pan: StereoPannerNode;
  meter: AnalyserNode;
}

/** A stretch of the timeline, `from`–`to` seconds, playing from context time `at`. */
interface Segment {
  at: number;
  from: number;
  to: number;
}

/**
 * Schedules a clip's gain with its fades (linear ramps), for a clip that
 * starts playing `from` seconds into itself at context time `at`.
 */
function fadeGain(g: AudioParam, c: Clip, from: number, at: number): void {
  const time = (t: number) => at + t - from;
  g.setValueAtTime(clipGainAt(c, from), at);
  if (from < c.fadeIn) g.linearRampToValueAtTime(c.gain, time(c.fadeIn));
  if (c.fadeOut <= 0) return;
  const fadeStart = c.duration - c.fadeOut;
  if (from < fadeStart) g.setValueAtTime(c.gain, time(fadeStart));
  g.linearRampToValueAtTime(0, time(c.duration));
}

export class StudioPlayer {
  private ctx: AudioContext | undefined;
  private master: Strip | undefined;
  private strips = new Map<string, Strip>();
  private sources = new Set<AudioBufferSourceNode>();
  private segments: Segment[] = [];
  private project: Project | undefined;
  private timer = 0;
  private from = 0;
  private buf = new Float32Array(1024);
  /** Called when playback reaches the end of the project. */
  onEnded: () => void = () => {};

  get playing(): boolean {
    return this.segments.length > 0;
  }

  /** The playhead in seconds. */
  position(): number {
    if (!this.ctx || !this.playing) return this.from;
    const now = this.ctx.currentTime;
    let seg = this.segments[0];
    for (const s of this.segments) if (s.at <= now) seg = s;
    return Math.min(seg.to, seg.from + Math.max(0, now - seg.at));
  }

  private context(): AudioContext {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: "playback" });
      this.master = this.newStrip(this.ctx.destination);
    }
    return this.ctx;
  }

  private newStrip(out: AudioNode): Strip {
    const ctx = this.ctx!;
    const s = { gain: ctx.createGain(), pan: ctx.createStereoPanner(), meter: ctx.createAnalyser() };
    s.meter.fftSize = this.buf.length;
    s.gain.connect(s.pan).connect(out);
    s.pan.connect(s.meter);
    return s;
  }

  private strip(track: Track): Strip {
    let s = this.strips.get(track.id);
    if (!s) {
      this.context();
      s = this.newStrip(this.master!.gain);
      this.strips.set(track.id, s);
    }
    return s;
  }

  /** Applies every track's volume, pan, mute and solo, and the master fader, live. */
  mix(p: Project): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    for (const t of p.tracks) {
      const s = this.strip(t);
      s.gain.gain.setTargetAtTime(audible(p, t) ? dbToGain(t.volumeDb) : 0, now, SMOOTHING);
      s.pan.pan.setTargetAtTime(t.pan, now, SMOOTHING);
    }
    this.master!.gain.gain.setTargetAtTime(dbToGain(p.masterDb), now, SMOOTHING);
    for (const [id, s] of this.strips) {
      if (p.tracks.some((t) => t.id === id)) continue;
      s.pan.disconnect();
      this.strips.delete(id);
    }
  }

  /** The peak level of a track (or "master") over the last few ms, 0–1 and up. */
  level(id: string): number {
    const s = id === "master" ? this.master : this.strips.get(id);
    if (!s || !this.playing) return 0;
    s.meter.getFloatTimeDomainData(this.buf);
    let peak = 0;
    for (const x of this.buf) peak = Math.max(peak, Math.abs(x));
    return peak;
  }

  /** Starts playing from `from`, replacing anything already playing. Plays to `end`, or cycles. */
  async play(p: Project, from: number, end: number): Promise<void> {
    this.stopSources();
    const ctx = this.context();
    await ctx.resume();
    this.project = p;
    this.mix(p);
    const c = p.cycle;
    const cycling = c.on && c.end > c.start && from < c.end;
    this.queue({ at: ctx.currentTime + START_DELAY, from, to: cycling ? c.end : Math.max(from, end) });
  }

  /** Schedules one segment's clips, then the next pass or the end. */
  private queue(seg: Segment): void {
    const p = this.project!;
    this.segments = [...this.segments.filter((s) => s.at + s.to - s.from > this.ctx!.currentTime), seg];
    for (const t of p.tracks) for (const c of t.clips) this.scheduleClip(t, c, seg);
    const c = p.cycle;
    const loops = c.on && seg.to === c.end && c.end > c.start;
    const endsAt = seg.at + seg.to - seg.from;
    const wait = (endsAt - this.ctx!.currentTime - (loops ? LOOKAHEAD : 0)) * 1000;
    this.timer = window.setTimeout(
      () => {
        if (loops) this.queue({ at: endsAt, from: c.start, to: c.end });
        else this.ended(seg.to);
      },
      Math.max(0, wait),
    );
  }

  private scheduleClip(t: Track, c: Clip, seg: Segment): void {
    const audio = sourceAudio(c.sourceId);
    const start = Math.max(seg.from, c.start);
    const stop = Math.min(seg.to, c.start + c.duration);
    if (!audio || stop <= start) return;
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = audio.buffer;
    const clipGain = ctx.createGain();
    fadeGain(clipGain.gain, c, start - c.start, seg.at + start - seg.from);
    src.connect(clipGain).connect(this.strip(t).gain);
    src.start(seg.at + start - seg.from, c.offset + start - c.start, stop - start);
    src.addEventListener("ended", () => this.sources.delete(src));
    this.sources.add(src);
  }

  private ended(at: number): void {
    this.stopSources();
    this.from = at;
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
    for (const s of this.sources) {
      try {
        s.stop();
      } catch {
        // Already stopped.
      }
      s.disconnect();
    }
    this.sources.clear();
    this.segments = [];
    clearTimeout(this.timer);
    this.timer = 0;
  }
}
