/** The Adjust panel: change any setting and the master is redone in place. */

import type { Settings, StyleIndex } from "../engine/protocol";
import { runWorker, stopWorker } from "../engine/run";
import { $, all } from "../lib/dom";
import { app, autoFor } from "../state";
import { pickReference } from "./reference";
import { showResults } from "./results";

/** Wait this long after a click before re-mastering, so quick clicks batch. */
const DEBOUNCE_MS = 260;
/** The slider's top, as a factor: MAX_INTENSITY in engine/src/chain.rs. */
const MAX_INTENSITY = 1.5;

let timer = 0;
let rendered = (_inline: boolean) => {};
export function onMasterRendered(listener: (inline: boolean) => void): void {
  rendered = listener;
}

/** Shows a status line, optionally led by the dot that marks Lacquer's picks. */
function setStatus(text: string, dot = false): void {
  const status = $("adjust-status");
  status.replaceChildren();
  if (dot) status.append(Object.assign(document.createElement("span"), { className: "auto-dot", ariaHidden: "true" }));
  status.append(text);
}

function setUpdating(on: boolean, fraction = 0): void {
  $<HTMLFieldSetElement>("version-tools").disabled = on;
  $("adjust").classList.toggle("updating", on);
  $("wave").classList.toggle("updating", on);
  $("mini-progress").querySelector("span")!.style.width = `${(fraction * 100).toFixed(1)}%`;
  if (on) setStatus("Updating the master…");
}

/** Lacquer's intensity for the current style. */
const intensityPick = () => (app.settings ? autoFor(app.settings.style).intensity : 1);

/** Shows an intensity (1 = as designed) on the slider's readout and track. */
function showIntensity(value: number, pick: number): void {
  const pct = `${Math.round(value * 100)}%`;
  $("intensity-value").textContent = pct;
  const slider = $<HTMLInputElement>("intensity");
  slider.style.setProperty("--fill", `${(value / MAX_INTENSITY) * 100}%`);
  slider.setAttribute("aria-valuetext", value === pick ? `${pct}, Lacquer's pick` : pct);
}

function syncSlider(value: number, pick: number): void {
  $<HTMLInputElement>("intensity").value = String(Math.round(value * 100));
  $("intensity")
    .parentElement!.querySelector<HTMLElement>(".slider-auto")!
    .style.setProperty("--at", String(pick / MAX_INTENSITY));
  showIntensity(value, pick);
}

/** Marks the chosen value in each row, and Lacquer's pick with a dot. */
function syncChips(): void {
  const { settings, listening } = app;
  if (!settings || !listening) return;
  const auto = autoFor(settings.style);
  for (const group of all(".chips[data-setting]", $("adjust"))) {
    const key = group.dataset.setting as keyof Settings;
    const pick = key === "style" ? listening.style : auto[key];
    for (const chip of all<HTMLButtonElement>(".chip", group)) {
      const v = Number(chip.dataset.value);
      chip.setAttribute("aria-pressed", String(v === settings[key]));
      chip.toggleAttribute("data-auto", v === pick);
    }
  }
  $("character-hint").textContent = [
    "Gentler EQ and compression for more open dynamics.",
    "Even tone and controlled peaks for everyday mixes.",
    "Slower compression lets drum attacks through.",
    "Firmer compression and more limiting for density.",
  ][settings.character];
  syncSlider(settings.intensity, auto.intensity);
  $<HTMLButtonElement>("reset-auto").disabled = JSON.stringify(settings) === JSON.stringify(autoFor(listening.style));
}

function remaster(done?: () => void): void {
  if (!app.original || !app.settings) return;
  runWorker(
    false,
    { ...app.settings },
    (msg) => {
      if (msg.type === "measured") setUpdating(true, 0.2);
      else if (msg.type === "pass") setUpdating(true, 0.25 + 0.7 * (1 - 0.5 ** msg.pass));
      else if (msg.type === "done") {
        showResults(msg, true);
        afterMaster(true, msg.seconds);
        done?.();
      }
    },
    (message) => {
      setUpdating(false);
      $("version-note").textContent = "Couldn't render these settings. The previous master is still playing.";
      setStatus(`Couldn't update the master: ${message}`);
    },
  );
}

export function change(next: Settings, done?: () => void): void {
  stopWorker();
  app.settings = next;
  syncChips();
  clearTimeout(timer);
  setUpdating(true, 0.04);
  timer = window.setTimeout(() => remaster(done), DEBOUNCE_MS);
}

function onChip(key: keyof Settings, value: number): void {
  const s = app.settings;
  if (!s || !app.listening) return;
  if (key === "style") {
    // Keep character, optional processing and delivery choices independent of style.
    change({
      ...autoFor(value as StyleIndex),
      character: s.character,
      saturation: s.saturation,
      dynamicEq: s.dynamicEq,
      target: s.target,
      ceiling: s.ceiling,
    });
  } else if (key === "tone" && value === 2 && !app.reference) {
    pickReference(
      () => app.settings && change({ ...app.settings, tone: 2 }),
      (message) => setStatus(message),
    );
  } else if (s[key] !== value) {
    change({ ...s, [key]: value });
  }
}

/** Redoes the master with the same settings, after what it starts from changed (Balance). */
export function refresh(): void {
  if (app.settings) change(app.settings);
}

/** Updates the panel after a master is shown. */
export function afterMaster(inline: boolean, seconds: number): void {
  syncChips();
  setUpdating(false);
  rendered(inline);
  if (inline) setStatus(`Updated in ${seconds.toFixed(1)} s. The dot marks Lacquer's pick.`, true);
  else setStatus("Marks Lacquer's pick. Changes update the master.", true);
}

/** Drops any pending or running re-master. */
export function cancelAdjust(): void {
  clearTimeout(timer);
  stopWorker();
  setUpdating(false);
}

export function initAdjust(): void {
  for (const group of all(".chips[data-setting]", $("adjust"))) {
    group.addEventListener("click", (e) => {
      const chip = (e.target as HTMLElement).closest<HTMLButtonElement>(".chip");
      if (chip) onChip(group.dataset.setting as keyof Settings, Number(chip.dataset.value));
    });
  }
  const slider = $<HTMLInputElement>("intensity");
  const sliderValue = () => Number(slider.value) / 100;
  slider.addEventListener("input", () => showIntensity(sliderValue(), intensityPick()));
  slider.addEventListener("change", () => {
    if (app.settings && app.settings.intensity !== sliderValue()) change({ ...app.settings, intensity: sliderValue() });
  });
  $("reset-auto").addEventListener("click", () => app.listening && change(autoFor(app.listening.style)));
}
