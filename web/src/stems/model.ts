/**
 * The stem separation models: Demucs v4, and for the best mode a vocals
 * model (Mel-Band RoFormer), exported by scripts/stems/export.py. Each is
 * fetched from this site once (55 to 470 MB),
 * kept in the browser's Cache Storage, and run with ONNX Runtime on the
 * graphics card (WebGPU) or, where there is none, on the CPU. Nothing is
 * uploaded. One run separates one segment of 7.8 s; the caller computes the
 * spectrogram going in and the inverse coming out.
 */

import * as ort from "onnxruntime-web/webgpu";
import { hasGpu } from "../lib/gpu";

/** The ways to split: four stems; six (guitar and piano kept when the song has them); or the vocals model, then six. */
export type StemMode = "standard" | "best" | "six";

/** One model file, the sources it gives, and those to keep from it (`null`: all). */
export interface ModelFile {
  file: string;
  bytes: number;
  sources: string[];
  keep: string[] | null;
  /** The vocals model; otherwise Demucs. */
  kind?: "vocals";
  /** Segments per segment length, when this file runs with other than the manifest's overlap. */
  overlap?: number;
  /** A lighter copy to use on the processor: the vocals model's 8-bit copy, run with less overlap. */
  cpu?: { file: string; bytes: number; overlap: number };
}

/** How the vocals model is run (scripts/stems/roformer.py). */
export interface VocalsShape {
  /** Samples per channel in one segment, and segments per segment length (2: one every half segment). */
  segment: number;
  overlap: number;
  nfft: number;
  hop: number;
  /** The spectrogram row (`bin * 2 + channel`) of each row of the model's mask. */
  freqIndices: number[];
}

/** The input shape every model shares. */
interface Shape {
  sampleRate: number;
  /** Samples per channel in one segment. */
  segment: number;
  nfft: number;
  hop: number;
  bins: number;
  frames: number;
}

/** model.json, written next to the models by the export script. */
export interface StemManifest extends Shape {
  vocals: VocalsShape;
  modes: Record<StemMode, { sources: string[]; models: ModelFile[] }>;
}

/** What a loaded model separates, and its shape. */
export interface StemModelInfo extends Shape {
  sources: string[];
}

export type Backend = "gpu" | "cpu";

/** One segment's stems: `spec` is [source][channel × re/im][bin][frame], `wave` is [source][channel][sample]. */
export interface SegmentOut {
  spec: Float32Array;
  wave: Float32Array;
}

export interface StemModel {
  info: StemModelInfo;
  backend: Backend;
  /** CPU threads in use; 0 on the graphics card. */
  threads: number;
  /** Frees the model's memory. */
  release(): Promise<void>;
  /** `mix` is [channel][sample]; `mag` is the mix's spectrogram, [channel × re/im][bin][frame]. */
  run(mix: Float32Array, mag: Float32Array): Promise<SegmentOut>;
}

/** Bytes downloaded so far and the total. */
export type Progress = (loaded: number, total: number) => void;
/** The same, for model `part` of `parts`. */
export type PartProgress = (loaded: number, total: number, part: number, parts: number) => void;

const CACHE = "lacquer-stems";

async function download(url: string, total: number, onProgress?: Progress): Promise<Uint8Array<ArrayBuffer>> {
  const response = await fetch(url);
  if (!response.ok || !response.body) throw new Error(`Couldn't download the model (HTTP ${response.status}).`);
  const bytes = new Uint8Array(total);
  let loaded = 0;
  const reader = response.body.getReader();
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    bytes.set(part.value, loaded);
    loaded += part.value.length;
    onProgress?.(loaded, total);
  }
  if (loaded !== total) throw new Error(`The model download stopped at ${loaded} of ${total} bytes.`);
  return bytes;
}

/** The model's bytes, from Cache Storage when it was downloaded before. */
async function modelBytes(base: string, model: ModelFile, onProgress?: Progress): Promise<Uint8Array> {
  const url = new URL(model.file, base).href;
  const cache = "caches" in globalThis ? await caches.open(CACHE) : undefined;
  const hit = await cache?.match(url);
  if (hit) return new Uint8Array(await hit.arrayBuffer());
  const bytes = await download(url, model.bytes, onProgress);
  try {
    await cache?.put(url, new Response(bytes.slice()));
  } catch (err) {
    // Out of storage, or private browsing: the model works, it's just downloaded again next time.
    console.warn("Couldn't keep the stems model in this browser.", err);
  }
  return bytes;
}

/**
 * Downloads every model in `models` that the browser hasn't kept yet, into
 * Cache Storage, so a split that uses several doesn't stop to download.
 * Where the browser won't keep them, they are downloaded as each is needed.
 */
export async function prefetch(base: string, models: ModelFile[], onProgress?: PartProgress): Promise<void> {
  const cache = "caches" in globalThis ? await caches.open(CACHE).catch(() => undefined) : undefined;
  if (!cache) return;
  for (const [i, model] of models.entries()) {
    const url = new URL(model.file, base).href;
    if (await cache.match(url)) continue;
    const bytes = await download(url, model.bytes, (loaded, total) =>
      onProgress?.(loaded, total, i + 1, models.length),
    );
    try {
      await cache.put(url, new Response(bytes));
    } catch {
      return;
    }
  }
}

