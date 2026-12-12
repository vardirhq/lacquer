/**
 * The instruments an instrument track can play: the sampled grand piano,
 * loaded when first used, and the built-in synths. One place plays a note on
 * any of them.
 */

import type { Project } from "./model";
import { loadPack, sampleVoice, type NoteEvent, type SamplePack } from "./sampler";
import { SYNTHS, synthVoice } from "./synth";

export interface Instrument {
  id: string;
  name: string;
  /** Where its samples are, for a sampled instrument: a folder under public/instruments and its manifest. */
  pack?: { folder: string; manifest: string };
  /** Its level, so every instrument plays at about the same loudness: the samples' loudest note is at −1 dBFS. */
  gain?: number;
}

export const INSTRUMENTS: Instrument[] = [
  { id: "piano", name: "Grand piano", pack: { folder: "piano", manifest: "piano.json" }, gain: 0.5 },
  { id: "keys", name: "Electric piano" },
  { id: "bass", name: "Synth bass" },
  { id: "pad", name: "Warm pad" },
  { id: "lead", name: "Synth lead" },
];

export const DEFAULT_INSTRUMENT = "piano";

/** The MIDI channel General MIDI keeps for drums, counted from 0. */
export const DRUM_CHANNEL = 9;

/** The nearest instrument to a General MIDI program: pianos, electric pianos, basses, leads, pads and strings. */
export function instrumentForProgram(program: number): string {
  if (program === 4 || program === 5) return "keys";
  if (program >= 32 && program <= 39) return "bass";
  if (program >= 80 && program <= 87) return "lead";
  if ((program >= 88 && program <= 95) || (program >= 48 && program <= 55)) return "pad";
  return DEFAULT_INSTRUMENT;
}

export const instrumentName = (id: string | undefined) =>
  INSTRUMENTS.find((i) => i.id === id)?.name ?? INSTRUMENTS[0].name;

/** Who recorded a sampled instrument, and its licence, once its samples have loaded. */
export const instrumentCredit = (id: string | undefined) => ready.get(id ?? DEFAULT_INSTRUMENT)?.info.credit ?? "";

const packs = new Map<string, Promise<SamplePack>>();
const ready = new Map<string, SamplePack>();

/** Starts loading an instrument's samples, once. Resolves when it can play; synths can at once. */
export function loadInstrument(id: string): Promise<void> {
  const pack = INSTRUMENTS.find((i) => i.id === id)?.pack;
  if (!pack) return Promise.resolve();
  let loading = packs.get(id);
  if (!loading) {
    const base = `${import.meta.env.BASE_URL}instruments/${pack.folder}/`;
    loading = loadPack(base, pack.manifest);
    loading.then((p) => ready.set(id, p)).catch(() => packs.delete(id));
    packs.set(id, loading);
  }
  return loading.then(() => undefined);
}

/** The sampled instruments the project uses that haven't loaded yet. */
export function missingInstruments(p: Project): Instrument[] {
  const used = new Set(p.tracks.filter((t) => t.kind === "instrument").map((t) => t.instrument ?? DEFAULT_INSTRUMENT));
  return INSTRUMENTS.filter((i) => i.pack && used.has(i.id) && !ready.has(i.id));
}

/** Loads every instrument the project uses. */
export async function loadInstruments(p: Project): Promise<void> {
  await Promise.all(missingInstruments(p).map((i) => loadInstrument(i.id)));
}

/** How long a note on instrument `id` takes to die away once let go, in seconds. */
export function releaseTime(id: string | undefined): number {
  const key = id ?? DEFAULT_INSTRUMENT;
  return SYNTHS[key]?.amp.release ?? ready.get(key)?.info.release ?? 0.25;
}

/** Plays one note on instrument `id` into `dest`. Returns the nodes to stop it early. */
export function playNote(id: string | undefined, dest: AudioNode, n: NoteEvent): AudioScheduledSourceNode[] {
  const key = id ?? DEFAULT_INSTRUMENT;
  const synth = SYNTHS[key];
  if (synth) return synthVoice(synth, dest, n);
  const pack = ready.get(key);
  const gain = INSTRUMENTS.find((i) => i.id === key)?.gain ?? 1;
  const voice = pack && sampleVoice(pack, dest, { ...n, gain: n.gain * gain });
  return voice ? [voice] : [];
}
