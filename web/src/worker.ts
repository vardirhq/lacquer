/// <reference lib="webworker" />
// Runs the engine off the main thread, so the page stays responsive and can
// show progress while a file is mastered.

import init, { analyze, eq_band_centers, listen, master, max_passes, type Analysis } from "./wasm/engine.js";
import { autoSettings, type FromWorker, type Listening, type Measured, type Plan, type StyleIndex, type ToWorker } from "./protocol";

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
  const { left, right, sampleRate, reference, auto } = e.data;
  let settings = e.data.settings;
  try {
    await ready;
    const started = performance.now();
    if (auto) {
      const l = listen(left, right, sampleRate);
      post({ type: "measured", input: plain(l.loudness), maxPasses: max_passes() });
      const raw = l.plans();
      const plans: Plan[] = [0, 1, 2, 3].map((i) => {
        const [target, glue, bass, tiltLow, tiltHigh] = raw.slice(i * 5, i * 5 + 5);
        return { target, glue, bass, tiltLow, tiltHigh };
      });
      const listening: Listening = {
        style: l.style as StyleIndex,
        plrDb: l.plr_db,
        tiltDbPerOctave: l.tilt_db_per_octave,
        subDb: l.sub_db,
        airDb: l.air_db,
        pulse: l.pulse,
        widthDb: l.width_db,
        bassWidthDb: l.bass_width_db,
        plans,
      };
      l.free();
      settings = autoSettings(listening, listening.style, !!reference);
      post({ type: "listened", listening, settings });
    } else {
      post({ type: "measured", input: plain(analyze(left, right, sampleRate)), maxPasses: max_passes() });
    }
    const useRef = settings.tone === 2 && reference;
    const r = master(
      left,
      right,
      sampleRate,
      settings.target,
      settings.ceiling,
      useRef ? reference.left : undefined,
      useRef ? reference.right : undefined,
      useRef ? reference.sampleRate : 0,
      1,
      settings.glue,
      settings.bass,
      settings.tone === 1 ? settings.style : -1,
      (pass: number) => post({ type: "pass", pass }),
    );
    const outLeft = r.left();
    const outRight = r.right();
    const done: FromWorker = {
      type: "done",
      left: outLeft,
      right: outRight,
      settings,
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
