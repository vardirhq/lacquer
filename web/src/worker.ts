/// <reference lib="webworker" />
// Runs the engine off the main thread, so the page stays responsive and can
// show progress while a file is mastered.

import init, { analyze, eq_band_centers, master, max_passes, type Analysis } from "./wasm/engine.js";
import type { FromWorker, Measured, ToWorker } from "./protocol";

const ready = init();
const post = (msg: FromWorker, transfer: Transferable[] = []) => self.postMessage(msg, transfer);

function plain(a: Analysis): Measured {
  const m = {
    integratedLufs: a.integrated_lufs,
    loudnessRangeLu: a.loudness_range_lu,
    truePeakDbtp: a.true_peak_dbtp,
    samplePeakDbfs: a.sample_peak_dbfs,
  };
  a.free();
  return m;
}

self.onmessage = async (e: MessageEvent<ToWorker>) => {
  const { left, right, sampleRate, targetLufs, ceilingDb, reference, toneStrength, glue, monoBassHz } = e.data;
  try {
    await ready;
    const started = performance.now();
    post({ type: "measured", input: plain(analyze(left, right, sampleRate)), maxPasses: max_passes() });
    const r = master(
      left,
      right,
      sampleRate,
      targetLufs,
      ceilingDb,
      reference?.left,
      reference?.right,
      reference?.sampleRate ?? 0,
      toneStrength,
      glue,
      monoBassHz,
      (pass: number) => post({ type: "pass", pass }),
    );
    const outLeft = r.left();
    const outRight = r.right();
    const done: FromWorker = {
      type: "done",
      left: outLeft,
      right: outRight,
      report: {
        input: plain(r.input),
        output: plain(r.output),
        gainDb: r.gain_db,
        maxGainReductionDb: r.max_gain_reduction_db,
        glueAverageDb: r.glue_average_db,
        glueMaxDb: r.glue_max_db,
        bassCrossoverHz: r.bass_crossover_hz,
        bassWidthBeforeDb: r.bass_width_before_db,
        eqMid: Array.from(r.eq_mid()),
        eqSide: Array.from(r.eq_side()),
        bandCenters: Array.from(eq_band_centers()),
      },
      seconds: (performance.now() - started) / 1000,
    };
    r.free();
    post(done, [outLeft.buffer, outRight.buffer]);
  } catch (err) {
    post({ type: "error", message: err instanceof Error ? err.message : String(err) });
  }
};
