/// <reference lib="webworker" />
/**
 * Splits a song into stems off the main thread: brings the song to the
 * models' rate, loads each model of the chosen mode in turn and separates
 * segment by segment (in the best mode, the vocals model first, then Demucs
 * on the song less the vocals), finds the beat grid, and brings the stems
 * back to the song's rate. Each finished segment is kept (stems/resume.ts),
 * so splitting the same song again after it stopped carries on from there.
 */

import init, {
  stems_grid,
  stems_inverse,
  stems_resample,
  stems_spectrogram,
  vocals_audio,
  vocals_spectrogram,
} from "../wasm/engine.js";
import { hasGpu } from "../lib/gpu";
import { loadManifest, loadStemModel, loadVocalsModel, type Backend, type ModelFile, prefetch } from "../stems/model";
import { foldAbsent } from "../stems/presence";
import { begin, checkpoint, forget, setDone, splitKey, type Checkpoint } from "../stems/resume";
import { separate, type SegmentProgress, type Spectral } from "../stems/separate";
import { separateVocals, type VocalsSpectral } from "../stems/vocals";
import { STEMS_RATE, type BeatGrid, type StemsReply, type StemsRequest } from "./stems";

const ready = init();
/** The backend of the split running now. */
let using: Backend | undefined;
const reply = (msg: StemsReply, transfer: Transferable[] = []) => self.postMessage(msg, transfer);

const spectral: Spectral = {
  spectrogram: (left, right) => stems_spectrogram(left, right),
  inverse: (spec, wave, sources) => stems_inverse(spec, wave, sources),
};

const vocalsSpectral: VocalsSpectral = {
  spectrogram: (left, right) => vocals_spectrogram(left, right),
  audio: (spec, mask, indices, length) => vocals_audio(spec, mask, indices, length),
};

/** Each part's share of the progress bar: the vocals model takes most of the time in the best mode. */
const WORK: Record<"vocals" | "demucs", number> = { vocals: 4, demucs: 1 };
/** Parts of the bar, as whole steps. */
const STEPS = 1000;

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

interface Separated {
  sources: string[];
  stems: Float32Array[][];
  backend: Backend;
  threads: number;
}

/** `song` less `part`, channel by channel. */
const less = (song: Float32Array[], part: Float32Array[]) => song.map((ch, c) => ch.map((v, i) => v - part[c][i]));

interface Part {
  request: StemsRequest;
  file: ModelFile;
  index: number;
  count: number;
  prefer?: Backend;
  saved?: Checkpoint;
  /** Called once the model has loaded, before its first segment. */
  onLoaded: (backend: Backend, threads: number) => void;
  onSegment: SegmentProgress;
}

/** Separates `input` with one model, keeping the sources the mode keeps from it. */
async function runPart(p: Part, input: Float32Array[]): Promise<Separated> {
  const { request, file } = p;
  const manifest = await loadManifest(request.base);
  const onDownload = (loaded: number, total: number) =>
    reply({ kind: "download", loaded, total, part: p.index + 1, parts: p.count });
  if (file.kind === "vocals") {
    const model = await loadVocalsModel(request.base, manifest, file, onDownload, p.prefer);
    const { backend, threads } = model;
    using = backend;
    p.onLoaded(backend, threads);
    const vocals = await separateVocals(model, vocalsSpectral, input, p.onSegment, p.saved).finally(
      () => void model.release(),
    );
    return { sources: ["vocals"], stems: [vocals], backend, threads };
  }
  const model = await loadStemModel(request.base, manifest, file, onDownload, p.prefer);
  const { backend, threads } = model;
  using = backend;
  p.onLoaded(backend, threads);
  const stereo = { left: input[0], right: input[1] };
  const result = await separate(model, spectral, stereo, p.onSegment, p.saved).finally(() => void model.release());
  const kept = result.sources.flatMap((name, s) => (!file.keep || file.keep.includes(name) ? [s] : []));
  return { sources: kept.map((s) => result.sources[s]), stems: kept.map((s) => result.stems[s]), backend, threads };
}

