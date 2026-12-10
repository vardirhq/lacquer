/// <reference lib="webworker" />
/**
 * Measures loudness and true peak with the engine's BS.1770 meter, off the
 * main thread. Used by the listening test to match versions' loudness.
 */

import init, { analyze } from "../wasm/engine.js";
import type { Measured } from "./protocol";

export interface MeasureJob {
  id: number;
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
}

export type MeasureReply = { id: number; measured: Measured } | { id: number; error: string };

const ready = init();
const reply = (msg: MeasureReply) => self.postMessage(msg, []);

self.addEventListener("message", async (e: MessageEvent<MeasureJob>) => {
  const { id, left, right, sampleRate } = e.data;
  try {
    await ready;
    const a = analyze(left, right, sampleRate);
    const measured: Measured = {
      integratedLufs: a.integrated_lufs,
      loudnessRangeLu: a.loudness_range_lu,
      truePeakDbtp: a.true_peak_dbtp,
      samplePeakDbfs: a.sample_peak_dbfs,
    };
    a.free();
    reply({ id, measured });
  } catch (err) {
    reply({ id, error: err instanceof Error ? err.message : String(err) });
  }
});
