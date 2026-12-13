/// <reference lib="webworker" />
/**
 * Converts a decoded track off the main thread: to a new sample rate with
 * the engine's fine resampler, then to a WAV or FLAC file.
 */

import init, { flac_encode, stems_resample } from "../wasm/engine.js";
import { type SampleFormat, toInts, wavBytes } from "../lib/encode";

export interface ConvertJob {
  id: number;
  channels: Float32Array[];
  inRate: number;
  outRate: number;
  container: "wav" | "flac";
  format: SampleFormat;
}

export type ConvertReply = { id: number; bytes: ArrayBuffer } | { id: number; error: string };

const ready = init();

function convert(job: ConvertJob): ArrayBuffer {
  const channels =
    job.inRate === job.outRate ? job.channels : job.channels.map((c) => stems_resample(c, job.inRate, job.outRate));
  if (job.container === "wav") return wavBytes(channels, job.outRate, job.format);
  if (job.format === "32f") throw new Error("FLAC is written at 16 or 24 bits.");
  const [left, right] = toInts(channels, Number(job.format) as 16 | 24);
  const bytes = flac_encode(left, right ?? new Int32Array(0), job.outRate, Number(job.format));
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

self.addEventListener("message", async (e: MessageEvent<ConvertJob>) => {
  const { id } = e.data;
  try {
    await ready;
    const bytes = convert(e.data);
    self.postMessage({ id, bytes } satisfies ConvertReply, [bytes]);
  } catch (err) {
    self.postMessage({ id, error: err instanceof Error ? err.message : String(err) } satisfies ConvertReply, []);
  }
});
