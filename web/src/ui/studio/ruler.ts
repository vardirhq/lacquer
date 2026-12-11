/** The ruler in bars and beats, the beat grid behind the lanes, and the cycle range above the ruler. */

import { $ } from "../../lib/dom";
import { secondsPerBar, secondsPerBeat } from "../../studio/model";
import { studio } from "../../studio/state";

/** Label every this many bars, the fewest that leave this much room per label, in px. */
const BAR_STEPS = [1, 2, 4, 8, 16, 32, 64];
const MIN_LABEL_PX = 44;
/** Draw beat lines only when beats are at least this far apart, in px. */
const MIN_BEAT_PX = 10;
/** Snap to bars instead of beats when beats are closer than this, in px. */
const MIN_SNAP_PX = 6;

function tick(x: number, text: string, beat = false): HTMLElement {
  const t = document.createElement("span");
  t.className = beat ? "tick beat" : "tick";
  t.style.left = `${x}px`;
  t.textContent = text;
  return t;
}

/** Draws the ruler for `seconds` of timeline, and sets the lanes' grid to match. */
export function drawRuler(seconds: number): void {
  const p = studio.project;
  const pps = studio.pxPerSecond;
  const barPx = secondsPerBar(p) * pps;
  const beatPx = secondsPerBeat(p) * pps;
  const every = BAR_STEPS.find((n) => n * barPx >= MIN_LABEL_PX) ?? BAR_STEPS[BAR_STEPS.length - 1];
  const ticks: HTMLElement[] = [];
  const bars = Math.ceil(seconds / secondsPerBar(p));
  for (let bar = 0; bar <= bars; bar += every) ticks.push(tick(bar * barPx, String(bar + 1)));
  if (every === 1 && beatPx >= MIN_BEAT_PX) {
    for (let b = 0; b < bars * p.beatsPerBar; b++) if (b % p.beatsPerBar) ticks.push(tick(b * beatPx, "", true));
  }
  $("ruler").style.width = `${seconds * pps}px`;
  $("ticks").replaceChildren(...ticks);
  const inner = $("arrange-inner").style;
  inner.setProperty("--bar-px", `${barPx * (every === 1 ? 1 : every)}px`);
  inner.setProperty("--beat-px", `${beatPx >= MIN_BEAT_PX && every === 1 ? beatPx : barPx * every}px`);
  drawCycle();
}

/** Places the cycle range on the ruler, and shows whether cycle is on. */
export function drawCycle(): void {
  const { cycle } = studio.project;
  const region = $("cycle-region");
  region.style.left = `${cycle.start * studio.pxPerSecond}px`;
  region.style.width = `${(cycle.end - cycle.start) * studio.pxPerSecond}px`;
  region.classList.toggle("on", cycle.on);
  $("cycle").setAttribute("aria-pressed", String(cycle.on));
}

/** Rounds a time to the nearest beat (or bar, when beats are too close to aim at), if snap is on and `free` isn't. */
export function snap(seconds: number, free = false): number {
  const p = studio.project;
  if (free || !p.snap) return Math.max(0, seconds);
  const beat = secondsPerBeat(p);
  const grid = beat * studio.pxPerSecond >= MIN_SNAP_PX ? beat : secondsPerBar(p);
  return Math.max(0, Math.round(seconds / grid) * grid);
}
