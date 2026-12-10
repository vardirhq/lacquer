/** The setup screen: choosing files, and showing how they group into trials. */

import { groupByMix, parseName, shuffle } from "../../lib/blind";
import { $ } from "../../lib/dom";
import { type Source, test } from "../../listen-state";
import { el } from "./views";

let trials = new Map<string, Source[]>();

function setError(text: string): void {
  const error = $("setup-error");
  error.textContent = text;
  error.hidden = !text;
}

/** One line per trial (its versions as chips), and a note on files left out. */
function showGroups(alone: Source[]): void {
  const box = $("groups");
  box.replaceChildren();
  if (trials.size) {
    const versions = [...trials.values()].reduce((n, v) => n + v.length, 0);
    box.append(el("p", "groups-count", `${trials.size} trial${trials.size === 1 ? "" : "s"}, ${versions} files`));
    const list = el("ul", "group-list");
    for (const [mix, sources] of trials) {
      const li = el("li");
      const chips = el("span", "group-versions");
      for (const s of sources) chips.append(el("span", "trait", s.version));
      li.append(el("span", "group-mix", mix), chips);
      list.append(li);
    }
    box.append(list);
  }
  if (alone.length) {
    const names = alone.map((s) => `“${s.file.name}”`).join(", ");
    box.append(el("p", "muted small", `Left out, as no other version of the same mix was chosen: ${names}.`));
  }
}

function onFiles(files: File[]): void {
  setError("");
  const sources = files.map((file) => ({ file, ...parseName(file.name) }));
  const grouped = groupByMix(sources);
  trials = grouped.trials;
  showGroups(grouped.alone);
  $<HTMLButtonElement>("start").disabled = trials.size === 0;
  if (files.length && !trials.size)
    setError("No trials yet: choose at least two versions of the same mix, named “Mix - Version”.");
}

/** Wires the setup screen. `onStart` runs once the trials are shuffled and ready. */
export function initSetup(onStart: () => void): void {
  const input = $<HTMLInputElement>("files");
  $("choose-files").addEventListener("click", () => input.click());
  input.addEventListener("change", () => {
    onFiles([...(input.files ?? [])]);
    input.value = "";
  });
  $("start").addEventListener("click", () => {
    test.trials = shuffle([...trials]).map(([mix, sources]) => ({ mix, sources: shuffle(sources) }));
    test.at = 0;
    onStart();
  });
}
