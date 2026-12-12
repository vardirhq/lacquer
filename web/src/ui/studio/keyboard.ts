/**
 * Playing notes: on-screen keys, the computer keyboard (as in Logic's
 * Musical Typing: A to ' are the white and black keys of an octave and a
 * half, Z and X change octave, C and V velocity) while the keyboard panel is
 * open, and MIDI keyboards at any time. Notes go to the armed instrument
 * track, or else the selected one.
 */

import { $ } from "../../lib/dom";
import { DRUM_KIT, instrumentName, soundName } from "../../studio/instruments";
import { allNotesOff, heldPitches, noteOff, noteOn, onLiveNote, setPedal } from "../../studio/live";
import { connectMidi, midiAllowed, midiSupported } from "../../studio/midi-input";
import type { Track } from "../../studio/model";
import { changed, selectedTrack, studio } from "../../studio/state";
import { noteName } from "./piano-roll";
import { status } from "./status";

/** Computer keys by `KeyboardEvent.code`, in semitones above the panel's lowest C. */
const TYPING: Record<string, number> = {
  KeyA: 0,
  KeyW: 1,
  KeyS: 2,
  KeyE: 3,
  KeyD: 4,
  KeyF: 5,
  KeyT: 6,
  KeyG: 7,
  KeyY: 8,
  KeyH: 9,
  KeyU: 10,
  KeyJ: 11,
  KeyK: 12,
  KeyO: 13,
  KeyL: 14,
  KeyP: 15,
  Semicolon: 16,
  Quote: 17,
};
const LETTERS = ["A", "W", "S", "E", "D", "F", "T", "G", "Y", "H", "U", "J", "K", "O", "L", "P", ";", "'"];
const WHITE_STEPS = [0, 2, 4, 5, 7, 9, 11];
const HAS_BLACK = new Set([0, 2, 5, 7, 9]);
const MIN_OCTAVE = 0;
const MAX_OCTAVE = 8;
const VELOCITY_STEP = 20;
/** Narrowest a white key is drawn, in px. */
const WHITE_PX = 40;

const DEFAULT_OCTAVE = 3;
/** On a drum kit the keys start at C1, the kick in General MIDI: A plays it, S the snare. */
const DRUM_OCTAVE = 2;

/** `instrument` is the one the octave was last chosen for: a new one picks its own. */
const kb: { octave: number; velocity: number; instrument?: string | null } = {
  octave: DEFAULT_OCTAVE,
  velocity: 100,
  instrument: null,
};
/** Which computer keys and pointers hold which notes, to let the right one go. */
const typed = new Map<string, number>();
const pointers = new Map<number, number>();

/** The track live notes play: the armed instrument track, or else the selected one if it is an instrument track. */
export function liveTrack(): Track | undefined {
  const { tracks } = studio.project;
  const armed = tracks.find((t) => t.id === studio.armed && t.kind === "instrument");
  const selected = selectedTrack();
  return armed ?? (selected?.kind === "instrument" ? selected : undefined);
}

export const keyboardOpen = () => !$("kb").hidden;
const lowest = () => (kb.octave + 1) * 12;

function play(pitch: number, velocity: number, age = 0): void {
  const track = liveTrack();
  if (!track) return status("Select an instrument track to play it, or add one with New track.");
  if (!noteOn({ player: studio.player, project: studio.project, track }, pitch, velocity, age))
    status(`Loading the ${instrumentName(track.instrument).toLowerCase()}…`);
}

function showHeld(): void {
  const held = heldPitches();
  for (const k of document.querySelectorAll<HTMLElement>("#kb-keys [data-pitch]"))
    k.classList.toggle("on", held.has(Number(k.dataset.pitch)));
}

function key(cls: string, pitch: number, instrument: string | undefined): HTMLElement {
  const k = document.createElement("div");
  k.className = cls;
  k.dataset.pitch = String(pitch);
  const sound = soundName(instrument, pitch);
  if (sound) k.title = sound;
  const typing = pitch - lowest();
  const label = [pitch % 12 === 0 ? noteName(pitch) : "", LETTERS[typing] ?? ""].filter(Boolean);
  if (label.length) k.dataset.label = label.join(" ");
  return k;
}

/** Draws as many white keys as fit, from the panel's octave up. */
export function showKeyboard(): void {
  if (!keyboardOpen()) return;
  const t = liveTrack();
  if (t && t.instrument !== kb.instrument) {
    kb.instrument = t.instrument;
    kb.octave = t.instrument === DRUM_KIT ? DRUM_OCTAVE : DEFAULT_OCTAVE;
  }
  const box = $("kb-keys");
  const whites = Math.max(7, Math.min(36, Math.floor(box.clientWidth / WHITE_PX)));
  const keys: HTMLElement[] = [];
  for (let i = 0; i < whites; i++) {
    const step = WHITE_STEPS[i % 7];
    const pitch = lowest() + Math.floor(i / 7) * 12 + step;
    const white = key("kb-white", pitch, t?.instrument);
    if (HAS_BLACK.has(step) && i < whites - 1) white.append(key("kb-black", pitch + 1, t?.instrument));
    keys.push(white);
  }
  box.replaceChildren(...keys);
  const sound = t && instrumentName(t.instrument);
  $("kb-target").textContent = !t ? "No instrument track selected" : t.name === sound ? t.name : `${t.name} · ${sound}`;
  $("kb-octave").textContent = noteName(lowest());
  $<HTMLInputElement>("kb-velocity").value = String(kb.velocity);
  $("kb-velocity-value").textContent = String(kb.velocity);
  showHeld();
}

