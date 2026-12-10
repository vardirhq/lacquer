/** The listening test's state, in one place. Its UI modules read and write it here. */

import type { Stereo } from "./lib/audio";
import type { Named } from "./lib/blind";
import { Switcher } from "./lib/switcher";

/** A file the listener chose, and the mix and version its name gives. */
export interface Source extends Named {
  file: File;
}

/** One version in a trial, once decoded, measured and lined up. */
export interface Stimulus extends Source {
  audio: Stereo;
  lufs: number;
  gainDb: number;
  offset: number;
  /** The listener's score, once they have moved its slider. */
  score?: number;
}

export interface Trial {
  mix: string;
  /** In the blind order shown to the listener (A, B, …). */
  sources: Source[];
  /** Filled in when the trial is prepared, in the same order as `sources`. */
  stimuli?: Stimulus[];
}

export interface ListenState {
  trials: Trial[];
  /** Index of the trial being rated. */
  at: number;
}

export const test: ListenState = { trials: [], at: 0 };
export const switcher = new Switcher();
