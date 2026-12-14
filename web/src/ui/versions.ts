/**
 * Versions of a song's master, and presets for any song: save the settings
 * (and Balance's levels), apply them again, or compare one with the current
 * master as A and B at matched loudness. Undo goes back one render.
 */

import { CHARACTERS, AUTO_TARGET } from "../engine/protocol";
import { ask } from "../lib/ask";
import { $ } from "../lib/dom";
import { num } from "../lib/format";
import { engineVersion, keyFor, loadSaved, storeSaved, type Kind, type Recipe, type Saved } from "../lib/versions";
import { app, player, STYLE_NAMES } from "../state";
import { change, onMasterRendered } from "./adjust";
import { balanceBusy, balanceSnapshot, restoreBalance } from "./balance";
import { select } from "./playback";
import { showMeters } from "./results";

const KINDS: Kind[] = ["version", "preset"];
const nameField = () => $<HTMLInputElement>("version-name");
const note = (text: string) => void ($("version-note").textContent = text);
const keyOf = (kind: Kind) => keyFor(kind, app.original?.sourceId);
/** The settings of the master playing now, and of the one before it, for Undo. */
let current: Recipe | undefined;
let previous: Recipe | undefined;

function compareLabels(on: boolean): void {
  $("ab-original").textContent = on ? "A · Before" : "Original";
  $("ab-master").textContent = on ? "B · Master" : "Master";
  $("comparison").hidden = !on;
}

export function resetVersions(): void {
  app.comparison = undefined;
  current = previous = undefined;
  compareLabels(false);
  nameField().value = "";
  $<HTMLDetailsElement>("versions").open = false;
  $<HTMLButtonElement>("version-undo").disabled = true;
  $("version-list").replaceChildren();
  note("");
}

function endComparison(): void {
  if (!app.original || !app.comparison) return;
  app.comparison = undefined;
  player.replace("original", app.original);
  compareLabels(false);
  showMeters();
  select("master");
}

/** Only a finished render can be saved or become what Undo goes back to. */
function rendered(inline: boolean): void {
  const settings = app.masteredWith!;
  const reference = settings.tone === 2 ? app.reference?.sourceId : undefined;
  const next: Recipe = { settings: { ...settings }, gains: balanceSnapshot(), reference };
  if (JSON.stringify(current) !== JSON.stringify(next)) previous = current;
  current = next;
  $<HTMLButtonElement>("version-undo").disabled = !previous;
  if (!inline) refresh();
  else if (app.comparison) $("comparison-name").textContent = "B · Updated master";
}

function describe(item: Saved, kind: Kind): string {
  const s = item.settings;
  const parts = [kind === "preset" ? "Preset" : "This song"];
  if (s.style !== undefined) parts.push(STYLE_NAMES[s.style]);
  if (s.character !== undefined) parts.push(CHARACTERS[s.character]);
  if (s.saturation) parts.push("Warm");
  if (s.target !== undefined) parts.push(s.target === AUTO_TARGET ? "Auto loudness" : `${num(s.target, 0)} LUFS`);
  if (s.intensity !== undefined) parts.push(`${Math.round(s.intensity * 100)}% intensity`);
  if (s.tone === 2) parts.push(kind === "preset" ? "uses your reference" : "needs its reference");
  if (Object.keys(item.gains).length) parts.push("with Balance");
  if (item.engine !== engineVersion) parts.push("saved with an earlier engine, so it may sound slightly different");
  return parts.join(" · ");
}

function button(label: string, act: string, aria?: string): HTMLButtonElement {
  const b = Object.assign(document.createElement("button"), { type: "button", className: "btn btn-ghost btn-sm" });
  b.textContent = label;
  b.dataset.act = act;
  if (aria) b.setAttribute("aria-label", aria);
  return b;
}

function row(item: Saved, kind: Kind): HTMLLIElement {
  const li = document.createElement("li");
  li.dataset.kind = kind;
  li.dataset.name = item.name;
  const text = Object.assign(document.createElement("div"), { className: "version-text" });
  const name = Object.assign(document.createElement("span"), { className: "version-name", textContent: item.name });
  const detail = Object.assign(document.createElement("span"), { className: "version-detail" });
  detail.textContent = describe(item, kind);
  text.append(name, detail);
  const buttons = Object.assign(document.createElement("div"), { className: "version-buttons" });
  buttons.append(
    button("Compare", "compare", `Compare ${item.name} with the current master`),
    button("Apply", "apply", `Apply ${item.name}`),
    button("Delete", "delete", `Delete ${item.name}`),
  );
  li.append(text, buttons);
  return li;
}