/** The list of models on this site. Removes models of older versions from the browser's cache. */
export async function loadManifest(base: string): Promise<StemManifest> {
  const response = await fetch(new URL("model.json", base), { cache: "no-cache" });
  if (!response.ok) throw new Error(`The stems model isn't on this site (HTTP ${response.status}).`);
  const manifest = (await response.json()) as StemManifest;
  try {
    const current = new Set(
      Object.values(manifest.modes).flatMap((m) => m.models.map((f) => new URL(f.file, base).href)),
    );
    const cache = "caches" in globalThis ? await caches.open(CACHE) : undefined;
    for (const old of (await cache?.keys()) ?? []) if (!current.has(old.url)) await cache?.delete(old);
  } catch {
    // Old models stay until next time.
  }
  return manifest;
}

/** Threads for the CPU: all cores, up to 8, when the page is cross-origin isolated (stems.html's service worker); else one. */
export function cpuThreads(): number {
  return globalThis.crossOriginIsolated ? Math.max(1, Math.min(8, navigator.hardwareConcurrency || 1)) : 1;
}

function createSession(bytes: Uint8Array, backend: Backend): Promise<ort.InferenceSession> {
  ort.env.wasm.numThreads = cpuThreads();
  return ort.InferenceSession.create(bytes, {
    executionProviders: [backend === "gpu" ? "webgpu" : "wasm"],
    graphOptimizationLevel: "all",
  });
}

/** True if every value is a number: a graphics driver that miscomputes tends to give NaN or infinity. */
function finite(values: Float32Array): boolean {
  for (let i = 0; i < values.length; i += 7) if (!Number.isFinite(values[i])) return false;
  return true;
}

function runner(info: StemModelInfo, session: ort.InferenceSession): StemModel["run"] {
  const { segment, bins, frames, sources } = info;
  return async (mix, mag) => {
    const out = await session.run({
      mix: new ort.Tensor("float32", mix, [1, 2, segment]),
      mag: new ort.Tensor("float32", mag, [1, 4, bins, frames]),
    });
    const spec = (await out.spec.getData()) as Float32Array;
    const wave = (await out.wave.getData()) as Float32Array;
    if (spec.length !== sources.length * 4 * bins * frames) throw new Error("The model gave an unexpected shape.");
    if (!finite(spec) || !finite(wave)) throw new Error("The model gave invalid numbers.");
    return { spec, wave };
  };
}

/** Downloads (or reads from the cache) and loads a model file, on the graphics card if it can. */
async function open(
  base: string,
  model: ModelFile,
  onProgress?: Progress,
  prefer?: Backend,
): Promise<{ session: ort.InferenceSession; backend: Backend; threads: number }> {
  const bytes = await modelBytes(base, model, onProgress);
  let backend: Backend = prefer ?? ((await hasGpu()) ? "gpu" : "cpu");
  let session: ort.InferenceSession;
  try {
    session = await createSession(bytes, backend);
  } catch (err) {
    if (backend === "cpu") throw err;
    console.warn("The graphics card couldn't load the stems model; using the CPU.", err);
    backend = "cpu";
    session = await createSession(bytes, backend);
  }
  return { session, backend, threads: backend === "cpu" ? cpuThreads() : 0 };
}

/**
 * Downloads (or reads from the cache) and loads one Demucs model of
 * `manifest`. `base` is the absolute URL of the stems folder. If the graphics
 * card can't load it, the CPU does.
 */
export async function loadStemModel(
  base: string,
  manifest: StemManifest,
  model: ModelFile,
  onProgress?: Progress,
  prefer?: Backend,
): Promise<StemModel> {
  const { session, backend, threads } = await open(base, model, onProgress, prefer);
  const { modes: _modes, vocals: _vocals, ...shape } = manifest;
  const info = { ...shape, sources: model.sources };
  return { info, backend, threads, run: runner(info, session), release: () => session.release() };
}

/** The vocals model: a segment's spectrogram in, the mask of each of its bands' frequencies out. */
export interface VocalsModel {
  shape: VocalsShape;
  backend: Backend;
  threads: number;
  release(): Promise<void>;
  /** `spec` is [channel × re/im][bin][frame] for `frames` frames; the mask is [row][frame][re/im]. */
  run(spec: Float32Array, frames: number): Promise<Float32Array>;
}

export async function loadVocalsModel(
  base: string,
  manifest: StemManifest,
  model: ModelFile,
  onProgress?: Progress,
  prefer?: Backend,
): Promise<VocalsModel> {
  const { session, backend, threads } = await open(base, model, onProgress, prefer);
  const shape = { ...manifest.vocals, overlap: model.overlap ?? manifest.vocals.overlap };
  const bins = shape.nfft / 2 + 1;
  const run = async (spec: Float32Array, frames: number) => {
    const out = await session.run({ spec: new ort.Tensor("float32", spec, [1, 4, bins, frames]) });
    const mask = (await out.mask.getData()) as Float32Array;
    if (mask.length !== shape.freqIndices.length * frames * 2) throw new Error("The model gave an unexpected shape.");
    if (!finite(mask)) throw new Error("The model gave invalid numbers.");
    return mask;
  };
  return { shape, backend, threads, run, release: () => session.release() };
}
