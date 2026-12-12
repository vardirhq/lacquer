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
  if (cache) {
    for (const old of await cache.keys()) if (old.url !== url) await cache.delete(old);
    await cache.put(url, new Response(bytes.slice()));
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

/** Downloads (or reads from the cache) and loads the model. `base` is the absolute URL of the stems folder. */
export async function loadStemModel(base: string, onProgress?: Progress, prefer?: Backend): Promise<StemModel> {
  const response = await fetch(new URL("model.json", base), { cache: "no-cache" });
  if (!response.ok) throw new Error(`The stems model isn't on this site (HTTP ${response.status}).`);
  const info = (await response.json()) as StemModelInfo;
  const bytes = await modelBytes(base, info, onProgress);
  const backend: Backend = prefer ?? ((await hasGpu()) ? "gpu" : "cpu");
  // Threads need a cross-origin isolated page, which GitHub Pages can't give.
  ort.env.wasm.numThreads = globalThis.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency) : 1;
  const session = await ort.InferenceSession.create(bytes, {
    executionProviders: [backend === "gpu" ? "webgpu" : "wasm"],
    graphOptimizationLevel: "all",
  });
  const { segment, bins, frames, sources } = info;
  const run = async (mix: Float32Array, mag: Float32Array): Promise<SegmentOut> => {
    const out = await session.run({
      mix: new ort.Tensor("float32", mix, [1, 2, segment]),
      mag: new ort.Tensor("float32", mag, [1, 4, bins, frames]),
    });
    const spec = (await out.spec.getData()) as Float32Array;
    const wave = (await out.wave.getData()) as Float32Array;
    if (spec.length !== sources.length * 4 * bins * frames) throw new Error("The model gave an unexpected shape.");
    return { spec, wave };
  };
  return { info, backend, run };
}
