/** How to split: four stems, four at the best quality, or six. The choice is remembered between visits. */

import { $, all } from "../../lib/dom";
import type { StemMode } from "../../stems/model";

const KEY = "lacquer.stems.mode";
const MODES: StemMode[] = ["standard", "best", "six"];
/** Short names, for the list of kept splits. */
export const MODE_NAMES: Record<StemMode, string> = { standard: "4 stems", best: "4 stems, best", six: "6 stems" };
export const MODE_STEMS: Record<StemMode, number> = { standard: 4, best: 4, six: 6 };

function stored(): StemMode {
  try {
    const value = localStorage.getItem(KEY) as StemMode | null;
    return value && MODES.includes(value) ? value : "standard";
  } catch {
    return "standard";
  }
}

let mode = stored();

export const stemMode = () => mode;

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
