/**
 * A sampled instrument: recordings of some of its notes at a few loudnesses,
 * played back faster or slower for the notes between. Each loudness is one
 * file holding every note (see scripts/instruments/), with a manifest saying
 * where each note starts. A drum kit plays each sound on its own notes and
 * lets each hit ring out; a sustained instrument loops, so a note can be held
 * longer than its recording.
 */

import { choke } from "./choke";

/** What the manifest beside the files says. */
export interface PackInfo {
  name: string;
  credit: string;
  /** How long a note takes to die away once let go, in seconds. */
  release: number;
  /** Quietest first: each plays velocities up to its `maxVelocity`. */
  layers: { file: string; maxVelocity: number }[];
  /** The recorded notes, in the order they sit in each file. */
  zones: Zone[];
  /** Hits ring out however long the note is, as drums do. */
  oneShot?: boolean;
  /** Notes cut short by others, as an open hi-hat is by a closed one: note to the notes that cut it. */
  chokes?: Record<string, number[]>;
}

export interface Zone {
  root: number;
  /** Where it starts in each file, and how long it is, in seconds. */
  start: number;
  length: number;
  /** The only notes it plays, on a drum kit; without them, the nearest zone plays any note. */
  keys?: number[];
  /** What it is, on a drum kit ("Snare"). */
  name?: string;
  /** Where it loops while held, in seconds from its start. */
  loopStart?: number;
  loopEnd?: number;
}

export interface SamplePack {
  info: PackInfo;
  /** One decoded file per layer, as each arrives; undefined until then. */
  buffers: (AudioBuffer | undefined)[];
  /** Silence the decoder added at the start of each file, in seconds. */
  delays: number[];
}

/** Each file starts with a tone at this level (see the scripts); the first sample above it marks time 0. */
const MARKER_LEVEL = 0.25;
/** The level a note's own velocity can move it, within its layer: the softest is this much quieter. */
const LAYER_SPREAD = 0.45;
/** Rate files are decoded at. */
const DECODE_RATE = 44_100;

async function decode(url: string): Promise<AudioBuffer> {
  const bytes = await (await fetch(url)).arrayBuffer();
  return new OfflineAudioContext(2, 1, DECODE_RATE).decodeAudioData(bytes);
}

function markerDelay(b: AudioBuffer): number {
  const x = b.getChannelData(0);
  const limit = Math.min(x.length, b.sampleRate);
  for (let i = 0; i < limit; i++) if (Math.abs(x[i]) > MARKER_LEVEL) return i / b.sampleRate;
  return 0;
}

/**
 * Loads the pack at `base` (a folder URL ending in "/" and the manifest's name).
 * Resolves once the middle layer can play; the others follow.
 */
export async function loadPack(base: string, manifest: string): Promise<SamplePack> {
  const info = (await (await fetch(base + manifest)).json()) as PackInfo;
  const pack: SamplePack = { info, buffers: info.layers.map(() => undefined), delays: info.layers.map(() => 0) };
  const load = async (i: number) => {
    const b = await decode(base + info.layers[i].file);
    pack.delays[i] = markerDelay(b);
    pack.buffers[i] = b;
  };
  const middle = Math.floor(info.layers.length / 2);
  const rest = info.layers.map((_, i) => i).filter((i) => i !== middle);
  await load(middle);
  await Promise.all(rest.map(load));
  return pack;
}

/** The loaded layer nearest the one meant for `velocity`. */
function layerFor(pack: SamplePack, velocity: number): number {
  const want = pack.info.layers.findIndex((l) => velocity <= l.maxVelocity);
  const target = want < 0 ? pack.info.layers.length - 1 : want;
  let best = -1;
  pack.buffers.forEach((b, i) => {
    if (b && (best < 0 || Math.abs(i - target) < Math.abs(best - target))) best = i;
  });
  return best;
}

export interface NoteEvent {
  pitch: number;
  velocity: number;
  /** Context time it starts, and how long it is held, in seconds. */
  when: number;
  length: number;
  gain: number;
}

/** The zone that plays `pitch`: on a drum kit, the one mapped to it (if any); otherwise the nearest recorded note. */
export function zoneFor(info: PackInfo, pitch: number): Zone | undefined {
  if (info.zones.some((z) => z.keys)) return info.zones.find((z) => z.keys?.includes(pitch));
  return info.zones.reduce((a, z) => (Math.abs(z.root - pitch) < Math.abs(a.root - pitch) ? z : a));
}

/**
 * Plays one note into `dest`. Returns the node to stop it early, or nothing
 * while the pack is loading or when no sound is mapped to the note.
 */
export function sampleVoice(pack: SamplePack, dest: AudioNode, n: NoteEvent): AudioBufferSourceNode | undefined {
  const layer = layerFor(pack, n.velocity);
  const buffer = pack.buffers[layer];
  const zone = zoneFor(pack.info, n.pitch);
  if (!buffer || !zone) return undefined;
  const { layers, release, oneShot, chokes } = pack.info;
  const ctx = dest.context;
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.playbackRate.value = 2 ** ((n.pitch - zone.root) / 12);
  const top = layers[layer].maxVelocity;
  const env = ctx.createGain();
  const level = n.gain * (1 - LAYER_SPREAD + LAYER_SPREAD * Math.min(1, n.velocity / top));
  const from = zone.start + pack.delays[layer];
  const loops = zone.loopStart !== undefined && zone.loopEnd !== undefined;
  const ringsFor = loops ? Infinity : zone.length / src.playbackRate.value;
  const off = n.when + (oneShot ? ringsFor : Math.min(n.length, ringsFor));
  env.gain.setValueAtTime(level, n.when);
  env.gain.setValueAtTime(level, off);
  env.gain.setTargetAtTime(0, off, release / 4);
  src.connect(env).connect(dest);
  if (loops) {
    src.loop = true;
    src.loopStart = from + zone.loopStart!;
    src.loopEnd = from + zone.loopEnd!;
    src.start(n.when, from);
  } else src.start(n.when, from, zone.length);
  const end = Math.min(n.when + ringsFor, off + release * 2);
  src.stop(end);
  if (chokes) choke(chokes, { env, pitch: n.pitch, from: n.when, until: end });
  return src;
}
