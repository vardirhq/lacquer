/**
 * The splits kept in this browser, listed on the Stems page's first view:
 * open one again, or delete it. Splits that stopped before finishing come
 * first, to carry on from where they stopped.
 */

import { $ } from "../../lib/dom";
import { khz, time } from "../../lib/format";
import { forget, unfinishedList, type Unfinished } from "../../stems/resume";
import { deleteSplit, splitList, type SplitInfo } from "../../stems/store";
import { foundText, MODE_NAMES } from "./mode";

const MB = 1e6;
const day = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });

function detail(s: SplitInfo): string {
  const parts = [foundText(s.mode ?? "standard", s.sources), time(s.duration), khz(s.sampleRate)];
  if (s.grid) parts.push(`${Math.round(s.grid.bpm * 100) / 100} BPM`);
  parts.push(day.format(s.savedAt), `${Math.round(s.bytes / MB)} MB`);
  return parts.join(" · ");
}

interface Row {
  /** `data-split` or `data-unfinished`. */
  kind: "split" | "unfinished";
  id: string;
  name: string;
  detail: string;
  /** What the buttons do, for screen readers. */
  open: string;
  remove: string;
}

function row(r: Row): HTMLLIElement {
  const li = document.createElement("li");
  const open = document.createElement("button");
  open.type = "button";
  open.className = "saved-open";
  open.dataset[r.kind] = r.id;
  const name = document.createElement("span");
  name.className = "saved-name";
  name.textContent = r.name;
  const info = document.createElement("span");
  info.className = "saved-detail";
  info.textContent = r.detail;
  open.append(name, info);
  open.setAttribute("aria-label", r.open);
  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "btn btn-ghost saved-delete";
  remove.dataset[r.kind] = r.id;
  remove.dataset.action = "delete";
  remove.textContent = "Delete";
  remove.setAttribute("aria-label", r.remove);
  li.append(open, remove);
  return li;
}

const keptRow = (s: SplitInfo): Row => ({
  kind: "split",
  id: s.id,
  name: s.name,
  detail: detail(s),
  open: `Open the stems of ${s.name}`,
  remove: `Delete the stems of ${s.name} from this browser`,
});

const unfinishedRow = (u: Unfinished): Row => ({
  kind: "unfinished",
  id: u.id,
  name: u.name,
  detail: `${Math.floor(u.done * 100)}% split, not finished · ${MODE_NAMES[u.mode]} · ${day.format(u.startedAt)}`,
  open: `Carry on splitting ${u.name}`,
  remove: `Delete the unfinished split of ${u.name} from this browser`,
});

/** Redraws the list. */
export async function showSaved(): Promise<void> {
  const list = await splitList().catch((): SplitInfo[] => []);
  const unfinished = (await unfinishedList().catch((): Unfinished[] => [])).filter((u) => u.file);
  $("saved").hidden = list.length + unfinished.length === 0;
  $("saved-list").replaceChildren(...unfinished.map(unfinishedRow).map(row), ...list.map(keptRow).map(row));
  const mb = Math.round(list.reduce((sum, s) => sum + s.bytes, 0) / MB);
  const kept = list.length
    ? `${mb} MB in this browser. The last 4 splits are kept; the oldest goes when there are more, ` +
      "or when the browser needs the space."
    : "";
  const stopped = unfinished.length
    ? "A split that stopped before finishing keeps what it had done: choose it to carry on from there."
    : "";
  $("saved-note").textContent = [kept, stopped].filter(Boolean).join(" ");
}

/** Wires the list: `open` opens a kept split, `carryOn` splits an unfinished one again. */
export function initSaved(open: (id: string) => void, carryOn: (id: string) => void): void {
  $("saved-list").addEventListener("click", (e) => {
    const button = (e.target as HTMLElement).closest<HTMLElement>("[data-split], [data-unfinished]");
    if (!button) return;
    const { split, unfinished, action } = button.dataset;
    if (action !== "delete") return split ? open(split) : carryOn(unfinished!);
    void (split ? deleteSplit(split) : forget(unfinished!)).catch(() => undefined).then(showSaved);
  });
  void showSaved();
}
