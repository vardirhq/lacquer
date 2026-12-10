/// <reference lib="webworker" />
/**
 * Runs the engine off the main thread, so the page stays responsive and can
 * show progress. This is the only module that talks to the WebAssembly.
 */

import init, {
  analyze,
  eq_band_centers,
  listen,
  load_genre_model,
  master,
  max_passes,
  type Analysis,
  type MasterResult,
} from "../wasm/engine.js";
import {
  autoSettings,
  type FromWorker,
  type Listening,
  type Measured,
  type Plan,
  type Report,
  type Settings,
  type StyleIndex,
  type ToWorker,
} from "./protocol";
import genreModelUrl from "../models/yamnet-genres.bin?url";

/** Numbers per style in `Listening.plans()`; see engine/src/wasm.rs. */
const PLAN_FIELDS = 7;

const ready = init();

/**
 * Fetches the genre classifier (3.3 MB, from this site like the rest of the
 * page; the browser caches it). Only jobs that listen first need it. If it
 * can't be loaded, styles come from the measured features alone.
 */
async function loadGenreModel(): Promise<void> {
  try {
    const response = await fetch(genreModelUrl);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    load_genre_model(new Uint8Array(await response.arrayBuffer()));
  } catch (err) {
    console.warn("Genre model not loaded; picking styles from the measured features alone.", err);
  }
}
const post = (msg: FromWorker, transfer: Transferable[] = []) => self.postMessage(msg, transfer);

/** Copies a measurement out of WebAssembly memory and frees it. */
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

/** Listens to the mix and reports what auto mode heard and picked. */
function listenAndPick(job: ToWorker): Settings {
  const l = listen(job.left, job.right, job.sampleRate);
  post({ type: "measured", input: plain(l.loudness), maxPasses: max_passes() });
  const raw = l.plans();
  const plans: Plan[] = [0, 1, 2, 3].map((i) => {
    const [target, glue, bass, multiband, width, tiltLow, tiltHigh] = raw.slice(i * PLAN_FIELDS, (i + 1) * PLAN_FIELDS);
    return { target, glue, bass, multiband, width, tiltLow, tiltHigh };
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
    genre: l.genre(),
    plans,
  };
  l.free();
  const settings = autoSettings(listening, listening.style, !!job.reference);
  post({ type: "listened", listening, settings });
  return settings;
}

function render(job: ToWorker, s: Settings): MasterResult {
  const ref = s.tone === 2 ? job.reference : undefined;
  return master(
    job.left,
    job.right,
    job.sampleRate,
    s.target,
    s.ceiling,
    ref?.left,
    ref?.right,
    ref?.sampleRate ?? 0,
    1,
    s.glue,
    s.bass,
    s.multiband === 1,
    s.tone === 1 ? s.style : -1,
    s.intensity,
    s.width,
    (pass: number) => post({ type: "pass", pass }),
  );
}

function everyOther(x: number[], start: number): number[] {
  return x.filter((_, i) => i % 2 === start);
}

function toReport(r: MasterResult): Report {
  const mb = Array.from(r.multiband());
  const [appliedDb, beforeDb, afterDb] = Array.from(r.width());
  return {
    input: plain(r.input),
    output: plain(r.output),
    gainDb: r.gain_db,
    maxGainReductionDb: r.max_gain_reduction_db,
    glueAverageDb: r.glue_average_db,
    glueMaxDb: r.glue_max_db,
    glueRatio: r.glue_ratio,
    bassCrossoverHz: r.bass_crossover_hz,
    bassWidthBeforeDb: r.bass_width_before_db,
    multibandAverageDb: everyOther(mb, 0),
    multibandMaxDb: everyOther(mb, 1),
    width: appliedDb === undefined ? undefined : { appliedDb, beforeDb, afterDb },
    eqMid: Array.from(r.eq_mid()),
    eqSide: Array.from(r.eq_side()),
    bandCenters: Array.from(eq_band_centers()),
  };
}

self.addEventListener("message", async (e: MessageEvent<ToWorker>) => {
  const job = e.data;
  try {
    await ready;
    if (job.auto) await loadGenreModel();
    const started = performance.now();
    let settings = job.settings;
    if (job.auto) settings = listenAndPick(job);
    else
      post({ type: "measured", input: plain(analyze(job.left, job.right, job.sampleRate)), maxPasses: max_passes() });
    const r = render(job, settings);
    const [left, right] = [r.left(), r.right()];
    const report = toReport(r);
    r.free();
    const seconds = (performance.now() - started) / 1000;
    post({ type: "done", left, right, report, settings, seconds }, [left.buffer, right.buffer]);
  } catch (err) {
    post({ type: "error", message: err instanceof Error ? err.message : String(err) });
  }
});
