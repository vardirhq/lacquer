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

export interface Project {
  id: string;
  name: string;
  /** Beats per minute and beats per bar, for the grid. */
  tempo: number;
  beatsPerBar: number;
  sources: Source[];
  tracks: Track[];
  savedAt: number;
}

export const newId = () => crypto.randomUUID();

export function newProject(): Project {
  return { id: newId(), name: "Untitled project", tempo: 120, beatsPerBar: 4, sources: [], tracks: [], savedAt: 0 };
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
