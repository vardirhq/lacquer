/**
 * A Studio project: tracks of clips that point into source audio files, or
 * hold notes for an instrument.
 * Edits change only this data, never the audio, so every edit can be undone.
 * Times are in seconds.
 */

import {
  newDelay,
  newFx,
  newInserts,
  newReverb,
  upgradeFx,
  upgradeInserts,
  type Delay,
  type Inserts,
  type Reverb,
  type TrackFx,
} from "./fx-model";

/** An audio file added to the project. Its bytes are stored separately (see store.ts). */
export interface Source {
  id: string;
  name: string;
  duration: number;
  sampleRate: number;
  channels: number;
}

/** One MIDI note. Times are in seconds from the start of the clip's notes, before any trim. */
export interface Note {
  /** MIDI note number: 60 is middle C. */
  pitch: number;
  start: number;
  length: number;
  /** 1–127. */
  velocity: number;
}

/** A stretch of a source placed on a track, or, on an instrument track, a run of notes. */
export interface Clip {
  id: string;
  /** The audio it plays; empty for a clip of notes. */
  sourceId: string;
  /** The notes, on an instrument track. Played from `offset`, like audio. */
  notes?: Note[];
  /** Where the clip starts on the timeline. */
  start: number;
  /** Where in the source the clip starts playing. */
  offset: number;
  duration: number;
  /** Clip volume, as a linear gain. */
  gain: number;
  /** Fade lengths at each end, in seconds. Together never longer than the clip. */
  fadeIn: number;
  fadeOut: number;
  /** Seconds of the source played per second of the timeline: 2 plays twice as fast. 1 if not set. */
  speed?: number;
  /** How far the audio is shifted in pitch, in semitones. 0 if not set. */
  semitones?: number;
  /** The tempo the audio was played at. While set, the clip follows the project's tempo. */
  tempo?: number;
}

/** One point of an automation line: a value at a time on the timeline, in seconds. */
export interface AutoPoint {
  time: number;
  value: number;
}

/** What an automation lane changes: the track's level (in dB, on top of its fader) or its pan (−1 to 1). */
export type AutoParam = "volume" | "pan";

export interface Track {
  id: string;
  name: string;
  /** Audio clips, or notes played by `instrument`. */
  kind: "audio" | "instrument";
  /** Which instrument plays the notes (see instruments.ts). */
  instrument?: string;
  /** Fader level in dB. */
  volumeDb: number;
  /** −1 (left) to 1 (right). */
  pan: number;
  mute: boolean;
  solo: boolean;
  /** EQ, saturation, compressor, and the reverb and delay sends. */
  fx: TrackFx;
  /** Automation lines, each sorted by time. A lane with no points leaves its control as set. */
  automation?: Partial<Record<AutoParam, AutoPoint[]>>;
  /** The automation lane shown under the track, if any. */
  showAuto?: AutoParam;
  clips: Clip[];
}

/** The range played over and over while cycle is on, in seconds. */
export interface Cycle {
  on: boolean;
  start: number;
  end: number;
}

export interface Project {
  id: string;
  name: string;
  /** Beats per minute and beats per bar, for the grid. */
  tempo: number;
  beatsPerBar: number;
  /** The master fader, in dB. */
  masterDb: number;
  cycle: Cycle;
  /** Whether moving, trimming and the cycle snap to the beat grid. */
  snap: boolean;
  /** The shared reverb and delay every track can send to. */
  reverb: Reverb;
  delay: Delay;
  /** The master's EQ, saturation and compressor, before its fader. */
  master: Inserts;
  sources: Source[];
  tracks: Track[];
  savedAt: number;
  favorite?: boolean;
}

export const newId = () => crypto.randomUUID();

export function newProject(): Project {
  const cycle = { on: false, start: 0, end: 8 };
  return {
    id: newId(),
    name: "Untitled project",
    tempo: 120,
    beatsPerBar: 4,
    masterDb: 0,
    cycle,
    snap: true,
    reverb: newReverb(),
    delay: newDelay(),
    master: newInserts(),
    sources: [],
    tracks: [],
    savedAt: 0,
  };
}

