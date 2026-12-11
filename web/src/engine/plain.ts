/** Copying engine results out of WebAssembly memory. */

import type { Analysis } from "../wasm/engine.js";
import type { Measured } from "./protocol";

/** Copies a measurement out of WebAssembly memory and frees it. */
export function plain(a: Analysis): Measured {
  const m = {
    integratedLufs: a.integrated_lufs,
    loudnessRangeLu: a.loudness_range_lu,
    truePeakDbtp: a.true_peak_dbtp,
    samplePeakDbfs: a.sample_peak_dbfs,
  };
  a.free();
  return m;
}
