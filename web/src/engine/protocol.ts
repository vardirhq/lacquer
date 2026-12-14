/** Messages between the page and the engine worker, and the settings model. */

export const STYLES = ["acoustic", "pop", "rock", "beat"] as const;
export type StyleIndex = 0 | 1 | 2 | 3;
/** Display names, by style index. */
export const STYLE_NAMES = ["Acoustic", "Pop", "Rock", "Beat-driven"];

/** Tone: 0 leaves it as is, 1 is the automatic EQ, 2 matches the reference. */
export type ToneMode = 0 | 1 | 2;

export const CHARACTERS = ["Natural", "Balanced", "Punchy", "Loud"];
export const AUTO_TARGET = 0;
export interface Settings {
  character: number;
  dynamicEq: number;
  saturation: number;
  /** Zero requests adaptive delivery. Negative values are explicit LUFS. */
  target: number;
  style: StyleIndex;
  ceiling: number;
  tone: ToneMode;
  /** Glue compression: 0 off, 1 gentle, 2 firm. */
  glue: number;
  /** Make the master mono below this frequency in Hz; 0 = off. */
  bass: number;
  /** Multiband compression: 0 off, 1 on. */
  multiband: number;
  /** How hard the EQ and compressors work: 1 as designed, 0 not at all, up to 1.5. */
  intensity: number;
  /** Stereo width: 0 as mixed, 1 wider, 2 widest. */
  width: number;
}

/** Suggested settings and usual tonal tilt for one style. */
export interface Plan {
  target: number;
  glue: number;
  bass: number;
  multiband: number;
  width: number;
  tiltLow: number;
  tiltHigh: number;
}

/** What auto mode heard in the mix. */
export interface Listening {
  style: StyleIndex;
  plrDb: number;
  tiltDbPerOctave: number;
  subDb: number;
  airDb: number;
  pulse: number;
  widthDb: number;
  bassWidthDb: number;
  /**
   * The genre the mix sounds closest to ("heavy metal"), when the genre
   * classifier picked the style; otherwise undefined.
   */
  genre?: string;
  /** Indexed by style. */
  plans: Plan[];
}

/** The settings auto mode picks for a style. */
export function autoSettings(l: Listening, style: StyleIndex, hasReference: boolean): Settings {
  const p = l.plans[style];
  return {
    style,
    target: AUTO_TARGET,
    character: 1,
    dynamicEq: 1,
    saturation: 0,
    ceiling: -1,
    tone: hasReference ? 2 : 1,
    glue: p.glue,
    bass: p.bass,
    multiband: p.multiband,
    intensity: 1,
    width: p.width,
  };
}

export interface ToWorker {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  /** Listen first and master with the detected style's settings. */
  auto: boolean;
  /** Used as given when `auto` is false. */
  settings: Settings;
  /** A finished track whose tonal balance the mix should move toward. */
  reference?: { left: Float32Array; right: Float32Array; sampleRate: number };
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
  dynamicMidDb: number;
  dynamicSideDb: number;
  maxGainReductionDb: number;
  /** Glue compression: average and largest gain reduction, in dB. */
  glueAverageDb: number;
  glueMaxDb: number;
  /** The ratio glue compressed at, after intensity (0 when off). */
  glueRatio: number;
  /** Mono low end: crossover (0 = off) and the bass's width before, in dB. */
  bassCrossoverHz: number;
  bassWidthBeforeDb: number;
  /** Multiband compression: average and largest reduction in dB for the lows, mids and highs (empty if off). */
  multibandAverageDb: number[];
  multibandMaxDb: number[];
  /** Stereo width, if it was on: dB the side signal was raised, and its level against the mid above 300 Hz. */
  width?: { appliedDb: number; beforeDb: number; afterDb: number };
  /** EQ in dB per band, from tone matching or auto tone (empty if none). */
  eqMid: number[];
  eqSide: number[];
  /** Band centre frequencies in Hz. */
  bandCenters: number[];
}

export type FromWorker =
  | { type: "measured"; input: Measured; maxPasses: number }
  | { type: "listened"; listening: Listening; settings: Settings }
  | { type: "pass"; pass: number }
  | { type: "done"; left: Float32Array; right: Float32Array; report: Report; settings: Settings; seconds: number }
  | { type: "error"; message: string };
