/**
 * Notes played live, from a MIDI keyboard, the computer keyboard or the
 * on-screen keys: each sounds on a track until it is let go (or the sustain
 * pedal is), then dies away as the instrument does. A drum hit rings out. Recording listens here.
 */

import { DEFAULT_INSTRUMENT, instrumentReady, loadInstrument, oneShot, playNote, releaseTime } from "./instruments";
import type { Project, Track } from "./model";
import type { StudioPlayer } from "./player";

/** The longest a note is held, in seconds; a sampled note stops sooner, when its recording ends. */
const HOLD_S = 30;

interface Voice {
  gate: GainNode;
  nodes: AudioScheduledSourceNode[];
  release: number;
  /** A drum hit: it rings out when let go. */
  rings: boolean;
}

/** `age` is how long ago it was played, in seconds: a MIDI keyboard's messages can arrive a little late. */
export type NoteListener = (pitch: number, velocity: number, on: boolean, age: number) => void;

const voices = new Map<number, Voice>();
const sustained = new Set<number>();
const listeners: NoteListener[] = [];
let pedal = false;

export function onLiveNote(fn: NoteListener): void {
  listeners.push(fn);
}

/** Lets a sounding note die away. Recording hears the note end here, so the sustain pedal lengthens it. */
function release(pitch: number, age = 0): void {
  const v = voices.get(pitch);
  if (!v) return;
  voices.delete(pitch);
  for (const fn of listeners) fn(pitch, 0, false, age);
  if (v.rings) return;
  const now = v.gate.context.currentTime;
  v.gate.gain.setTargetAtTime(0, now, v.release / 4);
  for (const n of v.nodes) {
    try {
      n.stop(now + v.release * 2);
    } catch {
      // Already stopped.
    }
  }
}

/** Where live notes sound: a track of the project, through the player. */
export interface LiveTarget {
  player: StudioPlayer;
  project: Project;
  track: Track;
}

/**
 * Starts a note on the target track. Returns false while the instrument's
 * samples are loading (it starts loading them).
 */
export function noteOn({ player, project, track: t }: LiveTarget, pitch: number, velocity: number, age = 0): boolean {
  release(pitch, age);
  sustained.delete(pitch);
  if (!instrumentReady(t.instrument)) {
    void loadInstrument(t.instrument ?? DEFAULT_INSTRUMENT).catch(() => {});
    return false;
  }
  const dest = player.liveInput(project, t);
  const gate = dest.context.createGain();
  gate.connect(dest);
  const nodes = playNote(t.instrument, gate, {
    pitch,
    velocity,
    when: dest.context.currentTime,
    length: HOLD_S,
    gain: 1,
  });
  voices.set(pitch, { gate, nodes, release: releaseTime(t.instrument), rings: oneShot(t.instrument) });
  for (const fn of listeners) fn(pitch, velocity, true, age);
  return true;
}

/** Lets a note go: it stops now, or when the sustain pedal comes up. */
export function noteOff(pitch: number, age = 0): void {
  if (!voices.has(pitch)) return;
  if (pedal) sustained.add(pitch);
  else release(pitch, age);
}

/** The sustain pedal: while it is down, let-go notes keep sounding. */
export function setPedal(down: boolean): void {
  pedal = down;
  if (down) return;
  for (const pitch of sustained) release(pitch);
  sustained.clear();
}

/** Stops every live note, as when the target track changes. */
export function allNotesOff(): void {
  pedal = false;
  sustained.clear();
  for (const pitch of voices.keys()) release(pitch);
}

export const heldPitches = () => new Set(voices.keys());