function setOctave(octave: number): void {
  allNotesOff();
  kb.octave = Math.max(MIN_OCTAVE, Math.min(MAX_OCTAVE, octave));
  showKeyboard();
}

function setVelocity(v: number): void {
  kb.velocity = Math.max(1, Math.min(127, v));
  showKeyboard();
}

/** A key typed while the panel is open: plays it, or changes octave or velocity. Returns whether it was used. */
export function typingKey(e: KeyboardEvent): boolean {
  if (!keyboardOpen() || e.metaKey || e.ctrlKey || e.altKey) return false;
  const step = TYPING[e.code];
  const actions: Record<string, () => void> = {
    KeyZ: () => setOctave(kb.octave - 1),
    KeyX: () => setOctave(kb.octave + 1),
    KeyC: () => setVelocity(kb.velocity - VELOCITY_STEP),
    KeyV: () => setVelocity(kb.velocity + VELOCITY_STEP),
  };
  if (step === undefined && !actions[e.code]) return false;
  if (e.repeat || typed.has(e.code)) return true;
  if (step === undefined) {
    actions[e.code]();
    return true;
  }
  typed.set(e.code, lowest() + step);
  play(lowest() + step, kb.velocity);
  return true;
}

export function toggleKeyboard(): void {
  $("kb").hidden = !$("kb").hidden;
  document.body.classList.toggle("kb-open", keyboardOpen());
  for (const b of document.querySelectorAll("[data-kb-toggle][aria-pressed]"))
    b.setAttribute("aria-pressed", String(keyboardOpen()));
  if (!keyboardOpen()) allNotesOff();
  changed(false);
}

const pitchAt = (x: number, y: number) =>
  document.elementFromPoint(x, y)?.closest<HTMLElement>("#kb-keys [data-pitch]")?.dataset.pitch;

function letGo(e: PointerEvent): void {
  const was = pointers.get(e.pointerId);
  pointers.delete(e.pointerId);
  if (was !== undefined) noteOff(was);
}

function showInputs(names: string[]): void {
  $("kb-midi").textContent = names.length ? `MIDI: ${names.join(", ")}` : "No MIDI keyboard found";
}

/** Pointers on the on-screen keys: press, slide to another key, let go. */
function initKeys(): void {
  const box = $("kb-keys");
  box.addEventListener("pointerdown", (e) => {
    const pitch = pitchAt(e.clientX, e.clientY);
    if (pitch === undefined) return;
    box.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, Number(pitch));
    play(Number(pitch), kb.velocity);
  });
  box.addEventListener("pointermove", (e) => {
    const was = pointers.get(e.pointerId);
    const pitch = pitchAt(e.clientX, e.clientY);
    if (was === undefined || pitch === undefined || Number(pitch) === was) return;
    noteOff(was);
    pointers.set(e.pointerId, Number(pitch));
    play(Number(pitch), kb.velocity);
  });
  box.addEventListener("pointerup", letGo);
  box.addEventListener("pointercancel", letGo);
}

async function useMidi(ask: boolean): Promise<void> {
  if (!midiSupported()) return;
  if (!ask && !(await midiAllowed())) return;
  const handlers = { noteOn: play, noteOff, pedal: setPedal };
  try {
    const names = await connectMidi(handlers, showInputs);
    if (ask)
      status(
        names.length
          ? `Playing from ${names.join(", ")}.`
          : "No MIDI keyboard found. Plug one in: it's picked up at once.",
      );
  } catch {
    if (ask) status("MIDI wasn't allowed. Allow it in the browser's address bar, then try again.");
  }
}

export function initKeyboard(): void {
  initKeys();
  for (const b of document.querySelectorAll("[data-kb-toggle]")) b.addEventListener("click", toggleKeyboard);
  $("kb-down").addEventListener("click", () => setOctave(kb.octave - 1));
  $("kb-up").addEventListener("click", () => setOctave(kb.octave + 1));
  $("kb-velocity").addEventListener("input", (e) => setVelocity(Number((e.target as HTMLInputElement).value)));
  const midi = $<HTMLButtonElement>("kb-midi");
  if (!midiSupported()) {
    midi.textContent = "MIDI keyboards need Chrome, Edge or Firefox";
    midi.disabled = true;
  }
  midi.addEventListener("click", () => void useMidi(true));
  document.addEventListener("keyup", (e) => {
    const pitch = typed.get(e.code);
    typed.delete(e.code);
    if (pitch !== undefined) noteOff(pitch);
  });
  window.addEventListener("blur", () => {
    typed.clear();
    allNotesOff();
  });
  onLiveNote(showHeld);
  void useMidi(false);
}
