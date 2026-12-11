/**
 * A Studio project: tracks of clips that point into source audio files.
 * Edits change only this data, never the audio, so every edit can be undone.
 * Times are in seconds.
 */

/** An audio file added to the project. Its bytes are stored separately (see store.ts). */
export interface Source {
  id: string;
  name: string;
  duration: number;
  sampleRate: number;
  channels: number;
}

/** A stretch of a source placed on a track. */
export interface Clip {
  id: string;
  sourceId: string;
  /** Where the clip starts on the timeline. */
  start: number;
  /** Where in the source the clip starts playing. */
  offset: number;
  duration: number;
  /** Clip volume, as a linear gain. */
  gain: number;
}

export interface Track {
  id: string;
  name: string;
  /** Only audio for now; MIDI tracks would add a kind here. */
  kind: "audio";
  /** Fader level in dB. */
  volumeDb: number;
  /** −1 (left) to 1 (right). */
  pan: number;
  mute: boolean;
  solo: boolean;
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
  sources: Source[];
  tracks: Track[];
  savedAt: number;
}

export const newId = () => crypto.randomUUID();

export function newProject(): Project {
  const cycle = { on: false, start: 0, end: 8 };
  return { id: newId(), name: "Untitled project", tempo: 120, beatsPerBar: 4, masterDb: 0, cycle, ...EMPTY };
}

const EMPTY = { sources: [], tracks: [], savedAt: 0 };

/** Fills in fields that projects saved by older versions don't have. */
export function upgrade(p: Project): Project {
  return { ...newProject(), ...p };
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

/** A new track holding all of `source`, starting at `start`. */
export function trackFor(source: Source, start = 0): Track {
  const name = source.name.replace(/\.[^.]+$/, "");
  const clip: Clip = { id: newId(), sourceId: source.id, start, offset: 0, duration: source.duration, gain: 1 };
  return { id: newId(), name, kind: "audio", volumeDb: 0, pan: 0, mute: false, solo: false, clips: [clip] };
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
