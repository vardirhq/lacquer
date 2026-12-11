/// <reference lib="webworker" />
/** Runs the Analyzer's measurements off the main thread. */

import init, { eq_band_centers, inspect, style_ranges, type Inspected } from "../wasm/engine.js";
import { loadGenreModel } from "./genre-model";
import type { InspectReply, Inspection, StyleRange } from "./inspect";
import { plain } from "./plain";
import type { StyleIndex } from "./protocol";

/** Numbers per style in `style_ranges()`: tracks, 3 × 3 percentiles, 3 tone curves. See engine/src/wasm_inspect.rs. */
const BANDS = 31;
const STYLE_FIELDS = 1 + 9 + 3 * BANDS;

const ready = init();
const reply = (msg: InspectReply) => self.postMessage(msg, []);

function styleRanges(): StyleRange[] {
  const r = Array.from(style_ranges());
  return [0, 1, 2, 3].map((i) => {
    const s = r.slice(i * STYLE_FIELDS, (i + 1) * STYLE_FIELDS);
    const curve = (k: number) => s.slice(10 + k * BANDS, 10 + (k + 1) * BANDS);
    return { tracks: s[0], lufs: s.slice(1, 4), plr: s.slice(4, 7), width: s.slice(7, 10), ...curves(curve) };
  });
}

const curves = (curve: (k: number) => number[]) => ({ median: curve(0), p25: curve(1), p75: curve(2) });

function plainInspection(m: Inspected): Inspection {
  const out: Inspection = {
    loudness: plain(m.loudness),
    plrDb: m.plr_db,
    crestDb: m.crest_db,
    widthDb: m.width_db,
    bassWidthDb: m.bass_width_db,
    monoLossDb: m.mono_loss_db,
    correlation: m.correlation,
    clippedRuns: m.clipped_runs,
    tempoBpm: m.tempo_bpm,
    pulse: m.pulse,
    style: m.style as StyleIndex,
    genre: m.genre(),
    mid: Array.from(m.mid()),
    side: Array.from(m.side()),
    bandCenters: Array.from(eq_band_centers()),
    styles: styleRanges(),
  };
  m.free();
  return out;
}

self.addEventListener(
  "message",
  async (e: MessageEvent<{ left: Float32Array; right: Float32Array; sampleRate: number }>) => {
    const { left, right, sampleRate } = e.data;
    try {
      await ready;
      await loadGenreModel();
      reply({ inspection: plainInspection(inspect(left, right, sampleRate)) });
    } catch (err) {
      reply({ error: err instanceof Error ? err.message : String(err) });
    }
  },
);
