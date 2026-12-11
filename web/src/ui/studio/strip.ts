/** A channel strip: name, pan, fader with a level meter, and mute and solo. The mixer and the inspector draw these. */

import { num } from "../../lib/format";
import type { Track } from "../../studio/model";

/** Fader range in dB. */
export const MIN_DB = -60;
export const MAX_DB = 6;

export const volumeText = (db: number) => (db <= MIN_DB ? "−∞ dB" : `${num(db, 1, true)} dB`);

export function panText(pan: number): string {
  const amount = Math.round(Math.abs(pan) * 100);
  return amount === 0 ? "C" : `${pan < 0 ? "L" : "R"} ${amount}`;
}

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = ""): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  if (text) e.textContent = text;
  return e;
}

export function toggle(action: "mute" | "solo", on: boolean, name: string): HTMLButtonElement {
  const b = el("button", "track-btn", action === "mute" ? "M" : "S");
  b.type = "button";
  b.dataset.action = action;
  b.setAttribute("aria-pressed", String(on));
  b.setAttribute("aria-label", `${action === "mute" ? "Mute" : "Solo"} ${name}`);
  return b;
}

/** A range input wired by `data-action`; double-click resets it (see controls.ts). */
export function range(action: "volume" | "pan", value: number, label: string): HTMLInputElement {
  const r = el("input", action === "volume" ? "fader" : "");
  r.type = "range";
  [r.min, r.max, r.step] = action === "volume" ? [String(MIN_DB), String(MAX_DB), "0.5"] : ["-1", "1", "0.01"];
  r.value = String(value);
  r.dataset.action = action;
  r.setAttribute("aria-label", label);
  return r;
}

function meter(id: string): HTMLElement {
  const m = el("div", "meter");
  m.dataset.meter = id;
  m.append(el("i", ""));
  return m;
}

function strip(id: string, name: string, volumeDb: number): HTMLElement {
  const s = el("div", "strip");
  s.dataset.track = id;
  const fader = el("div", "strip-fader");
  fader.append(range("volume", volumeDb, `${name} volume`), meter(id));
  const db = el("span", "strip-db", volumeText(volumeDb));
  db.dataset.show = "volume";
  s.append(el("div", "strip-name", name), fader, db);
  return s;
}

export function trackStrip(t: Track): HTMLElement {
  const s = strip(t.id, t.name, t.volumeDb);
  const pan = el("div", "strip-pan");
  const text = el("span", "strip-small", panText(t.pan));
  text.dataset.show = "pan";
  pan.append(range("pan", t.pan, `${t.name} pan`), text);
  s.children[0].after(pan);
  const ms = el("div", "strip-ms");
  ms.append(toggle("mute", t.mute, t.name), toggle("solo", t.solo, t.name));
  s.append(ms);
  return s;
}

export function masterStrip(volumeDb: number): HTMLElement {
  const s = strip("master", "Master", volumeDb);
  s.classList.add("strip-master");
  s.children[0].after(el("div", "strip-pan strip-small", "Stereo out"));
  return s;
}
