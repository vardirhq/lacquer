/** The splits kept in this browser, listed on the Stems page's first view: open one again, or delete it. */

import { $ } from "../../lib/dom";
import { khz, time } from "../../lib/format";
import { deleteSplit, splitList, type SplitInfo } from "../../stems/store";
import { foundText } from "./mode";

const MB = 1e6;
const day = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });

function detail(s: SplitInfo): string {
  const parts = [foundText(s.mode ?? "standard", s.sources), time(s.duration), khz(s.sampleRate)];
  if (s.grid) parts.push(`${Math.round(s.grid.bpm * 100) / 100} BPM`);
  parts.push(day.format(s.savedAt), `${Math.round(s.bytes / MB)} MB`);
  return parts.join(" · ");
}

function row(s: SplitInfo): HTMLLIElement {
  const li = document.createElement("li");
  const open = document.createElement("button");
  open.type = "button";
  open.className = "saved-open";
  open.dataset.split = s.id;
  const name = document.createElement("span");
  name.className = "saved-name";
  name.textContent = s.name;
  const info = document.createElement("span");
  info.className = "saved-detail";
  info.textContent = detail(s);
  open.append(name, info);
  open.setAttribute("aria-label", `Open the stems of ${s.name}`);
  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "btn btn-ghost saved-delete";
  remove.dataset.split = s.id;
  remove.dataset.action = "delete";
  remove.textContent = "Delete";
  remove.setAttribute("aria-label", `Delete the stems of ${s.name} from this browser`);
  li.append(open, remove);
  return li;
}

/** Redraws the list. */
export async function showSaved(): Promise<void> {
  const list = await splitList().catch((): SplitInfo[] => []);
  $("saved").hidden = list.length === 0;
  $("saved-list").replaceChildren(...list.map(row));
  const mb = Math.round(list.reduce((sum, s) => sum + s.bytes, 0) / MB);
  $("saved-note").textContent =
    `${mb} MB in this browser. The last 4 splits are kept; the oldest goes when there are more, ` +
    "or when the browser needs the space.";
}

export function initSaved(open: (id: string) => void): void {
  $("saved-list").addEventListener("click", (e) => {
    const button = (e.target as HTMLElement).closest<HTMLElement>("[data-split]");
    if (!button) return;
    const id = button.dataset.split!;
    if (button.dataset.action !== "delete") return open(id);
    void deleteSplit(id)
      .catch(() => undefined)
      .then(showSaved);
  });
  void showSaved();
}
