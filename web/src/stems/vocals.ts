/**
 * Takes the vocals out of a whole song with the vocals model, the way its own
 * inference does: segments of `shape.segment` samples, one every
 * `segment / overlap`, each faded in and out over a tenth of its length and
 * cross-faded with the next (the song's own start and end aren't faded).
 */

import type { VocalsModel } from "./model";
import type { Checkpoint } from "./resume";
import type { SegmentProgress } from "./separate";

/** The engine's two ends of the vocals model (wasm_stems.rs). */
export interface VocalsSpectral {
  spectrogram(left: Float32Array, right: Float32Array): Float32Array;
  audio(spec: Float32Array, mask: Float32Array, freqIndices: Uint32Array, length: number): Float32Array;
}

/** Share of a segment faded at each end, as the model's own inference (fade_size = chunk_size / 10). */
const FADE = 0.1;

/** Ones, rising linearly over `fade` samples at the start unless `first`, and falling at the end unless `last`. */
function window(length: number, fade: number, first: boolean, last: boolean): Float32Array {
  const w = new Float32Array(length).fill(1);
  for (let i = 0; i < fade; i++) {
    const g = (i + 1) / (fade + 1);
    if (!first) w[i] = g;
    if (!last) w[length - 1 - i] = g;
  }
  return w;
}

/** Samples [start, start + length) of each channel, silent past the song's end. */
function slice(song: Float32Array[], start: number, length: number): Float32Array[] {
  return song.map((ch) => {
    const out = new Float32Array(length);
    out.set(ch.subarray(start, Math.min(ch.length, start + length)));
    return out;
  });
}

/** The vocals of `song` (two channels at the model's rate), `[left, right]`. */
export async function separateVocals(
  model: VocalsModel,
  spectral: VocalsSpectral,
  song: Float32Array[],
  onProgress?: SegmentProgress,
  saved?: Checkpoint,
): Promise<Float32Array[]> {
  const { segment, overlap, hop, freqIndices } = model.shape;
  const total = song[0].length;
  const step = Math.floor(segment / overlap);
  const fade = Math.floor(segment * FADE);
  const frames = Math.floor(segment / hop) + 1;
  const indices = Uint32Array.from(freqIndices);
  const out = [new Float32Array(total), new Float32Array(total)];
  const sumWeight = new Float32Array(total);
  const offsets: number[] = [];
  for (let offset = 0; offset === 0 || offset + segment - step < total; offset += step) offsets.push(offset);
  for (const [n, offset] of offsets.entries()) {
    let audio = await saved?.load(n, 2 * segment);
    const kept = audio !== undefined;
    if (!audio) {
      const [left, right] = slice(song, offset, segment);
      const spec = spectral.spectrogram(left, right);
      audio = spectral.audio(spec, await model.run(spec, frames), indices, segment);
      await saved?.save(n, audio);
    }
    const valid = Math.min(segment, total - offset);
    const w = window(segment, fade, offset === 0, offset + segment >= total);
    for (let i = 0; i < valid; i++) {
      sumWeight[offset + i] += w[i];
      out[0][offset + i] += w[i] * audio[i];
      out[1][offset + i] += w[i] * audio[segment + i];
    }
    onProgress?.(n + 1, offsets.length, kept);
  }
  for (const ch of out) for (let i = 0; i < total; i++) ch[i] /= sumWeight[i] || 1;
  return out;
}
