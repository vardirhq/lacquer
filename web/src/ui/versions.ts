/** Save settings, recall them through Adjust and pin one rendered master for instant comparisons. */
import { $ } from "../lib/dom";
import { engineVersion, saved, store, type Recipe, type Saved } from "../lib/versions";
import { app, player, STYLE_NAMES } from "../state";
import { change, onMasterRendered } from "./adjust";
import { balanceSnapshot, restoreBalance } from "./balance";
import { showMeters } from "./results";
import { select } from "./playback";

const menu = () => $<HTMLSelectElement>("version-list");
const nameField = () => $<HTMLInputElement>("version-name");
const preset = () => $<HTMLSelectElement>("version-kind").value === "preset";
const source = () => (preset() ? undefined : app.original?.sourceId);
const note = (message: string) => {
  $("version-note").textContent = message;
};
let current: Recipe | undefined;
let previous: Recipe | undefined;

function compareLabel(on: boolean): void {
  $("ab-original").textContent = on ? "A · Before" : "Original";
  $("ab-master").textContent = on ? "B · Master" : "Master";
  $("comparison").hidden = !on;
}

export function resetVersions(): void {
  app.comparison = undefined;
  current = previous = undefined;
  compareLabel(false);
  nameField().value = "";
  $<HTMLDetailsElement>("versions").open = false;
  $<HTMLSelectElement>("version-kind").value = "version";
  menu().replaceChildren();
  note("");
}

function endComparison(): void {
  if (!app.original || !app.comparison) return;
  app.comparison = undefined;
  player.replace("original", app.original);
  compareLabel(false);
  showMeters();
  select("master");
}

/** Only a completed render can be saved or become the undo target. */
function rendered(inline: boolean): void {
  const settings = app.masteredWith!;
  const next = {
    settings: { ...settings },
    gains: balanceSnapshot(),
    reference: settings.tone === 2 ? app.reference?.sourceId : undefined,
  };
  if (JSON.stringify(current) !== JSON.stringify(next)) previous = current;
  current = next;
  $<HTMLButtonElement>("version-undo").disabled = !previous;
  if (!inline) refresh();
  else {
    if (app.comparison) $("comparison-name").textContent = "B · Updated master";
    note("Master updated.");
  }
}

function describe(item: Saved): string {
  const s = item.settings;
  const details = [STYLE_NAMES[s.style], s.target + " LUFS", Math.round(s.intensity * 100) + "% intensity"];
  if (s.tone === 2) details.push(preset() ? "uses your loaded reference" : "needs the same reference");
  if (Object.keys(item.gains).length) details.push("includes Balance");
  if (item.engine !== engineVersion) details.push("saved with engine " + item.engine);
  return details.join(" · ");
}

function refresh(): void {
  const list = menu();
  list.replaceChildren();
  const available = preset() || !!source();
  nameField().placeholder = preset() ? "Name this preset" : "Name this version";
  $<HTMLButtonElement>("version-save").disabled = !available;
  $("version-help").textContent = preset()
    ? "Presets apply Adjust settings to any song and keep its Balance."
    : "Versions include Balance. Reopen this audio file to find them here.";
  try {
    const items = available ? saved(source()) : [];
    for (const item of items) list.add(new Option(item.name, item.name));
    note(
      !available
        ? "This browser cannot identify the song. You can still save presets."
        : list.length
          ? describe(items[0])
          : "Nothing saved here yet.",
    );
  } catch {
    note("Couldn't read saved settings in this browser.");
  }
  $("version-actions").hidden = !list.length;
}

function selected(): Saved | undefined {
  return saved(source()).find((item) => item.name === menu().value);
}

function save(): void {
  const name = nameField().value.trim();
  if (!name || !current) {
    note("Enter a name first.");
    nameField().focus();
    return;
  }
  if (!preset() && !source()) return;
  if (!preset() && current.settings.tone === 2 && !current.reference) {
    note("Couldn't identify the reference track.");
    return;
  }
  const items = saved(source());
  if (items.some((item) => item.name === name) && !confirm(`Replace “${name}” with these settings?`)) return;
  const recipe = preset() ? { settings: current.settings, gains: {} } : current;
  store(
    [{ ...recipe, name, engine: engineVersion, savedAt: Date.now() }, ...items.filter((item) => item.name !== name)],
    source(),
  );
  nameField().value = "";
  refresh();
  note(`Saved “${name}” in this browser.`);
}

function remove(): void {
  const item = selected();
  if (!item || !confirm(`Delete “${item.name}” from this browser?`)) return;
  store(
    saved(source()).filter((x) => x.name !== item.name),
    source(),
  );
  refresh();
}

function recall(item: Recipe | undefined, compare = false, undo = false): void {
  if (!item || !app.mastered || !app.report) return;
  const usePreset = !undo && preset();
  if (item.settings.tone === 2 && (!app.reference || (!usePreset && item.reference !== app.reference.sourceId))) {
    note(
      usePreset
        ? "Choose a reference in Adjust first."
        : "Load the same reference track before restoring this version.",
    );
    return;
  }
  if (!usePreset && !restoreBalance(item.gains)) {
    note("Split this song in Balance first, then try again.");
    return;
  }
  const before = { audio: app.mastered, levels: app.report.output };
  const name = undo ? "Previous settings" : menu().value;
  note("Rendering…");
  change({ ...item.settings }, () => {
    if (compare) {
      app.comparison = before;
      player.replace("original", before.audio);
      compareLabel(true);
      showMeters();
      $("comparison-name").textContent = "B · " + name;
    }
    select("master");
    note(`Applied “${name}”.`);
  });
}

function safely(action: () => void): void {
  try {
    action();
  } catch {
    note("Couldn't access saved settings. Check storage in this browser.");
  }
}

export function initVersions(): void {
  onMasterRendered(rendered);
  nameField().addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.isComposing) safely(save);
  });
  $("version-kind").addEventListener("change", refresh);
  menu().addEventListener("change", () =>
    safely(() => {
      const item = selected();
      if (item) note(describe(item));
    }),
  );
  $("version-save").addEventListener("click", () => safely(save));
  $("version-delete").addEventListener("click", () => safely(remove));
  $("version-apply").addEventListener("click", () => safely(() => recall(selected())));
  $("version-compare").addEventListener("click", () => safely(() => recall(selected(), true)));
  $("version-undo").addEventListener("click", () => recall(previous, false, true));
  $("comparison-end").addEventListener("click", endComparison);
}
