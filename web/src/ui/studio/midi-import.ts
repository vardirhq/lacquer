/**
 * Opening .mid files: each part with notes becomes an instrument track,
 * played by the instrument nearest the one the file asks for. Parts on the
 * General MIDI drum channel play the drum kit.
 */

import { checkpoint } from "../../studio/history";
import { DRUM_CHANNEL, DRUM_KIT, instrumentForProgram, loadInstrument } from "../../studio/instruments";
import { readMidi } from "../../studio/midi-file";
import { instrumentTrack } from "../../studio/model";
import { changed, studio } from "../../studio/state";
import { status } from "./status";
import { showTime } from "./transport";

export const isMidiFile = (f: File) => /\.midi?$/i.test(f.name) || f.type === "audio/midi";

/** Adds a .mid file's parts as instrument tracks. On an empty project, takes the file's tempo too. */
export async function addMidiFile(file: File): Promise<void> {
  let song;
  try {
    song = readMidi(await file.arrayBuffer());
  } catch {
    return status(`Couldn't read “${file.name}” as a MIDI file.`);
  }
  const parts = song.parts;
  if (parts.length === 0) return status(`“${file.name}” has no notes Studio can play yet.`);
  checkpoint();
  const p = studio.project;
  if (p.tracks.length === 0) {
    p.tempo = song.tempo;
    p.beatsPerBar = song.beatsPerBar;
  }
  const tracks = parts.map((part) =>
    part.channel === DRUM_CHANNEL
      ? instrumentTrack(/^MIDI \d+/.test(part.name) ? "Drums" : part.name, DRUM_KIT, part.notes)
      : instrumentTrack(part.name, instrumentForProgram(part.program), part.notes),
  );
  p.tracks.push(...tracks);
  studio.selected = tracks[0].id;
  changed();
  showTime();
  for (const t of tracks) void loadInstrument(t.instrument!);
  const notes = parts.reduce((sum, x) => sum + x.notes.length, 0);
  const count = tracks.length === 1 ? "1 instrument track" : `${tracks.length} instrument tracks`;
  status(`Added “${file.name}”: ${count}, ${notes.toLocaleString()} notes.`);
}
