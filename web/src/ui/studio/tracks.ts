/** Track headers: name, mute, solo, volume and remove, beside each lane. */

import { $ } from "../../lib/dom";
import { num } from "../../lib/format";
import type { Track } from "../../studio/model";
import { changed, studio } from "../../studio/state";

/** Fader range in dB. */
const MIN_DB = -60;
const MAX_DB = 6;

const volumeText = (db: number) => (db <= MIN_DB ? "−∞ dB" : `${num(db, 1, true)} dB`);

function button(action: string, text: string, label: string, pressed?: boolean): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = `track-btn track-${action}`;
  b.dataset.action = action;
  b.textContent = text;
  b.setAttribute("aria-label", label);
  if (pressed !== undefined) b.setAttribute("aria-pressed", String(pressed));
  return b;
}

export function trackHeader(t: Track, index: number): HTMLElement {
  const head = document.createElement("div");
  head.className = "track-head";
  const name = document.createElement("input");
  name.className = "track-name";
  name.value = t.name;
  name.dataset.action = "rename";
  name.setAttribute("aria-label", `Track ${index + 1} name`);
  const volume = document.createElement("input");
  volume.type = "range";
  volume.min = String(MIN_DB);
  volume.max = String(MAX_DB);
  volume.step = "0.5";
  volume.value = String(t.volumeDb);
  volume.dataset.action = "volume";
  volume.setAttribute("aria-label", `${t.name} volume`);
  const value = document.createElement("span");
  value.className = "track-db mono";
  value.textContent = volumeText(t.volumeDb);
  const controls = document.createElement("div");
  controls.className = "track-controls";
  controls.append(
    button("mute", "M", `Mute ${t.name}`, t.mute),
    button("solo", "S", `Solo ${t.name}`, t.solo),
    volume,
    value,
  );
  const top = document.createElement("div");
  top.className = "track-top";
  top.append(name, button("remove", "×", `Remove ${t.name}`));
  head.append(top, controls);
  return head;
}

function trackOf(el: HTMLElement): Track | undefined {
  const id = el.closest<HTMLElement>(".track-row")?.dataset.track;
  return studio.project.tracks.find((t) => t.id === id);
}

/** Wires the headers' controls (drawn by the timeline) through one set of listeners. */
export function initTracks(onRemove: (t: Track) => void): void {
  const lanes = $("lanes");
  lanes.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("button[data-action]");
    const t = b && trackOf(b);
    if (!b || !t) return;
    if (b.dataset.action === "mute") t.mute = !t.mute;
    if (b.dataset.action === "solo") t.solo = !t.solo;
    if (b.dataset.action === "remove") return onRemove(t);
    changed();
  });
  lanes.addEventListener("input", (e) => {
    const input = e.target as HTMLInputElement;
    const t = trackOf(input);
    if (!t || input.dataset.action !== "volume") return;
    t.volumeDb = Number(input.value);
    input.nextElementSibling!.textContent = volumeText(t.volumeDb);
    studio.player.mix(studio.project);
  });
  lanes.addEventListener("change", (e) => {
    const input = e.target as HTMLInputElement;
    const t = trackOf(input);
    if (!t) return;
    if (input.dataset.action === "rename") t.name = input.value.trim() || t.name;
    changed();
  });
}
