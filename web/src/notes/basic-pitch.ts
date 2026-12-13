/**
 * Basic Pitch (Spotify's audio-to-notes model, Apache-2.0) around the model
 * itself: cutting the audio into the model's 2 s windows, joining its
 * outputs back into one timeline, and turning them into notes. A port of
 * basic_pitch/inference.py and note_creation.py (version 0.4.0) with its
 * default settings, checked against them note for note. Pitch bends are left out.
 *
 * The model gives, for every frame of 256 samples at 22.05 kHz and every piano
 * key, how likely a note is sounding ("frames") and how likely one starts
 * ("onsets"). Matrices here are flat, frame by frame: `m[frame * KEYS + key]`.
 */

/** The model's sample rate. */
export const MODEL_RATE = 22_050;
/** Samples per frame. */
const HOP = 256;
/** Samples in one window the model takes: 2 s, less one frame. */
export const WINDOW = MODEL_RATE * 2 - HOP;
/** Frames the model gives per window. */
export const WINDOW_FRAMES = 172;
/** Frames shared by consecutive windows; half is dropped from each side. */
const OVERLAP_FRAMES = 30;
const WINDOW_STEP = WINDOW - OVERLAP_FRAMES * HOP;
/** Frames per second, as Basic Pitch counts them (rounded down). */
const FPS = Math.floor(MODEL_RATE / HOP);
/** Piano keys, from A0 (MIDI 21). */
export const KEYS = 88;
const LOWEST = 21;

/** Basic Pitch's defaults: an onset counts from 0.5, a note lasts while its frames stay above 0.3. */
const ONSET_THRESHOLD = 0.5;
const FRAME_THRESHOLD = 0.3;
/** Notes must be longer than this many frames: 127.7 ms. */
const MIN_NOTE_FRAMES = Math.round((127.7 / 1000) * (MODEL_RATE / HOP));
/** A note ends after this many frames in a row below the threshold. */
const ENERGY_TOLERANCE = 11;
/** Onsets are also inferred from a rise over this many frames. */
const ONSET_DIFFS = 2;
/** Basic Pitch's correction for each window's frames running slightly long (its "magic number"). */
const WINDOW_DRIFT = (HOP / MODEL_RATE) * (WINDOW_FRAMES - WINDOW / HOP) + 0.0018;

/** A found note, in seconds. `velocity` is 1–127. */
export interface FoundNote {
  pitch: number;
  start: number;
  length: number;
  velocity: number;
}

/** How many windows `samples` (mono, at MODEL_RATE) make. */
export const windowCount = (samples: number) => Math.ceil((samples + (OVERLAP_FRAMES * HOP) / 2) / WINDOW_STEP);

/** Window `i` of `audio`: the audio after half an overlap of silence, zero-padded at the end. */
export function windowAt(audio: Float32Array, i: number): Float32Array {
  const out = new Float32Array(WINDOW);
  const start = i * WINDOW_STEP - (OVERLAP_FRAMES * HOP) / 2;
  const from = Math.max(0, start);
  const to = Math.min(audio.length, start + WINDOW);
  if (to > from) out.set(audio.subarray(from, to), from - start);
  return out;
}

/** Joins each window's output (`[frame][key]`, `bins` per frame), dropping the overlaps, trimmed to the song. */
export function unwrap(outputs: Float32Array[], bins: number, samples: number): Float32Array {
  const keep = WINDOW_FRAMES - OVERLAP_FRAMES;
  const frames = Math.min(Math.floor((samples * FPS) / MODEL_RATE), outputs.length * keep);
  const out = new Float32Array(frames * bins);
  for (const [w, o] of outputs.entries()) {
    const at = w * keep;
    if (at >= frames) break;
    const n = Math.min(keep, frames - at);
    out.set(o.subarray((OVERLAP_FRAMES / 2) * bins, (OVERLAP_FRAMES / 2 + n) * bins), at * bins);
  }
  return out;
}

/** The onsets, raised where the frames rise sharply (Basic Pitch's `get_infered_onsets`). */
function inferOnsets(onsets: Float32Array, frames: Float32Array, n: number): Float32Array {
  const diff = new Float32Array(frames.length);
  let maxDiff = 0;
  let maxOnset = 0;
  for (const v of onsets) maxOnset = Math.max(maxOnset, v);
  for (let f = ONSET_DIFFS; f < n; f++) {
    for (let k = 0; k < KEYS; k++) {
      let d = Infinity;
      for (let s = 1; s <= ONSET_DIFFS; s++) d = Math.min(d, frames[f * KEYS + k] - frames[(f - s) * KEYS + k]);
      diff[f * KEYS + k] = Math.max(0, d);
      maxDiff = Math.max(maxDiff, diff[f * KEYS + k]);
    }
  }
  const out = new Float32Array(onsets.length);
  for (let i = 0; i < out.length; i++) out[i] = Math.max(onsets[i], maxDiff > 0 ? (maxOnset * diff[i]) / maxDiff : 0);
  return out;
}

