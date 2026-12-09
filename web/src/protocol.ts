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