/** Lists this song's versions, then the presets. */
function refresh(): void {
  const rows: HTMLLIElement[] = [];
  let skipped = 0;
  try {
    for (const kind of KINDS) {
      const key = keyOf(kind);
      if (!key) continue;
      const read = loadSaved(key);
      skipped += read.skipped;
      rows.push(...read.items.map((item) => row(item, kind)));
    }
  } catch {
    note("This browser won't let Lacquer keep settings, so versions and presets can't be saved.");
    return;
  }
  $("version-list").replaceChildren(...rows);
  $<HTMLButtonElement>("version-save").disabled = !app.original?.sourceId;
  const texts = [
    app.original?.sourceId ? "" : "This browser can't identify the song, so only presets can be saved.",
    rows.length ? "" : "Nothing saved yet. A version is kept for this song; a preset works on any song.",
    skipped
      ? `${skipped} saved ${skipped === 1 ? "item" : "items"} couldn't be read, so ${skipped === 1 ? "it isn't" : "they aren't"} listed.`
      : "",
  ];
  note(texts.filter(Boolean).join(" "));
}

async function save(kind: Kind): Promise<void> {
  const name = nameField().value.trim();
  const key = keyOf(kind);
  if (!name) return (note("Name these settings first."), nameField().focus());
  if (!current || !key) return;
  if (kind === "version" && current.settings.tone === 2 && !current.reference) {
    return note("Couldn't identify the reference track, so this can only be saved as a preset.");
  }
  const { items } = loadSaved(key);
  const replace = { text: `Replace “${name}” with these settings?`, yes: "Replace" };
  if (items.some((item) => item.name === name) && !(await ask(replace))) return;
  const recipe = kind === "preset" ? { settings: current.settings, gains: {} } : current;
  const saved = { ...recipe, name, engine: engineVersion, savedAt: Date.now() };
  storeSaved(key, [saved, ...items.filter((item) => item.name !== name)]);
  nameField().value = "";
  refresh();
  note(`Saved “${name}” ${kind === "preset" ? "as a preset for any song" : "for this song"}.`);
}

async function remove(kind: Kind, name: string): Promise<void> {
  const key = keyOf(kind);
  if (!key || !(await ask({ text: `Delete “${name}” from this browser?`, yes: "Delete", danger: true }))) return;
  storeSaved(
    key,
    loadSaved(key).items.filter((item) => item.name !== name),
  );
  refresh();
}

/** Checks that a saved recipe can be applied to this song now; says why not if it can't. */
function ready(item: Recipe, preset: boolean): boolean {
  if (item.settings.tone === 2 && (!app.reference || (!preset && item.reference !== app.reference.sourceId))) {
    note(preset ? "Choose a reference in Adjust first." : "Load the same reference track in Adjust first.");
    return false;
  }
  if (preset) return true;
  if (balanceBusy()) return (note("Wait for Balance to finish splitting the song, then try again."), false);
  if (!restoreBalance(item.gains)) {
    return (note("This version moved parts in Balance. Split the song in Balance first, then try again."), false);
  }
  return true;
}

/** Renders `item`'s settings (missing ones keep their current values); with `compare`, the current master becomes A. */
function recall(item: Recipe, how: { name: string; preset: boolean; compare?: boolean }): void {
  if (!app.mastered || !app.report || !app.settings || !ready(item, how.preset)) return;
  const before = { audio: app.mastered, levels: app.report.output };
  note("Rendering…");
  // Recipes predating character controls should never inherit optional coloration.
  change({ ...app.settings, character: 1, saturation: 0, dynamicEq: 0, ...item.settings }, () => {
    if (how.compare) {
      app.comparison = before;
      player.replace("original", before.audio);
      compareLabels(true);
      showMeters();
      $("comparison-name").textContent = `B · ${how.name}`;
    }
    select("master");
    note(`Applied “${how.name}”.`);
  });
}

function onList(e: Event): void {
  const act = (e.target as HTMLElement).closest<HTMLElement>("[data-act]")?.dataset.act;
  const li = (e.target as HTMLElement).closest<HTMLLIElement>("li");
  if (!act || !li) return;
  const kind = li.dataset.kind as Kind;
  const name = li.dataset.name!;
  if (act === "delete") return void remove(kind, name).catch(() => note("Couldn't delete it in this browser."));
  const key = keyOf(kind);
  const item = key ? loadSaved(key).items.find((x) => x.name === name) : undefined;
  if (item) recall(item, { name, preset: kind === "preset", compare: act === "compare" });
}

const failed = () => note("Couldn't save in this browser. Check its storage settings.");

export function initVersions(): void {
  onMasterRendered(rendered);
  nameField().addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.isComposing) void save("version").catch(failed);
  });
  $("version-save").addEventListener("click", () => void save("version").catch(failed));
  $("version-preset").addEventListener("click", () => void save("preset").catch(failed));
  $("version-list").addEventListener("click", onList);
  $("version-undo").addEventListener("click", () => {
    if (previous) recall(previous, { name: "Previous settings", preset: false });
  });
  $("comparison-end").addEventListener("click", endComparison);
}
