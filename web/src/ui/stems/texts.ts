/** Plain lines for the Stems page: where it splits, how fast that was, and whether memory looks short. */

import { STEMS_RATE } from "../../engine/stems";
import { num } from "../../lib/format";
import type { Backend } from "../../stems/model";

/**
 * Float channels of the song's length alive at the peak, beyond the stems: the song three times while resampling.
 * Each stereo stem adds six: at the model's rate, at the song's, and the page's copy.
 */
const SONG_BUFFERS = 6;
const BUFFERS_PER_STEM = 6;
/**
 * The model and ONNX Runtime's working memory, in GB: Chromium's peak while splitting a 1-minute song on the CPU,
 * less the song's own buffers. One 7.8 s segment alone takes about 2.4 GB.
 */
const MODEL_GB = 3.3;
/** Warn when a split needs more than this share of the device's memory. */
const MEMORY_SHARE = 0.5;

export const whereText = (backend: Backend, threads: number) =>
  backend === "gpu" ? "on the graphics card" : `on the processor (${threads} thread${threads === 1 ? "" : "s"})`;

/** How long the split took against the song's length, so a slow or fast machine shows as such. */
export function speedText(seconds: number, duration: number): string {
  const ratio = seconds / Math.max(duration, 1e-6);
  return ratio >= 1 ? `${num(ratio)}× the song's length` : `${num(1 / ratio)}× faster than playing it`;
}

/**
 * A plain warning when a song looks long for this device's memory, split
 * into `stems` stems. Only Chromium browsers say how much memory there is
 * (and at most 8 GB).
 */
export function memoryNote(seconds: number, rate: number, stems: number): string | undefined {
  const gb = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  const buffers = SONG_BUFFERS + BUFFERS_PER_STEM * stems;
  const need = (seconds * Math.max(rate, STEMS_RATE) * 4 * buffers) / 1e9 + MODEL_GB;
  if (!gb || need < gb * MEMORY_SHARE) return undefined;
  return (
    `This song needs about ${num(need)} GB of memory and this device has about ${gb} GB. ` +
    "If the split stops, try a shorter part of the song."
  );
}