/** Fills in fields that projects saved by older versions don't have. */
export function upgrade(p: Project): Project {
  const tracks = p.tracks.map((t) => ({
    ...t,
    fx: upgradeFx(t.fx),
    clips: t.clips.map((c) => ({ ...c, fadeIn: c.fadeIn ?? 0, fadeOut: c.fadeOut ?? 0 })),
  }));
  const delay = { ...newDelay(), ...p.delay };
  return { ...newProject(), ...p, delay, master: upgradeInserts(p.master), tracks };
}

export const secondsPerBeat = (p: Project) => 60 / p.tempo;
export const secondsPerBar = (p: Project) => (60 / p.tempo) * p.beatsPerBar;

/** A time as bar, beat and sixteenth, counted from 1 as on a DAW's display: "3 2 1". */
export function barsBeats(p: Project, seconds: number): string {
  const beats = seconds / secondsPerBeat(p) + 1e-9;
  const bar = Math.floor(beats / p.beatsPerBar) + 1;
  const beat = Math.floor(beats % p.beatsPerBar) + 1;
  const sixteenth = Math.floor((beats % 1) * 4) + 1;
  return `${bar} ${beat} ${sixteenth}`;
}

const PLAIN = { gain: 1, fadeIn: 0, fadeOut: 0 };
/** The shortest clip of notes made from a file, in seconds. */
const MIN_NOTES_CLIP = 1;

export const clipSpeed = (c: Clip) => c.speed ?? 1;
/** Where in its source a clip is `t` seconds into it on the timeline, in seconds. */
export const sourceTime = (c: Clip, t: number) => c.offset + t * clipSpeed(c);
/** Whether a clip plays its audio at another speed or pitch than recorded. */
export const isStretched = (c: Clip) => !c.notes && (clipSpeed(c) !== 1 || (c.semitones ?? 0) !== 0);

/** A clip as it plays on its track: its fades widened where it crosses another clip (see crossfade.ts). */
export interface Faded extends Clip {
  /** Whether each fade is a crossfade, shaped for equal power, rather than a straight line. */
  crossIn?: boolean;
  crossOut?: boolean;
}

/** A fade's level `x` of the way through it: straight, or a quarter sine for a crossfade (equal power). */
const fadeShape = (x: number, cross?: boolean) => (cross ? Math.sin((x * Math.PI) / 2) : x);

/** A clip's gain `t` seconds into it, with its fades: what the player plays and the waveform shows. */
export function clipGainAt(c: Faded, t: number): number {
  const rise = c.fadeIn > 0 ? Math.min(1, Math.max(0, t / c.fadeIn)) : 1;
  const fall = c.fadeOut > 0 ? Math.min(1, Math.max(0, (c.duration - t) / c.fadeOut)) : 1;
  return c.gain * Math.min(fadeShape(rise, c.crossIn), fadeShape(fall, c.crossOut));
}

/** A new track with no clips yet, for recording into. */
export function emptyTrack(name: string): Track {
  return { id: newId(), name, kind: "audio", volumeDb: 0, pan: 0, mute: false, solo: false, fx: newFx(), clips: [] };
}

/** A new instrument track holding one clip of `notes`, as long as they last. */
export function instrumentTrack(name: string, instrument: string, notes: Note[]): Track {
  const duration = notes.reduce((end, n) => Math.max(end, n.start + n.length), MIN_NOTES_CLIP);
  const clip: Clip = { id: newId(), sourceId: "", notes, start: 0, offset: 0, duration, ...PLAIN };
  return { ...emptyTrack(name), kind: "instrument", instrument, clips: [clip] };
}

/** A new track holding all of `source`, starting at `start`. */
export function trackFor(source: Source, start = 0): Track {
  const name = source.name.replace(/\.[^.]+$/, "");
  const clip: Clip = { id: newId(), sourceId: source.id, start, offset: 0, duration: source.duration, ...PLAIN };
  const mix = { volumeDb: 0, pan: 0, mute: false, solo: false, fx: newFx() };
  return { id: newId(), name, kind: "audio", ...mix, clips: [clip] };
}

/** Where the last clip ends, in seconds. */
export function projectEnd(p: Project): number {
  return Math.max(0, ...p.tracks.flatMap((t) => t.clips.map((c) => c.start + c.duration)));
}

/** Whether a track is heard: not muted, and soloed if any track is. */
export function audible(p: Project, t: Track): boolean {
  const anySolo = p.tracks.some((x) => x.solo);
  return !t.mute && (!anySolo || t.solo);
}

export const dbToGain = (db: number) => (db <= -60 ? 0 : 10 ** (db / 20));
