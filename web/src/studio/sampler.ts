/**
 * A sampled instrument: recordings of some of its notes at a few loudnesses,
 * played back faster or slower for the notes between. Each loudness is one
 * file holding every note (see scripts/instruments/), with a manifest saying
 * where each note starts.
 */

/** What the manifest beside the files says. */
export interface PackInfo {
  name: string;
  credit: string;
  /** How long a note takes to die away once let go, in seconds. */
  release: number;
  /** Quietest first: each plays velocities up to its `maxVelocity`. */
  layers: { file: string; maxVelocity: number }[];
  /** The recorded notes, in the order they sit in each file. */
  zones: { root: number; start: number; length: number }[];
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

/** Plays one note into `dest`. Returns the node to stop it early, or nothing while the pack is loading. */
export function sampleVoice(pack: SamplePack, dest: AudioNode, n: NoteEvent): AudioBufferSourceNode | undefined {
  const layer = layerFor(pack, n.velocity);
  const buffer = pack.buffers[layer];
  if (!buffer) return undefined;
  const { zones, layers, release } = pack.info;
  const zone = zones.reduce((a, z) => (Math.abs(z.root - n.pitch) < Math.abs(a.root - n.pitch) ? z : a));
  const ctx = dest.context;
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.playbackRate.value = 2 ** ((n.pitch - zone.root) / 12);
  const top = layers[layer].maxVelocity;
  const env = ctx.createGain();
  const level = n.gain * (1 - LAYER_SPREAD + LAYER_SPREAD * Math.min(1, n.velocity / top));
  const ringsFor = zone.length / src.playbackRate.value;
  const off = n.when + Math.min(n.length, ringsFor);
  env.gain.setValueAtTime(level, n.when);
  env.gain.setValueAtTime(level, off);
  env.gain.setTargetAtTime(0, off, release / 4);
  src.connect(env).connect(dest);
  src.start(n.when, zone.start + pack.delays[layer], zone.length);
  src.stop(Math.min(n.when + ringsFor, off + release * 2));
  return src;
}