/** Notes the split as unfinished until it is done; undefined if this browser can't keep anything. */
async function track(request: StemsRequest, song: Float32Array[], files: ModelFile[]): Promise<string | undefined> {
  const id = splitKey(
    song,
    request.mode,
    files.map((f) => f.file),
  );
  const job = { id, mode: request.mode, name: request.song?.name ?? "", file: request.song?.file };
  return begin(job).then(
    () => id,
    () => undefined,
  );
}

/**
 * Runs each model of the request's mode in turn over `song` (at the model's
 * rate). After the vocals model, the models that follow split the song less
 * the vocals. Returns the split's id in stems/resume.ts too.
 */
async function separateAll(
  request: StemsRequest,
  song: Float32Array[],
  prefer?: Backend,
): Promise<Separated & { id?: string }> {
  const manifest = await loadManifest(request.base);
  // On the processor, files with a lighter copy for it use that copy.
  const onGpu = prefer ? prefer === "gpu" : await hasGpu();
  const files = manifest.modes[request.mode].models.map((f) => (!onGpu && f.cpu ? { ...f, ...f.cpu } : f));
  await prefetch(request.base, files, (loaded, total, part, count) =>
    reply({ kind: "download", loaded, total, part, parts: count }),
  );
  const id = await track(request, song, files);
  let resumed = 0;
  const weights = files.map((f) => WORK[f.kind ?? "demucs"]);
  const all = weights.reduce((a, b) => a + b, 0);
  const out: Separated = { sources: [], stems: [], backend: "cpu", threads: 0 };
  let input = song;
  let before = 0;
  for (const [index, file] of files.entries()) {
    const share = weights[index] / all;
    const onLoaded = (backend: Backend, threads: number) => {
      Object.assign(out, { backend, threads });
      if (index === 0) reply({ kind: "separating", done: 0, total: 0, resumed, backend, threads });
    };
    const onSegment = (done: number, total: number, kept: boolean) => {
      const step = Math.round(STEPS * (before + (share * done) / total));
      if (kept) resumed = step;
      else if (id) void setDone(id, step / STEPS).catch(() => undefined);
      reply({ kind: "separating", done: step, total: STEPS, resumed, backend: out.backend, threads: out.threads });
    };
    const saved = id ? checkpoint(id, index) : undefined;
    const p = { request, file, index, count: files.length, prefer, saved, onLoaded, onSegment };
    const part = await runPart(p, input);
    out.sources.push(...part.sources);
    out.stems.push(...part.stems);
    if (file.kind === "vocals") input = less(input, part.stems[0]);
    before += share;
  }
  return { ...out, id };
}

async function split(request: StemsRequest, prefer?: Backend): Promise<void> {
  const started = performance.now();
  const { sampleRate: rate, left, right } = request;
  const song = [left, right].map((ch) => convert(ch, rate, STEMS_RATE, Math.round((ch.length * STEMS_RATE) / rate)));
  const separated = await separateAll(request, song, prefer);
  const { backend, threads } = separated;
  reply({ kind: "finishing" });
  if (separated.id) await forget(separated.id).catch(() => undefined);
  // Six stems (also in the best mode): guitar and piano only when the song has them.
  const { sources, stems: atModelRate } =
    request.mode === "standard" ? separated : foldAbsent(separated.sources, separated.stems, song, STEMS_RATE);
  const grid = beatGrid(song, sources, atModelRate);
  const stems = atModelRate.map((source) => source.map((ch) => convert(ch, STEMS_RATE, rate, left.length)));
  const seconds = (performance.now() - started) / 1000;
  const buffers = stems.flat().map((ch) => ch.buffer);
  reply({ kind: "done", sources, stems, sampleRate: rate, grid, backend, threads, seconds }, buffers);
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
