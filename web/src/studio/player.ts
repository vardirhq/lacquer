/**
 * Plays a project through the Web Audio graph: each track has its effects
 * (fx.ts), level automation, a fader, a pan, a level meter and a reverb send
 * (strip-graph.ts), into the master fader; the shared reverb returns through a strip of its own. Instrument tracks' notes
 * are scheduled a little ahead of the playhead, as the metronome is. Playback is a run of segments
 * (one stretch of the timeline each), so cycle mode can queue the next pass
 * to the sample before the current one ends. Each segment schedules the
 * tracks' automation lines too (automation.ts).
 */

import { audible, dbToGain, isStretched, type Faded, type Project, type Track } from "./model";
import { playClip } from "./clip-play";
import { automated, scheduleLine } from "./automation";
import { crossfaded } from "./crossfade";
import { ReverbBus } from "./fx";
import { holdLines, makeStrip, METER_SAMPLES, type Strip } from "./strip-graph";
import { playNote } from "./instruments";
import { scheduleClicks, type ClickRule, type Segment } from "./metronome";
import { scheduleNotes } from "./note-play";
import { sourceAudio } from "./sources";
import { stretchedAudio } from "./stretched";

/** Queue the next cycle pass this long before the current one ends, in seconds. */
const LOOKAHEAD = 0.3;
/** How often to schedule metronome clicks and notes, and how far ahead, in ms and seconds. */
const CLICK_EVERY_MS = 50;
const CLICK_AHEAD = 0.25;
/** Delay before the first sound, so every clip starts together, in seconds. */
const START_DELAY = 0.05;
const SMOOTHING = 0.01;
/** How long a note heard while editing is held, in seconds. */
const AUDITION_S = 0.35;

