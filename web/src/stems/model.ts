/**
 * The stem separation model: Demucs v4 (htdemucs), exported by
 * scripts/stems/export.py. It is fetched from this site once (about 88 MB),
 * kept in the browser's Cache Storage, and run with ONNX Runtime on the
 * graphics card (WebGPU) or, where there is none, on the CPU. Nothing is
 * uploaded. One run separates one segment of 7.8 s; the caller computes the
 * spectrogram going in and the inverse coming out.
 */

import * as ort from "onnxruntime-web/webgpu";

/** model.json, written next to the model by the export script. */
export interface StemModelInfo {
  file: string;
  bytes: number;
  sources: string[];
  sampleRate: number;
  /** Samples per channel in one segment. */
  segment: number;
  nfft: number;
  hop: number;
  bins: number;
  frames: number;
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

const CACHE = "lacquer-stems";

async function download(url: string, total: number, onProgress?: Progress): Promise<Uint8Array> {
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

/** The model's bytes, from Cache Storage when it was downloaded before. Older versions are removed. */
async function modelBytes(base: string, info: StemModelInfo, onProgress?: Progress): Promise<Uint8Array> {
  const url = new URL(info.file, base).href;
  const cache = "caches" in globalThis ? await caches.open(CACHE) : undefined;
  const hit = await cache?.match(url);
  if (hit) return new Uint8Array(await hit.arrayBuffer());
  const bytes = await download(url, info.bytes, onProgress);
  try {
    if (cache) {
      for (const old of await cache.keys()) if (old.url !== url) await cache.delete(old);
      await cache.put(url, new Response(bytes.slice()));
    }
  } catch (err) {
    // Out of storage, or private browsing: the model works, it's just downloaded again next time.
    console.warn("Couldn't keep the stems model in this browser.", err);
  }
  return bytes;
}

async function hasGpu(): Promise<boolean> {
  const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
  if (!gpu) return false;
  try {
    return (await gpu.requestAdapter()) !== null;
  } catch {
    return false;
  }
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

/**
 * Downloads (or reads from the cache) and loads the model. `base` is the
 * absolute URL of the stems folder. If the graphics card can't load it, the
 * CPU does.
 */
export async function loadStemModel(base: string, onProgress?: Progress, prefer?: Backend): Promise<StemModel> {
  const response = await fetch(new URL("model.json", base), { cache: "no-cache" });
  if (!response.ok) throw new Error(`The stems model isn't on this site (HTTP ${response.status}).`);
  const info = (await response.json()) as StemModelInfo;
  const bytes = await modelBytes(base, info, onProgress);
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
  const threads = backend === "cpu" ? cpuThreads() : 0;
  return { info, backend, threads, run: runner(info, session), release: () => session.release() };
}
