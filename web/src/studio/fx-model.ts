/**
 * Effect settings: each track's EQ, compressor and reverb send, and the
 * project's one shared reverb. Every effect starts off, so a new track sounds
 * exactly like its files.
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

export interface TrackFx {
  eq: Eq;
  comp: Comp;
  /** Level sent to the reverb, in dB; at −60 nothing is sent. */
  send: number;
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

export const newFx = (): TrackFx => ({
  eq: { on: false, lowCut: MIN_LOW_CUT, low: 0, mid: 0, midFreq: 1000, high: 0 },
  comp: { on: false, threshold: -18, ratio: 3, attack: 10, release: 150, makeup: 0 },
  send: -60,
});

export const newReverb = (): Reverb => ({ decay: 1.8, tone: 6000, returnDb: 0 });

/** Fills in effect settings missing from projects saved before effects existed. */
export function upgradeFx(fx: Partial<TrackFx> | undefined): TrackFx {
  const d = newFx();
  return { eq: { ...d.eq, ...fx?.eq }, comp: { ...d.comp, ...fx?.comp }, send: fx?.send ?? d.send };
}
