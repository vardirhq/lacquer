/**
 * Lines up two versions of the same track in time. Mastering services can
 * add or trim a little silence, and switching between versions that are a
 * few milliseconds apart makes the beat jump, which gives them away.
 *
 * Both versions are reduced to an onset curve (how fast the level rises, in
 * 2 ms steps), and the lag where those curves match best is the offset.
 * EQ and compression change levels, but not where the hits are. That finds
 * the offset to within a step or two; when both versions share a sample rate,
 * the waveforms are then compared sample by sample around it.
 */

/** Resolution of the onset curves, in seconds. */
const HOP_S = 0.002;
/** Only the first part of each track is compared. */
const ANALYSE_S = 60;
/** Largest offset searched for, either way, in seconds. */
export const MAX_OFFSET_S = 1;
/** Length of the passage compared sample by sample, in seconds. */
const FINE_WINDOW_S = 3;
/** How far either side of the onset estimate the fine search looks, in seconds. */
const FINE_RANGE_S = 0.012;

export interface Stereo {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
}

/** Rises in level per 2 ms step, from the start of the track. */
function onsets({ left, right, sampleRate }: Stereo): Float32Array {
  const hop = Math.max(1, Math.round(HOP_S * sampleRate));
  const steps = Math.min(Math.floor(left.length / hop), Math.round(ANALYSE_S / HOP_S));
  const level = new Float32Array(steps);
  for (let s = 0; s < steps; s++) {
    let sum = 0;
    for (let i = s * hop; i < (s + 1) * hop; i++) sum += Math.abs(left[i]) + Math.abs(right[i]);
    level[s] = Math.log10(1e-6 + sum / hop);
  }
  const rise = new Float32Array(steps);
  for (let s = 1; s < steps; s++) rise[s] = Math.max(0, level[s] - level[s - 1]);
  return rise;
}

/** Correlation of `a` with `b` shifted by `lag` steps, normalised by the overlap. */
function correlation(a: Float32Array, b: Float32Array, lag: number): number {
  const start = Math.max(0, -lag);
  const end = Math.min(a.length, b.length - lag);
  let sum = 0;
  for (let i = start; i < end; i++) sum += a[i] * b[i + lag];
  return end > start ? sum / (end - start) : 0;
}

/**
 * How many seconds later `other` is than `reference`: the moment at time t
 * in the reference is at t + offset in the other version.
 */
export function offsetSeconds(reference: Stereo, other: Stereo): number {
  const a = onsets(reference);
  const b = onsets(other);
  const maxLag = Math.round(MAX_OFFSET_S / HOP_S);
  let best = 0;
  let bestScore = -Infinity;
  for (let lag = -maxLag; lag <= maxLag; lag++) {
    const score = correlation(a, b, lag);
    if (score > bestScore) [best, bestScore] = [lag, score];
  }
  const coarse = best * HOP_S;
  return reference.sampleRate === other.sampleRate ? refine(reference, other, coarse) : coarse;
}

/** Mono sum of a passage, or nothing if it runs off either end. */
function mono({ left, right }: Stereo, start: number, length: number): Float32Array | undefined {
  if (start < 0 || start + length > left.length) return undefined;
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) out[i] = left[start + i] + right[start + i];
  return out;
}

/** Start of the loudest passage in the analysed part of the reference, in samples. */
function loudestStart(reference: Stereo, length: number): number {
  const { left, sampleRate } = reference;
  const limit = Math.min(left.length, ANALYSE_S * sampleRate) - length;
  let best = 0;
  let bestEnergy = -1;
  for (let start = 0; start <= limit; start += sampleRate) {
    let energy = 0;
    for (let i = start; i < start + length; i += 16) energy += left[i] * left[i];
    if (energy > bestEnergy) [best, bestEnergy] = [start, energy];
  }
  return best;
}

/** Sharpens a coarse offset by matching the waveforms sample by sample. */
function refine(reference: Stereo, other: Stereo, coarse: number): number {
  const rate = reference.sampleRate;
  const length = Math.round(FINE_WINDOW_S * rate);
  const start = loudestStart(reference, length);
  const a = mono(reference, start, length);
  const range = Math.round(FINE_RANGE_S * rate);
  const centre = start + Math.round(coarse * rate);
  const b = mono(other, centre - range, length + 2 * range);
  if (!a || !b) return coarse;
  let best = 0;
  let bestScore = -Infinity;
  for (let lag = 0; lag <= 2 * range; lag++) {
    let sum = 0;
    for (let i = 0; i < length; i++) sum += a[i] * b[i + lag];
    if (sum > bestScore) [best, bestScore] = [lag, sum];
  }
  return (centre - range + best - start) / rate;
}
