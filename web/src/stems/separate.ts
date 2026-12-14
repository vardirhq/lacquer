/**
 * Splits a whole song with the stems model, the way Demucs's own
 * `apply_model` does: the song is levelled, cut into 7.8 s segments that
 * overlap by a quarter, each segment is separated, and the results are
 * cross-faded with triangular weights (so a segment's edges, where the model
 * knows least, count least). No random shifts, so the result is repeatable.
 */

import type { StemModel } from "./model";
import type { Checkpoint } from "./resume";

/** How much consecutive segments overlap. Demucs's default. */
const OVERLAP = 0.25;

/** The engine's two ends of the model (wasm_stems.rs). */
export interface Spectral {
  spectrogram(left: Float32Array, right: Float32Array): Float32Array;
  inverse(spec: Float32Array, wave: Float32Array, sources: number): Float32Array;
}

export interface Separation {
  sources: string[];
  /** `stems[source][channel]`, at the model's rate (44.1 kHz). */
  stems: Float32Array[][];
}

/** Segments done and the total; `kept` when the last one came from an earlier, unfinished split. */
export type SegmentProgress = (done: number, total: number, kept: boolean) => void;

function meanAndStd(left: Float32Array, right: Float32Array): { mean: number; std: number } {
  let sum = 0;
  for (let i = 0; i < left.length; i++) sum += (left[i] + right[i]) / 2;
  const mean = sum / left.length;
  let sq = 0;
  for (let i = 0; i < left.length; i++) sq += ((left[i] + right[i]) / 2 - mean) ** 2;
  return { mean, std: Math.sqrt(sq / Math.max(1, left.length - 1)) };
}

/** Rises linearly to 1 at the middle and falls back, as Demucs's transition weight. */
function triangle(length: number): Float32Array {
  const half = Math.floor(length / 2);
  const peak = Math.max(half, length - half);
  const w = new Float32Array(length);
  for (let i = 0; i < length; i++) w[i] = (i < half ? i + 1 : length - i) / peak;
  return w;
}

/** A segment of `length` samples centred on [offset, offset + valid), from the levelled song, silent past its ends. */
function segmentAt(mix: Float32Array[], offset: number, valid: number, length: number): Float32Array {
  const out = new Float32Array(2 * length);
  const start = offset - Math.floor((length - valid) / 2);
  const total = mix[0].length;
  for (let c = 0; c < 2; c++) {
    const from = Math.max(0, start);
    const to = Math.min(total, start + length);
    if (to > from) out.set(mix[c].subarray(from, to), c * length + (from - start));
  }
  return out;
}

/** Separates `left` and `right` (44.1 kHz, the same length). */
export async function separate(
  model: StemModel,
  spectral: Spectral,
  audio: { left: Float32Array; right: Float32Array },
  onProgress?: SegmentProgress,
  saved?: Checkpoint,
): Promise<Separation> {
  const total = audio.left.length;
  const { mean, std } = meanAndStd(audio.left, audio.right);
  const scale = std > 1e-8 ? std : 1;
  // Levelled in place, to save memory, and put back as it was at the end, so a failed run can be retried.
  const mix = [audio.left, audio.right];
  for (const ch of mix) for (let i = 0; i < total; i++) ch[i] = (ch[i] - mean) / scale;
  try {
    return await separateLevelled({ model, spectral, mix, onProgress, saved }, { mean, scale });
  } finally {
    for (const ch of mix) for (let i = 0; i < total; i++) ch[i] = ch[i] * scale + mean;
  }
}

interface Job {
  model: StemModel;
  spectral: Spectral;
  mix: Float32Array[];
  onProgress?: SegmentProgress;
  saved?: Checkpoint;
}

/** One segment's output, kept from an earlier split or run now (and kept). */
async function segmentOut(job: Job, n: number, input: Float32Array): Promise<{ out: Float32Array; kept: boolean }> {
  const { model, spectral, saved } = job;
  const { sources, segment } = model.info;
  const kept = await saved?.load(n, sources.length * 2 * segment);
  if (kept) return { out: kept, kept: true };
  const mag = spectral.spectrogram(input.subarray(0, segment), input.subarray(segment));
  const { spec, wave } = await model.run(input, mag);
  const out = spectral.inverse(spec, wave, sources.length);
  await saved?.save(n, out);
  return { out, kept: false };
}

async function separateLevelled(job: Job, level: { mean: number; scale: number }): Promise<Separation> {
  const { model, mix, onProgress } = job;
  const { sources, segment } = model.info;
  const total = mix[0].length;
  const { mean, scale } = level;
  const stems = sources.map(() => [new Float32Array(total), new Float32Array(total)]);
  const sumWeight = new Float32Array(total);
  const weight = triangle(segment);
  const stride = Math.floor((1 - OVERLAP) * segment);
  const offsets: number[] = [];
  for (let offset = 0; offset < total; offset += stride) offsets.push(offset);
  for (const [n, offset] of offsets.entries()) {
    const valid = Math.min(segment, total - offset);
    const { out, kept } = await segmentOut(job, n, segmentAt(mix, offset, valid, segment));
    // Keep the middle `valid` samples, as Demucs's center_trim.
    const trim = Math.floor((segment - valid) / 2);
    addWeighted({ stems, sumWeight, out, weight, offset, valid, trim, segment });
    onProgress?.(n + 1, offsets.length, kept);
  }
  for (const source of stems) {
    for (const ch of source) for (let i = 0; i < total; i++) ch[i] = (ch[i] / sumWeight[i]) * scale + mean;
  }
  return { sources, stems };
}

interface Accumulate {
  stems: Float32Array[][];
  sumWeight: Float32Array;
  /** One segment's output, `[source][channel][sample]`. */
  out: Float32Array;
  weight: Float32Array;
  offset: number;
  valid: number;
  trim: number;
  segment: number;
}

function addWeighted(a: Accumulate): void {
  for (let i = 0; i < a.valid; i++) a.sumWeight[a.offset + i] += a.weight[i];
  for (const [s, source] of a.stems.entries()) {
    for (const [c, ch] of source.entries()) {
      const base = (s * 2 + c) * a.segment + a.trim;
      for (let i = 0; i < a.valid; i++) ch[a.offset + i] += a.weight[i] * a.out[base + i];
    }
  }
}
