/** Messages between the page and the engine worker. */

export interface ToWorker {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  targetLufs: number;
  ceilingDb: number;
  /** A finished track whose tonal balance the mix should move toward. */
  reference?: { left: Float32Array; right: Float32Array; sampleRate: number };
  /** 0–1: how strongly to match the reference's tone. */
  toneStrength: number;
  /** Glue compression: 0 off, 1 gentle, 2 firm. */
  glue: number;
  /** Make the master mono below this frequency in Hz; 0 = off. */
  monoBassHz: number;
}

export interface Measured {
  integratedLufs: number;
  loudnessRangeLu: number;
  truePeakDbtp: number;
  samplePeakDbfs: number;
}

export interface Report {
  input: Measured;
  output: Measured;
  gainDb: number;
  maxGainReductionDb: number;
  /** Glue compression: average and largest gain reduction, in dB. */
  glueAverageDb: number;
  glueMaxDb: number;
  /** Mono low end: crossover (0 = off) and the bass's width before, in dB. */
  bassCrossoverHz: number;
  bassWidthBeforeDb: number;
  /** Tone-matching EQ in dB per band (empty without a reference). */
  eqMid: number[];
  eqSide: number[];
  /** Band centre frequencies in Hz. */
  bandCenters: number[];
}

export type FromWorker =
  | { type: "measured"; input: Measured; maxPasses: number }
  | { type: "pass"; pass: number }
  | { type: "done"; left: Float32Array; right: Float32Array; report: Report; seconds: number }
  | { type: "error"; message: string };
