/** Messages between the page and the engine worker. */

export interface ToWorker {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  targetLufs: number;
  ceilingDb: number;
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
}

export type FromWorker =
  | { type: "measured"; input: Measured; maxPasses: number }
  | { type: "pass"; pass: number }
  | { type: "done"; left: Float32Array; right: Float32Array; report: Report; seconds: number }
  | { type: "error"; message: string };
