/// <reference lib="webworker" />
/**
 * Splits a song into stems off the main thread: brings the song to the
 * model's rate, loads the model, separates segment by segment, finds the beat
 * grid, and brings the stems back to the song's rate.
 */

import init, { stems_grid, stems_inverse, stems_resample, stems_spectrogram } from "../wasm/engine.js";
import { loadStemModel, type Backend } from "../stems/model";
import { separate, type Spectral } from "../stems/separate";
import { STEMS_RATE, type BeatGrid, type StemsReply, type StemsRequest } from "./stems";

const ready = init();
/** The backend of the split running now. */
let using: Backend | undefined;
const reply = (msg: StemsReply, transfer: Transferable[] = []) => self.postMessage(msg, transfer);

const spectral: Spectral = {
  spectrogram: (left, right) => stems_spectrogram(left, right),
  inverse: (spec, wave, sources) => stems_inverse(spec, wave, sources),
};

/** Bars of four: what nearly all songs made to a click use. */
const BEATS_PER_BAR = 4;
/** The beat is found on drums and bass when the drums are at least this share of the song's level (−26 dB). */
const DRUMS_SHARE = 0.05;

const rms = (x: Float32Array) => Math.sqrt(x.reduce((sum, v) => sum + v * v, 0) / Math.max(1, x.length));

/** The mono mix of some stems, or of the song. */
function mono(parts: Float32Array[][]): Float32Array {
  const out = new Float32Array(parts[0][0].length);
  for (const [left, right] of parts) for (let i = 0; i < out.length; i++) out[i] += 0.5 * (left[i] + right[i]);
  return out;
}

/** The beat grid, from the drums and bass when the song has drums (their onsets are clearest), else the song. */
function beatGrid(song: Float32Array[], sources: string[], stems: Float32Array[][]): BeatGrid | undefined {
  const pick = (name: string) => stems[sources.indexOf(name)];
  const drums = pick("drums");
  const full = mono([song]);
  const useStems = drums && pick("bass") && rms(mono([drums])) >= DRUMS_SHARE * rms(full);
  const [bpm, downbeat, steadiness] = stems_grid(
    useStems ? mono([drums, pick("bass")]) : full,
    STEMS_RATE,
    BEATS_PER_BAR,
  );
  return bpm ? { bpm, downbeat, steadiness } : undefined;
}

/** `x` from one rate to another, exactly `length` samples long. */
function convert(x: Float32Array, from: number, to: number, length: number): Float32Array {
  const y = from === to ? x : stems_resample(x, from, to);
  if (y.length === length) return y;
  const out = new Float32Array(length);
  out.set(y.subarray(0, length));
  return out;
}

async function split(request: StemsRequest, prefer?: Backend): Promise<void> {
  const model = await loadStemModel(
    request.base,
    (loaded, total) => reply({ kind: "download", loaded, total }),
    prefer,
  );
  const { backend, threads } = model;
  using = backend;
  reply({ kind: "separating", done: 0, total: 0, backend, threads });
  const started = performance.now();
  const { sampleRate: rate, left, right } = request;
  const song = [left, right].map((ch) => convert(ch, rate, STEMS_RATE, Math.round((ch.length * STEMS_RATE) / rate)));
  const result = await separate(model, spectral, { left: song[0], right: song[1] }, (done, total) =>
    reply({ kind: "separating", done, total, backend, threads }),
  ).finally(() => void model.release());
  reply({ kind: "finishing" });
  const grid = beatGrid(song, result.sources, result.stems);
  const stems = result.stems.map((source) => source.map((ch) => convert(ch, STEMS_RATE, rate, left.length)));
  const seconds = (performance.now() - started) / 1000;
  const buffers = stems.flat().map((ch) => ch.buffer);
  reply({ kind: "done", sources: result.sources, stems, sampleRate: rate, grid, backend, threads, seconds }, buffers);
}

/** Splits on the graphics card if there is one, and starts again on the CPU if the card fails part way. */
async function run(request: StemsRequest): Promise<void> {
  await ready;
  try {
    await split(request);
  } catch (err) {
    if (using !== "gpu") throw err;
    console.warn("The graphics card failed while splitting; starting again on the CPU.", err);
    await split(request, "cpu");
  }
}

self.addEventListener("message", (e: MessageEvent<StemsRequest>) => {
  run(e.data).catch((err: unknown) =>
    reply({ kind: "error", message: err instanceof Error ? err.message : String(err) }),
  );
});
