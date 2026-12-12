/**
 * The instruments an instrument track can play: the sampled grand piano,
 * strings, brass, woodwinds and drum kit, each loaded when first used, and
 * the built-in synths. One place plays a note on any of them.
 */

import type { Project } from "./model";
import { loadPack, sampleVoice, zoneFor, type NoteEvent, type SamplePack } from "./sampler";
import { SYNTHS, synthVoice } from "./synth";

export interface Instrument {
  id: string;
  name: string;
  /** The group it is listed in. */
  family: "Keys" | "Strings" | "Brass" | "Woodwinds" | "Drums" | "Synths";
  /** Where its samples are, for a sampled instrument: a folder under public/instruments and its manifest. */
  pack?: { folder: string; manifest: string };
  /** Its level, so every instrument plays at about the same loudness: the samples' loudest note is at −1 dBFS. */
  gain?: number;
}

/** A sampled instrument whose folder and manifest share its id. */
const sampled = (id: string, name: string, family: Instrument["family"], gain: number): Instrument => ({
  id,
  name,
  family,
  pack: { folder: id, manifest: `${id}.json` },
  gain,
});

/** In the order they are listed, family by family. */
export const INSTRUMENTS: Instrument[] = [
  sampled("piano", "Grand piano", "Keys", 0.5),
  { id: "keys", name: "Electric piano", family: "Keys" },
  sampled("strings", "Strings", "Strings", 0.35),
  sampled("trumpet", "Trumpet", "Brass", 0.6),
  sampled("trombone", "Trombone", "Brass", 0.7),
  sampled("horn", "French horn", "Brass", 0.37),
  sampled("tuba", "Tuba", "Brass", 1),
  sampled("flute", "Flute", "Woodwinds", 0.37),
  sampled("oboe", "Oboe", "Woodwinds", 0.52),
  sampled("clarinet", "Clarinet", "Woodwinds", 0.34),
  sampled("bassoon", "Bassoon", "Woodwinds", 0.36),
  sampled("drums", "Drum kit", "Drums", 0.5),
  { id: "bass", name: "Synth bass", family: "Synths" },
  { id: "pad", name: "Warm pad", family: "Synths" },
  { id: "lead", name: "Synth lead", family: "Synths" },
];

export const DEFAULT_INSTRUMENT = "piano";

/** The MIDI channel General MIDI keeps for drums, counted from 0. */
export const DRUM_CHANNEL = 9;

export const DRUM_KIT = "drums";

/**
 * General MIDI programs (counted from 0) and the nearest instrument: [first, last, instrument]. Saxophones play
 * on the clarinet, the brass section and muted trumpet on the horn and trumpet, and the pipes on the flute.
 */
const PROGRAMS: [number, number, string][] = [
  [4, 5, "keys"],
  [32, 39, "bass"],
  [40, 45, "strings"],
  [48, 51, "strings"],
  [52, 55, "pad"],
  [56, 56, "trumpet"],
  [57, 57, "trombone"],
  [58, 58, "tuba"],
  [59, 59, "trumpet"],
  [60, 61, "horn"],
  [64, 67, "clarinet"],
  [68, 69, "oboe"],
  [70, 70, "bassoon"],
  [71, 71, "clarinet"],
  [72, 79, "flute"],
  [80, 87, "lead"],
  [88, 95, "pad"],
];

/** The nearest instrument to a General MIDI program; anything without one plays on the piano. */
export function instrumentForProgram(program: number): string {
  return PROGRAMS.find(([first, last]) => program >= first && program <= last)?.[2] ?? DEFAULT_INSTRUMENT;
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

/** Whether instrument `id` can play now: a synth always, a sampled one once its samples have loaded. */
export function instrumentReady(id: string | undefined): boolean {
  const key = id ?? DEFAULT_INSTRUMENT;
  return key in SYNTHS || ready.has(key);
}

/** Whether a note on instrument `id` rings out however long it is held, as a drum hit does. */
export const oneShot = (id: string | undefined) => ready.get(id ?? DEFAULT_INSTRUMENT)?.info.oneShot === true;

/** What plays note `pitch` on a drum kit ("Snare"), once its samples have loaded; empty otherwise. */
export function soundName(id: string | undefined, pitch: number): string {
  const info = ready.get(id ?? DEFAULT_INSTRUMENT)?.info;
  return info?.oneShot ? (zoneFor(info, pitch)?.name ?? "") : "";
}

/** The notes a drum kit plays, with what plays each, lowest first; empty for other instruments or until loaded. */
export function drumSounds(id: string | undefined): { pitch: number; name: string }[] {
  const info = ready.get(id ?? DEFAULT_INSTRUMENT)?.info;
  if (!info?.oneShot) return [];
  const sounds = info.zones.flatMap((z) => (z.keys ?? [z.root]).map((pitch) => ({ pitch, name: z.name ?? "" })));
  sounds.sort((a, b) => a.pitch - b.pitch);
  return sounds;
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
