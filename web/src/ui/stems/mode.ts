/**
 * How to split: automatically (the six-stem model, keeping guitar and piano
 * only when the song has them), four stems, or the best: a vocals model takes
 * out the vocals first, then the six-stem model splits the rest. The
 * choice is remembered between visits.
 */

import { $, all } from "../../lib/dom";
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

let mode = stored();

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
}

export function initMode(): void {
  $("stem-mode").addEventListener("click", (e) => {
    const value = (e.target as HTMLElement).closest<HTMLElement>(".chip")?.dataset.value as StemMode | undefined;
    if (!value || !MODES.includes(value)) return;
    mode = value;
    try {
      localStorage.setItem(KEY, mode);
    } catch {
      // Not kept for next time; this visit still uses it.
    }
    showMode();
  });
  showMode();
}
