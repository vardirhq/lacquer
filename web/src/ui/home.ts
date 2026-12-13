/** The home page: the drop well that hands a file to a tool, the recent list and the tile previews. */

import { $ } from "../lib/dom";
import { initFileInput } from "../lib/drop";
import { HANDOFF_PARAM, handOff } from "../lib/handoff";
import { forgetRecent, recentItems } from "../lib/recent";

/** Bar heights for the Master tile's preview, in % (a made-up waveform). */
const BARS = [38, 55, 70, 48, 82, 64, 90, 58, 44, 76, 60, 86, 52, 68, 92, 74, 50, 66, 80, 57, 46, 72, 62, 40];

let chosen: File | undefined;

function choose(file: File): void {
  chosen = file;
  $("chosen-name").textContent = file.name;
  $("drop-error").hidden = true;
  for (const id of ["well-empty", "well-actions-empty"]) $(id).hidden = true;
  for (const id of ["well-chosen", "well-actions-chosen"]) $(id).hidden = false;
  $("well-actions-chosen").querySelector<HTMLElement>("button")?.focus();
}

async function open(page: string): Promise<void> {
  if (!chosen) return;
  try {
    await handOff(chosen);
    location.href = `./${page}?${HANDOFF_PARAM}=home`;
  } catch {
    const error = $("drop-error");
    error.textContent = `This browser wouldn't keep the file for the next page. Open the tool and choose “${chosen.name}” there.`;
    error.hidden = false;
  }
}

function initWell(): void {
  initFileInput({ choose: "choose", input: "file", overlay: "drag-overlay" }, choose);
  $("choose-other").addEventListener("click", () => $<HTMLInputElement>("file").click());
  for (const button of $("well-actions-chosen").querySelectorAll<HTMLElement>("[data-open]")) {
    button.addEventListener("click", () => void open(button.dataset.open!));
  }
}

function showRecent(): void {
  const items = recentItems();
  $("recent").hidden = items.length === 0;
  $("recent-list").replaceChildren(
    ...items.map((item) => {
      const li = document.createElement("li");
      const name = document.createElement("span");
      name.className = "recent-name";
      name.textContent = item.name;
      name.title = item.name;
      const detail = document.createElement("span");
      detail.className = "recent-detail";
      detail.textContent = item.detail;
      li.append(name, detail);
      return li;
    }),
  );
}

function drawBars(): void {
  $("preview-bars").replaceChildren(
    ...BARS.map((h, i) => {
      const bar = document.createElement("span");
      bar.style.height = `${h}%`;
      bar.style.background = i < BARS.length / 2 ? "var(--original)" : "var(--master)";
      return bar;
    }),
  );
}

/** The Stems tile's preview: four stems, each a row of bars, in turn gold and orange. */
function drawStems(): void {
  const rows = [0, 7, 3, 11].map((shift, r) => {
    const row = document.createElement("span");
    row.className = "row";
    row.append(
      ...BARS.map((_, i) => {
        const bar = document.createElement("span");
        bar.style.height = `${BARS[(i + shift) % BARS.length]}%`;
        bar.style.background = r % 2 ? "var(--master)" : "var(--original)";
        return bar;
      }),
    );
    return row;
  });
  $("preview-stems").replaceChildren(...rows);
}

export function initHome(): void {
  initWell();
  showRecent();
  drawBars();
  drawStems();
  $("recent-clear").addEventListener("click", () => {
    forgetRecent();
    showRecent();
  });
}
