/**
 * Turn into notes: finds the notes an audio clip plays, with Basic Pitch
 * (engine/notes.ts), and adds them as a new instrument track under the
 * clip's track, lined up with it. The clip's speed and pitch are applied, so
 * the notes match what is heard. Works best on one instrument or voice:
 * a stem, not a whole mix.
 */

import { findNotes } from "../../engine/notes";
import type { FoundNote } from "../../notes/basic-pitch";
import { findClip } from "../../studio/edit";
import { checkpoint } from "../../studio/history";
import { DEFAULT_INSTRUMENT, instrumentName, loadInstrument } from "../../studio/instruments";
import { clipSpeed, instrumentTrack, type Clip, type Note, type Track } from "../../studio/model";
import { sourceAudio } from "../../studio/sources";
import { changed, studio } from "../../studio/state";
import { status } from "./status";
import { el } from "./strip";

/** Tracks whose name says bass get the synth bass; the rest the piano. */
const BASS = /bass/i;
const BASS_INSTRUMENT = "bass";
const NAMES = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"];

const noteName = (pitch: number) => `${NAMES[pitch % 12]}${Math.floor(pitch / 12) - 1}`;

let busy = false;

/** The clip's stretch of its source, `seconds` long from `from`, mixed to mono. */
function monoOf(buffer: AudioBuffer, from: number, seconds: number): Float32Array {
  const start = Math.max(0, Math.round(from * buffer.sampleRate));
  const end = Math.min(buffer.length, start + Math.round(seconds * buffer.sampleRate));
  const out = new Float32Array(Math.max(0, end - start));
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const ch = buffer.getChannelData(c).subarray(start, end);
    for (let i = 0; i < out.length; i++) out[i] += ch[i] / buffer.numberOfChannels;
  }
  return out;
}

/** The found notes as the clip plays them: at its speed, shifted by its pitch (to the nearest semitone). */
function asPlayed(found: FoundNote[], c: Clip): Note[] {
  const speed = clipSpeed(c);
  const shift = Math.round(c.semitones ?? 0);
  const notes: Note[] = found.map((n) => ({
    pitch: Math.min(127, Math.max(0, n.pitch + shift)),
    start: n.start / speed,
    length: n.length / speed,
    velocity: n.velocity,
  }));
  notes.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
  return notes;
}

/** Adds the notes as a track under `under`, starting where the clip does. */
function addTrack(under: Track, c: Clip, notes: Note[]): Track {
  const instrument = BASS.test(under.name) ? BASS_INSTRUMENT : DEFAULT_INSTRUMENT;
  const t = instrumentTrack(`${under.name} notes`, instrument, notes);
  t.clips[0].start = c.start;
  t.clips[0].duration = Math.max(t.clips[0].duration, c.duration);
  checkpoint();
  const tracks = studio.project.tracks;
  const at = tracks.indexOf(under);
  tracks.splice(at < 0 ? tracks.length : at + 1, 0, t);
  studio.selected = t.id;
  studio.selectedClip = t.clips[0].id;
  changed();
  void loadInstrument(instrument);
  return t;
}

function report(from: Track, to: Track | undefined, notes: Note[]): string {
  if (!to) {
    return `Found no notes in “${from.name}”. This works on one instrument or voice playing notes, such as a bass or vocal stem, not on drums.`;
  }
  const pitches = notes.map((n) => n.pitch);
  const range = `${noteName(Math.min(...pitches))} to ${noteName(Math.max(...pitches))}`;
  return (
    `Found ${notes.length.toLocaleString()} notes in “${from.name}”, from ${range}, and put them on a new track, ` +
    `“${to.name}”, played by the ${instrumentName(to.instrument).toLowerCase()}. Check them in the piano roll: ` +
    "they are a starting point."
  );
}

/** Finds the notes of the selected audio clip and adds them as a new instrument track. */
export async function turnIntoNotes(): Promise<void> {
  const found = findClip(studio.project, studio.selectedClip);
  if (!found || found.clip.notes || busy) return;
  const { track, clip } = found;
  const audio = sourceAudio(clip.sourceId);
  if (!audio) return status("This clip's audio isn't loaded yet. Try again in a moment.");
  busy = true;
  const what = `Finding the notes in “${track.name}”`;
  status(`${what}…`);
  try {
    const samples = monoOf(audio.buffer, clip.offset, clip.duration * clipSpeed(clip));
    const notes = asPlayed(
      await findNotes(samples, audio.buffer.sampleRate, (done, total) =>
        status(`${what}: ${Math.round((100 * done) / total)}%…`),
      ),
      clip,
    );
    status(report(track, notes.length ? addTrack(track, clip, notes) : undefined, notes));
  } catch (err) {
    status(`Couldn't find the notes in “${track.name}”: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    busy = false;
  }
}

/** The inspector's part for an audio clip: the button, and what it does. */
export function toNotesParts(): HTMLElement[] {
  const b = el("button", "btn btn-ghost btn-sm", "Turn into notes");
  b.type = "button";
  b.dataset.clipAction = "to-notes";
  const said = el(
    "p",
    "strip-small insp-note",
    "Finds the notes it plays and adds them as a new instrument track below. Best on one instrument or voice, such as a stem.",
  );
  return [el("div", "label", "Notes"), b, said];
}
