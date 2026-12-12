/**
 * Studio's built-in synths: a few oscillators through a filter and an
 * envelope per note, so they need no download. Each preset is a recipe of
 * oscillators, a filter that opens and closes with the note, and the note's
 * attack, decay, sustain and release.
 */

import type { NoteEvent } from "./sampler";

interface Osc {
  type: OscillatorType;
  /** Octaves above (or below) the note, and detune in cents. */
  octave: number;
  cents: number;
  level: number;
}

export interface SynthPreset {
  oscs: Osc[];
  /** Filter cutoff at the start of the note and where it settles, in Hz, and how fast, in seconds. */
  cutoff: { from: number; to: number; time: number; q: number };
  /** Attack, decay and release in seconds; sustain as a fraction of the peak. */
  amp: { attack: number; decay: number; sustain: number; release: number };
  /** Frequency-modulation depth, as a multiple of the note's frequency, for bell-like keys; decays with the note. */
  fm?: { ratio: number; depth: number; decay: number };
}

/** Peak level of one note at full velocity, so chords leave headroom. */
const VOICE_LEVEL = 0.22;

const saw = (octave: number, cents: number, level: number): Osc => ({ type: "sawtooth", octave, cents, level });

export const SYNTHS: Record<string, SynthPreset> = {
  bass: {
    oscs: [saw(0, 0, 0.5), { type: "sine", octave: -1, cents: 0, level: 0.6 }],
    cutoff: { from: 2200, to: 420, time: 0.18, q: 5 },
    amp: { attack: 0.004, decay: 0.3, sustain: 0.75, release: 0.08 },
  },
  pad: {
    oscs: [saw(0, -8, 0.45), saw(0, 8, 0.45), { type: "triangle", octave: -1, cents: 0, level: 0.4 }],
    cutoff: { from: 900, to: 1600, time: 1.2, q: 1 },
    amp: { attack: 0.45, decay: 0.6, sustain: 0.8, release: 0.9 },
  },
  lead: {
    oscs: [{ type: "square", octave: 0, cents: -5, level: 0.45 }, saw(0, 5, 0.45)],
    cutoff: { from: 4200, to: 2600, time: 0.3, q: 3 },
    amp: { attack: 0.01, decay: 0.2, sustain: 0.85, release: 0.15 },
  },
  keys: {
    oscs: [{ type: "sine", octave: 0, cents: 0, level: 1 }],
    cutoff: { from: 6000, to: 3000, time: 1, q: 0.7 },
    amp: { attack: 0.003, decay: 1.6, sustain: 0.25, release: 0.3 },
    fm: { ratio: 1, depth: 1.6, decay: 0.7 },
  },
};

const hz = (pitch: number) => 440 * 2 ** ((pitch - 69) / 12);

/** Attack, decay to sustain, hold until the note ends, then release. */
function envelope(g: AudioParam, p: SynthPreset, n: NoteEvent, peak: number): number {
  const { attack, decay, sustain, release } = p.amp;
  const off = n.when + Math.max(n.length, attack);
  g.setValueAtTime(0, n.when);
  g.linearRampToValueAtTime(peak, n.when + attack);
  g.setTargetAtTime(peak * sustain, n.when + attack, decay / 3);
  g.setTargetAtTime(0, off, release / 4);
  return off + release * 1.5;
}

/** Plays one note of `preset` into `dest`. Returns the oscillators, to stop them early. */
export function synthVoice(preset: SynthPreset, dest: AudioNode, n: NoteEvent): OscillatorNode[] {
  const ctx = dest.context;
  const f = hz(n.pitch);
  const filter = ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.Q.value = preset.cutoff.q;
  filter.frequency.setValueAtTime(preset.cutoff.from, n.when);
  filter.frequency.setTargetAtTime(preset.cutoff.to, n.when, preset.cutoff.time / 3);
  const amp = ctx.createGain();
  const peak = VOICE_LEVEL * n.gain * (n.velocity / 127) ** 1.5;
  const end = envelope(amp.gain, preset, n, peak);
  filter.connect(amp).connect(dest);
  const oscs = preset.oscs.map((o) => {
    const osc = ctx.createOscillator();
    osc.type = o.type;
    osc.frequency.value = f * 2 ** o.octave;
    osc.detune.value = o.cents;
    const level = ctx.createGain();
    level.gain.value = o.level;
    osc.connect(level).connect(filter);
    return osc;
  });
  if (preset.fm) oscs.push(modulator(preset.fm, oscs, f, n));
  for (const o of oscs) {
    o.start(n.when);
    o.stop(end);
  }
  return oscs;
}

/** An oscillator that bends the others' pitch, strongly at first, for an electric piano's bell. */
function modulator(fm: NonNullable<SynthPreset["fm"]>, carriers: OscillatorNode[], f: number, n: NoteEvent) {
  const ctx = carriers[0].context;
  const mod = ctx.createOscillator();
  mod.frequency.value = f * fm.ratio;
  const depth = ctx.createGain();
  depth.gain.setValueAtTime(f * fm.depth * (0.4 + (0.6 * n.velocity) / 127), n.when);
  depth.gain.setTargetAtTime(f * fm.depth * 0.08, n.when, fm.decay / 3);
  mod.connect(depth);
  for (const c of carriers) depth.connect(c.frequency);
  return mod;
}
