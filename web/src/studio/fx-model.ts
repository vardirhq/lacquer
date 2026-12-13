/**
 * Effect settings: each track's EQ, saturation, compressor and sends to the
 * reverb and the delay; the project's one shared reverb and one shared delay;
 * and the master's own EQ, saturation and compressor. Every effect starts off,
 * so a new track sounds exactly like its files.
 */

export interface Eq {
  on: boolean;
  /** High-pass frequency in Hz; at MIN_LOW_CUT it lets everything through. */
  lowCut: number;
  /** Low shelf at 100 Hz, in dB. */
  low: number;
  /** A bell at `midFreq` Hz, in dB. */
  mid: number;
  midFreq: number;
  /** High shelf at 8 kHz, in dB. */
  high: number;
}

export interface Comp {
  on: boolean;
  /** dBFS. */
  threshold: number;
  ratio: number;
  /** Milliseconds. */
  attack: number;
  release: number;
  /** Gain after compression, in dB. */
  makeup: number;
}

/** Saturation: a soft clipper that leaves quiet sounds as they are and rounds off peaks above −`drive` dBFS. */
export interface Drive {
  on: boolean;
  /** How far the sound is pushed into the clipper, in dB. */
  drive: number;
  /** A low-pass after it, to tame the added brightness, in Hz; at MAX_TONE it lets everything through. */
  tone: number;
  /** Gain after it, in dB. */
  output: number;
}

/** The inserts on a strip, in the order they play: EQ, saturation, compressor. */
export interface Inserts {
  eq: Eq;
  drive: Drive;
  comp: Comp;
}

export interface TrackFx extends Inserts {
  /** Level sent to the reverb, in dB; at −60 nothing is sent. */
  send: number;
  /** Level sent to the delay, in dB; at −60 nothing is sent. */
  echo: number;
}

/** The shared delay, its time in beats so it follows the tempo. */
export interface Delay {
  beats: number;
  /** How much of each repeat comes round again, 0–0.9. */
  feedback: number;
  /** A low-pass on the repeats, each one darker than the last, in Hz. */
  tone: number;
  /** 1 bounces the repeats between left and right; 0 keeps each side on its own side. */
  pingPong: number;
  /** The delay return fader, in dB. */
  returnDb: number;
}

export interface Reverb {
  /** Seconds for the tail to fall by 60 dB. */
  decay: number;
  /** Damping: the tail is darker the lower this is, in Hz. */
  tone: number;
  /** The reverb return fader, in dB. */
  returnDb: number;
}

export const MIN_LOW_CUT = 20;
export const LOW_SHELF_HZ = 100;
export const HIGH_SHELF_HZ = 8000;
export const MID_Q = 1;
export const MAX_TONE = 20000;
/** Delay times offered, in beats: a sixteenth to a half note, with dotted eighths and quarters. */
export const DELAY_BEATS = [0.25, 0.5, 0.75, 1, 1.5, 2];

export const newInserts = (): Inserts => ({
  eq: { on: false, lowCut: MIN_LOW_CUT, low: 0, mid: 0, midFreq: 1000, high: 0 },
  drive: { on: false, drive: 6, tone: MAX_TONE, output: 0 },
  comp: { on: false, threshold: -18, ratio: 3, attack: 10, release: 150, makeup: 0 },
});

export const newFx = (): TrackFx => ({ ...newInserts(), send: -60, echo: -60 });

export const newDelay = (): Delay => ({ beats: 0.75, feedback: 0.35, tone: 5000, pingPong: 1, returnDb: 0 });

export const newReverb = (): Reverb => ({ decay: 1.8, tone: 6000, returnDb: 0 });

/** Fills in insert settings missing from projects saved before they existed. */
export function upgradeInserts(fx: Partial<Inserts> | undefined): Inserts {
  const d = newInserts();
  return { eq: { ...d.eq, ...fx?.eq }, drive: { ...d.drive, ...fx?.drive }, comp: { ...d.comp, ...fx?.comp } };
}

/** Fills in effect settings missing from projects saved before effects existed. */
export function upgradeFx(fx: Partial<TrackFx> | undefined): TrackFx {
  return { ...upgradeInserts(fx), send: fx?.send ?? -60, echo: fx?.echo ?? -60 };
}
