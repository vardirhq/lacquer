/**
 * New track: an audio track, armed to record onto, or an instrument track
 * with an empty clip of notes, opened in the piano roll to draw into.
 */

import { $ } from "../../lib/dom";
import { checkpoint } from "../../studio/history";
import { DEFAULT_INSTRUMENT, INSTRUMENTS, instrumentName, loadInstrument } from "../../studio/instruments";
import { emptyTrack, type Track } from "../../studio/model";
import { emptyNotesClip } from "../../studio/notes";
import { changed, studio } from "../../studio/state";
import { openRoll } from "./piano-roll";
import { newTrack } from "./record";
import { status } from "./status";

const dialog = () => $<HTMLDialogElement>("new-track-dialog");

/** "Grand piano", then "Grand piano 2": the first name no track uses yet. */
function freeName(base: string): string {
  const names = new Set(studio.project.tracks.map((t) => t.name));
  let n = 1;
  while (names.has(n === 1 ? base : `${base} ${n}`)) n++;
  return n === 1 ? base : `${base} ${n}`;
}

/** Adds an instrument track with an empty four-bar clip at the playhead's bar, and opens it in the piano roll. */
export function newInstrumentTrack(instrument: string): void {
  if (studio.stopRecording) return;
  checkpoint();
  const p = studio.project;
  const clip = emptyNotesClip(p, studio.player.position());
  const t: Track = {
    ...emptyTrack(freeName(instrumentName(instrument))),
    kind: "instrument",
    instrument,
    clips: [clip],
  };
  p.tracks.push(t);
  studio.selected = t.id;
  changed();
  void loadInstrument(instrument).catch(() => {});
  openRoll(clip.id);
  const how = matchMedia("(pointer: coarse)").matches ? "Tap" : "Click";
  status(`Added “${t.name}”. ${how} in the piano roll to draw notes.`);
}

export function initNewTrack(): void {
  const pick = $<HTMLSelectElement>("new-track-instrument");
  for (const i of INSTRUMENTS) pick.append(new Option(i.name, i.id, false, i.id === DEFAULT_INSTRUMENT));
  for (const id of ["new-track", "m-new-track"]) $(id).addEventListener("click", () => dialog().showModal());
  $("new-audio-track").addEventListener("click", () => {
    dialog().close();
    void newTrack();
  });
  $("new-instrument-track").addEventListener("click", () => {
    dialog().close();
    newInstrumentTrack(pick.value);
  });
  $("new-track-cancel").addEventListener("click", () => dialog().close());
}