export class StudioPlayer {
  private ctx: AudioContext | undefined;
  private master: Strip | undefined;
  private reverb: ReverbBus | undefined;
  private reverbStrip: Strip | undefined;
  private strips = new Map<string, Strip>();
  private sources = new Set<AudioScheduledSourceNode>();
  private segments: Segment[] = [];
  private project: Project | undefined;
  private timer = 0;
  private from = 0;
  private buf = new Float32Array(METER_SAMPLES);
  private clickTimer = 0;
  private lastClick = 0;
  private lastNotes = 0;
  private cycling = true;
  /** Which beats the metronome clicks on. */
  clicks: ClickRule = { on: false, until: -Infinity };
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
      this.ctx = new AudioContext({ latencyHint: "interactive" });
      this.master = this.newStrip(this.ctx.destination);
      this.reverb = new ReverbBus(this.ctx);
      this.reverbStrip = this.newStrip(this.master.gain);
      this.reverb.output.connect(this.reverbStrip.input);
    }
    return this.ctx;
  }

  private newStrip(out: AudioNode, track = false): Strip {
    return makeStrip(this.ctx!, out, track ? this.reverb!.input : undefined);
  }

  private strip(track: Track): Strip {
    let s = this.strips.get(track.id);
    if (!s) {
      this.context();
      s = this.newStrip(this.master!.gain, true);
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
      if (!automated(t, "pan")) s.pan.pan.setTargetAtTime(t.pan, now, SMOOTHING);
      s.chain!.apply(t.fx, now);
      s.send!.gain.setTargetAtTime(dbToGain(t.fx.send), now, SMOOTHING);
    }
    this.master!.gain.gain.setTargetAtTime(dbToGain(p.masterDb), now, SMOOTHING);
    this.reverb!.apply(p.reverb);
    this.reverbStrip!.gain.gain.setTargetAtTime(dbToGain(p.reverb.returnDb), now, SMOOTHING);
    for (const [id, s] of this.strips) {
      if (p.tracks.some((t) => t.id === id)) continue;
      s.pan.disconnect();
      s.send!.disconnect();
      this.strips.delete(id);
    }
  }

  /** How much a track's compressor is turning it down right now, in dB (0 or less). */
  reduction(id: string): number {
    return this.playing ? (this.strips.get(id)?.chain?.comp.reduction ?? 0) : 0;
  }

  /** The peak level of a track, "reverb" or "master" over the last few ms, 0–1 and up. */
  level(id: string): number {
    const s = id === "master" ? this.master : id === "reverb" ? this.reverbStrip : this.strips.get(id);
    if (!s || !this.playing) return 0;
    s.meter.getFloatTimeDomainData(this.buf);
    let peak = 0;
    for (const x of this.buf) peak = Math.max(peak, Math.abs(x));
    return peak;
  }

  /** Where a track's sound goes in, for notes played now: through its effects and fader, with the mix applied. */
  liveInput(p: Project, t: Track): AudioNode {
    void this.context().resume();
    this.mix(p);
    return this.strip(t).input;
  }

  /** Plays one note on a track now: for hearing a note as it is placed. */
  audition(p: Project, t: Track, pitch: number, velocity: number): void {
    const dest = this.liveInput(p, t);
    const n = { pitch, velocity, when: dest.context.currentTime + 0.01, length: AUDITION_S, gain: 1 };
    playNote(t.instrument, dest, n);
  }

  /** The audio context, made on first use; recording captures on the same clock. */
  audioContext(): AudioContext {
    return this.context();
  }

  /** How long after it is scheduled a sound reaches the speakers, as the browser reports it, in seconds. */
  outputDelay(): number {
    const ctx = this.ctx;
    return ctx ? (ctx.outputLatency || 0) + (ctx.baseLatency || 0) : 0;
  }

  /** The first segment of the current play: where it started on the timeline and on the context clock. */
  started(): Segment | undefined {
    return this.firstSegment;
  }

  private firstSegment: Segment | undefined;

  /**
   * Starts playing from `from` (which may be before 0, for a count-in),
   * replacing anything already playing. Plays to `end`, or cycles unless `cycle` is false.
   */
  async play(p: Project, from: number, end: number, cycle = true): Promise<void> {
    this.stopSources();
    const ctx = this.context();
    await ctx.resume();
    this.project = p;
    this.cycling = cycle;
    this.mix(p);
    const c = p.cycle;
    const cycling = cycle && c.on && c.end > c.start && from < c.end;
    const seg = { at: ctx.currentTime + START_DELAY, from, to: cycling ? c.end : Math.max(from, end) };
    this.firstSegment = seg;
    this.queue(seg);
    this.lastClick = 0;
    this.lastNotes = ctx.currentTime;
    this.scheduleAhead();
    this.clickTimer = window.setInterval(() => this.scheduleAhead(), CLICK_EVERY_MS);
  }

  private scheduleAhead(): void {
    this.scheduleClicks();
    this.scheduleNotes();
  }

  private keep(nodes: AudioScheduledSourceNode[]): void {
    for (const n of nodes) {
      n.addEventListener("ended", () => this.sources.delete(n));
      this.sources.add(n);
    }
  }

  private scheduleNotes(): void {
    const horizon = this.ctx!.currentTime + CLICK_AHEAD;
    const span = { after: this.lastNotes, horizon };
    this.keep(scheduleNotes(this.project!.tracks, this.segments, span, (t) => this.strip(t).input));
    this.lastNotes = horizon;
  }

  private scheduleClicks(): void {
    const ctx = this.ctx!;
    if (!this.clicks.on && this.clicks.until === -Infinity) return;
    const span = { after: this.lastClick, horizon: ctx.currentTime + CLICK_AHEAD };
    const made = scheduleClicks(ctx.destination, this.project!, this.segments, this.clicks, span);
    this.keep(made.nodes);
    this.lastClick = made.last;
  }

  /** Schedules one segment's clips, then the next pass or the end. */
  private queue(seg: Segment): void {
    const p = this.project!;
    this.segments = [...this.segments.filter((s) => s.at + s.to - s.from > this.ctx!.currentTime), seg];
    for (const t of p.tracks) {
      for (const c of crossfaded(t)) this.scheduleClip(t, c, seg);
      const s = this.strip(t);
      scheduleLine(s.auto!.gain, t, "volume", seg);
      scheduleLine(s.pan.pan, t, "pan", seg);
    }
    const c = p.cycle;
    const loops = this.cycling && c.on && seg.to === c.end && c.end > c.start;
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

  private scheduleClip(t: Track, c: Faded, seg: Segment): void {
    const audio = sourceAudio(c.sourceId);
    const copy = isStretched(c) ? stretchedAudio(c) : undefined;
    const src = audio && playClip(c, copy ?? audio.buffer, this.strip(t).input, seg, copy !== undefined);
    if (!src) return;
    src.addEventListener("ended", () => this.sources.delete(src));
    this.sources.add(src);
  }

  private ended(at: number): void {
    this.from = at;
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

  /** Stops the automation's ramps, leaving each line's value where the playhead is. */
  private holdAutomation(): void {
    for (const t of this.project?.tracks ?? []) {
      const s = this.strips.get(t.id);
      if (s) holdLines(s, t, this.from);
    }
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
    this.holdAutomation();
    clearInterval(this.clickTimer);
    clearTimeout(this.timer);
    this.timer = 0;
  }
}
