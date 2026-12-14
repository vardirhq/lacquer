/**
 * How to split: automatically (the six-stem model, keeping guitar and piano
 * only when the song has them), four stems, or the best: a vocals model takes
 * out the vocals first, then the six-stem model splits the rest. The
 * choice is remembered between visits.
 */

import { $, all } from "../../lib/dom";
import { hasGpu } from "../../lib/gpu";
import { lower } from "../../lib/format";
import type { StemMode } from "../../stems/model";
import { OPTIONAL } from "../../stems/presence";

const KEY = "lacquer.stems.mode";
const MODES: StemMode[] = ["six", "standard", "best"];
/** Short names, for the list of kept splits. */
export const MODE_NAMES: Record<StemMode, string> = { standard: "4 stems", best: "Best", six: "Automatic" };
export const MODE_STEMS: Record<StemMode, number> = { standard: 4, best: 6, six: 6 };

function stored(): StemMode {
  try {
    const value = localStorage.getItem(KEY) as StemMode | null;
    return value && MODES.includes(value) ? value : "six";
  } catch {
    return "six";
  }
}

/**
 * Best's time on a processor, against the song's length, with the 8-bit vocals model it uses there: measured on 4
 * threads of a desktop CPU, on a 41 s song. Automatic takes about 2×.
 */
const BEST_CPU_RATIO = 6;
/** The song length the note works the time out for, in minutes. */
const EXAMPLE_MINUTES = 3;

let mode = stored();
let gpu: boolean | undefined;

export const stemMode = () => mode;

const NAMES: Record<string, string> = { guitar: "guitar", piano: "piano" };

/** What a split found, in a few words: "5 stems: found guitar, no piano", or the mode's name. */
export function foundText(how: StemMode, sources: string[]): string {
  if (how === "standard") return MODE_NAMES[how];
  const found = OPTIONAL.filter((s) => sources.includes(s)).map((s) => NAMES[s]);
  const missing = OPTIONAL.filter((s) => !sources.includes(s)).map((s) => NAMES[s]);
  const what = [found.length ? `found ${found.join(" and ")}` : "", missing.length ? `no ${missing.join(" or ")}` : ""];
  const stems = `${sources.length} stems: ${what.filter(Boolean).join(", ")}`;
  return how === "best" ? `Best, ${lower(stems)}` : stems;
}

function showMode(): void {
  for (const chip of all("#stem-mode .chip")) chip.setAttribute("aria-pressed", String(chip.dataset.value === mode));
  const note = $("mode-note");
  note.hidden = mode !== "best" || gpu !== false;
  note.textContent =
    "This browser has no graphics card, so Best uses a lighter vocals model, about as clean. " +
    `It takes about ${BEST_CPU_RATIO}× the song's length on a computer ` +
    `(${BEST_CPU_RATIO * EXAMPLE_MINUTES} minutes for a ${EXAMPLE_MINUTES}-minute song) and longer on a phone. ` +
    "Automatic takes about 2×.";
}

/** Chooses how to split, and remembers it. */
export function setStemMode(value: StemMode): void {
  mode = value;
  try {
    localStorage.setItem(KEY, mode);
  } catch {
    // Not kept for next time; this visit still uses it.
  }
  showMode();
}

export function initMode(): void {
  $("stem-mode").addEventListener("click", (e) => {
    const value = (e.target as HTMLElement).closest<HTMLElement>(".chip")?.dataset.value as StemMode | undefined;
    if (value && MODES.includes(value)) setStemMode(value);
  });
  showMode();
  void hasGpu().then((found) => {
    gpu = found;
    showMode();
  });
}