interface Event {
  from: number;
  to: number;
  key: number;
}

/** Clears a run of frames at `key` and the keys either side, so a note's neighbours aren't found again. */
function clear(energy: Float32Array, from: number, to: number, key: number): void {
  for (let f = from; f < to; f++) {
    for (let k = Math.max(0, key - 1); k <= Math.min(KEYS - 1, key + 1); k++) energy[f * KEYS + k] = 0;
  }
}

/** Notes that start at an onset peak and last while the frames stay up, latest first, as Basic Pitch walks them. */
function fromOnsets(onsets: Float32Array, energy: Float32Array, n: number): Event[] {
  const events: Event[] = [];
  for (let f = n - 2; f >= 1; f--) {
    for (let k = KEYS - 1; k >= 0; k--) {
      const v = onsets[f * KEYS + k];
      if (v < ONSET_THRESHOLD || v <= onsets[(f - 1) * KEYS + k] || v <= onsets[(f + 1) * KEYS + k]) continue;
      let i = f + 1;
      let below = 0;
      for (; i < n - 1 && below < ENERGY_TOLERANCE; i++) below = energy[i * KEYS + k] < FRAME_THRESHOLD ? below + 1 : 0;
      i -= below;
      if (i - f <= MIN_NOTE_FRAMES) continue;
      clear(energy, f, i, k);
      events.push({ from: f, to: i, key: k });
    }
  }
  return events;
}

/** Walks from `mid` at `key` in direction `dir` while the energy holds, clearing as it goes; returns the last frame kept. */
function walk(energy: Float32Array, n: number, mid: number, key: number, dir: 1 | -1): number {
  let i = mid + dir;
  let below = 0;
  while ((dir > 0 ? i < n - 1 : i > 0) && below < ENERGY_TOLERANCE) {
    below = energy[i * KEYS + key] < FRAME_THRESHOLD ? below + 1 : 0;
    clear(energy, i, i + 1, key);
    i += dir;
  }
  return i - dir * (1 + below);
}

/**
 * Basic Pitch's "melodia trick": notes with no clear onset, grown out from
 * the strongest frame left, then the next, while any frame is above the
 * threshold. Cells only ever drop to 0, so going through them strongest first
 * is the same as looking for the strongest each time.
 */
function fromFrames(energy: Float32Array, n: number): Event[] {
  const cells: number[] = [];
  for (let i = 0; i < n * KEYS; i++) if (energy[i] > FRAME_THRESHOLD) cells.push(i);
  const value = energy.slice();
  cells.sort((a, b) => value[b] - value[a] || a - b);
  const events: Event[] = [];
  for (const cell of cells) {
    if (energy[cell] <= FRAME_THRESHOLD) continue;
    const mid = Math.floor(cell / KEYS);
    const key = cell % KEYS;
    energy[cell] = 0;
    const to = walk(energy, n, mid, key, 1);
    const from = walk(energy, n, mid, key, -1);
    if (to - from > MIN_NOTE_FRAMES) events.push({ from, to, key });
  }
  return events;
}

/** The time of frame `f`, in seconds. */
const frameTime = (f: number) => (f * HOP) / MODEL_RATE - WINDOW_DRIFT * Math.floor(f / WINDOW_FRAMES);

/** The notes in the model's joined output: `frames` and `onsets` are `[frame][key]`. */
export function notesFrom(frames: Float32Array, onsets: Float32Array): FoundNote[] {
  const n = frames.length / KEYS;
  const energy = frames.slice();
  const events = [...fromOnsets(inferOnsets(onsets, frames, n), energy, n), ...fromFrames(energy, n)];
  return events.map(({ from, to, key }) => {
    let sum = 0;
    for (let f = from; f < to; f++) sum += frames[f * KEYS + key];
    const start = frameTime(from);
    return {
      pitch: key + LOWEST,
      start,
      length: frameTime(to) - start,
      velocity: Math.max(1, Math.min(127, Math.round((127 * sum) / Math.max(1, to - from)))),
    };
  });
}
