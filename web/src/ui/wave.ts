/** Waveforms: level bars in a dim layer and a lit layer clipped to progress. */

import { levels, type Stereo } from "../lib/audio";
import { all, replay } from "../lib/dom";

/** Horizontal padding inside a waveform, in px (matches the CSS). */
const INSET = 16;
const BAR_PITCH = 5;
const MIN_BARS = 40;
const MAX_BARS = 200;

/**
 * Draws level bars, scaled by `gain`. If the bar count is unchanged the bars glide to their
 * new heights (a CSS transition); otherwise they grow in from the centre.
 */
export function drawWave(wave: HTMLElement, data: Stereo, gain = 1): void {
  const width = wave.clientWidth || 800;
  const count = Math.max(MIN_BARS, Math.min(MAX_BARS, Math.floor((width - 2 * INSET) / BAR_PITCH)));
  const heights = levels(data, count).map((p) => `${Math.max(2, Math.min(1, p * gain) * 88).toFixed(1)}%`);
  for (const layer of all(".wave-bars", wave)) {
    if (layer.children.length === count) {
      [...layer.children].forEach((bar, i) => ((bar as HTMLElement).style.height = heights[i]));
      continue;
    }
    layer.replaceChildren(
      ...heights.map((h, i) => {
        const bar = document.createElement("span");
        bar.style.height = h;
        bar.style.setProperty("--i", String(i / count));
        return bar;
      }),
    );
    replay(layer, "grow");
  }
}

/** Lights the waveform up to `fraction` and moves the playhead or scan edge. */
export function setWaveProgress(wave: HTMLElement, fraction: number): void {
  const f = Math.max(0, Math.min(1, fraction));
  wave.querySelector<HTMLElement>(".wave-lit")!.style.clipPath = `inset(0 ${(100 - f * 100).toFixed(2)}% 0 0)`;
  const at = `calc(${INSET}px + (100% - ${2 * INSET}px) * ${f.toFixed(4)})`;
  for (const marker of all(".playhead, .wave-edge", wave)) marker.style.left = at;
}

/** Seek position (0–1) for a pointer at `clientX` over the waveform. */
export function fractionAt(wave: HTMLElement, clientX: number): number {
  const rect = wave.getBoundingClientRect();
  return (clientX - rect.left - INSET) / (rect.width - 2 * INSET);
}
