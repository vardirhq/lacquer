/**
 * Recording notes onto an instrument track: press Record with the track armed
 * (or selected), play the MIDI keyboard, the computer keyboard or the
 * on-screen keys along with the other tracks, and press Stop. The notes land
 * in a new clip, rounded up to whole bars, at the time they were heard: the
 * output latency and any MIDI message delay are taken off. An empty clip of
 * notes under the take is replaced by it. One step to undo.
 */

import { findClip } from "../../studio/edit";
import { checkpoint } from "../../studio/history";
import { allNotesOff, onLiveNote } from "../../studio/live";
import { newId, secondsPerBar, type Note, type Track } from "../../studio/model";
import { changed, studio } from "../../studio/state";
import { beginTake, endTake, playForTake } from "./record";
import { status } from "./status";

/** Notes played this much before the record position (as the count-in ends) still count, starting at it. */
const EARLY_S = 0.05;
/** The shortest recorded note, in seconds. */
const MIN_LENGTH = 0.02;

interface Session {
  track: Track;
  pos: number;
  notes: Note[];
  /** Notes still held: pitch to the note, whose length is set when it ends. */
  held: Map<number, Note>;
}

let session: Session | undefined;

/** Where on the timeline the listener heard what they were playing along with, `age` seconds ago. */
function heardAt(age: number): number {
  const { player } = studio;
  return player.position() - player.outputDelay() - age;
}

function hearNote(pitch: number, velocity: number, on: boolean, age: number): void {
  const s = session;
  if (!s || !studio.player.playing) return;
  const t = heardAt(age);
  const open = s.held.get(pitch);
  if (open) {
    open.length = Math.max(MIN_LENGTH, t - s.pos - open.start);
    s.held.delete(pitch);
  }
  if (!on || t < s.pos - EARLY_S) return;
  const note = { pitch, start: Math.max(0, t - s.pos), length: MIN_LENGTH, velocity };
  s.notes.push(note);
  s.held.set(pitch, note);
}

/** Ends the take: notes still held end now, and the clip is rounded up to whole bars. */
async function stopNoteRecording(): Promise<void> {
  const s = session;
  if (!s) return;
  const end = heardAt(0);
  for (const n of s.held.values()) n.length = Math.max(MIN_LENGTH, end - s.pos - n.start);
  session = undefined;
  endTake();
  allNotesOff();
  if (s.notes.length === 0) {
    status(`Nothing was recorded on “${s.track.name}”: no notes were played.`);
    return;
  }
  checkpoint();
  const bar = secondsPerBar(studio.project);
  const last = Math.max(...s.notes.map((n) => n.start + n.length));
  const bars = Math.max(1, Math.ceil(last / bar - 1e-6));
  const clip = { id: newId(), sourceId: "", notes: s.notes, start: s.pos, offset: 0, duration: bars * bar };
  // An empty clip of notes under the take, as a new instrument track has, gives way to it.
  const until = clip.start + clip.duration;
  s.track.clips = s.track.clips.filter(
    (c) => c.notes?.length !== 0 || c.start >= until || c.start + c.duration <= clip.start,
  );
  s.track.clips.push({ ...clip, gain: 1, fadeIn: 0, fadeOut: 0 });
  // A piano roll open on the clip that gave way shows the take instead.
  if (!findClip(studio.project, studio.rollClip) && studio.rollClip) studio.rollClip = clip.id;
  changed();
  const count = s.notes.length === 1 ? "1 note" : `${s.notes.length} notes`;
  status(`Recorded ${count} on “${s.track.name}”, ${bars === 1 ? "1 bar" : `${bars} bars`} long.`);
}

/** Starts recording notes onto `track` from the playhead. */
export async function startNoteRecording(track: Track): Promise<void> {
  const pos = Math.max(0, studio.player.position());
  studio.armed = studio.selected = track.id;
  session = { track, pos, notes: [], held: new Map() };
  const countIn = await playForTake(pos);
  beginTake(track, pos, stopNoteRecording);
  changed(false);
  status(
    countIn
      ? `Recording notes on “${track.name}” after one bar. Play the keyboard…`
      : `Recording notes on “${track.name}”. Play the keyboard…`,
  );
}

export function initNoteRecord(): void {
  onLiveNote(hearNote);
}
