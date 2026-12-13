/**
 * A channel strip: name, effect slots (EQ, saturation, compressor), reverb
 * and delay sends, pan, fader with a level meter, and mute and solo. The mixer
 * and the inspector draw these; the master (with its own effect slots) and
 * the reverb and delay returns have shorter ones.
 */

import { num } from "../../lib/format";
import type { Inserts } from "../../studio/fx-model";
import { DEFAULT_INSTRUMENT, INSTRUMENTS, instrumentCredit } from "../../studio/instruments";
import type { Track } from "../../studio/model";
import { TITLES, type FxKind } from "./fx-params";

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
export function range(action: "volume" | "pan" | "send" | "echo", value: number, label: string): HTMLInputElement {
  const r = el("input", action === "volume" ? "fader" : "");
  r.type = "range";
  const sends = [MIN_DB, 0, 0.5];
  const ranges = { volume: [MIN_DB, MAX_DB, 0.5], pan: [-1, 1, 0.01], send: sends, echo: sends }[action];
  [r.min, r.max, r.step] = ranges.map(String);
  r.value = String(value);
  r.dataset.action = action;
  r.setAttribute("aria-label", label);
  return r;
}

/** Every instrument as options, grouped by family, with `selected` chosen. */
export function instrumentOptions(selected: string): HTMLOptGroupElement[] {
  const groups = new Map<string, HTMLOptGroupElement>();
  for (const i of INSTRUMENTS) {
    let group = groups.get(i.family);
    if (!group) groups.set(i.family, (group = Object.assign(document.createElement("optgroup"), { label: i.family })));
    group.append(new Option(i.name, i.id, false, i.id === selected));
  }
  return [...groups.values()];
}

/** An instrument track's choice of instrument, wired by `data-action` (see controls.ts), with its credit. */
export function instrumentPicker(t: Track): HTMLElement {
  const box = el("label", "instrument-pick");
  box.dataset.track = t.id;
  const pick = el("select", "");
  pick.dataset.action = "instrument";
  pick.setAttribute("aria-label", `${t.name} instrument`);
  pick.append(...instrumentOptions(t.instrument ?? DEFAULT_INSTRUMENT));
  box.append(el("span", "", "Instrument"), pick);
  const credit = instrumentCredit(t.instrument);
  if (credit) box.append(el("small", "instrument-credit", `Samples: ${credit}`));
  return box;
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

export const sendText = (db: number) => (db <= MIN_DB ? "Off" : `${num(db, 1, true)} dB`);

const SLOT_LABELS: Record<FxKind, string> = { eq: "EQ", drive: "Drive", comp: "Comp", reverb: "Room", delay: "Echo" };

/** A button that opens an effect's window; lit while the effect is on. */
export function slot(kind: FxKind, on: boolean, owner: string): HTMLButtonElement {
  const b = el("button", on ? "fx-slot on" : "fx-slot", SLOT_LABELS[kind]);
  b.type = "button";
  b.dataset.fx = kind;
  b.setAttribute("aria-label", `${TITLES[kind]} on ${owner}${on ? ", on" : ", off"}`);
  return b;
}

/** What a send's level reads as, with which effect it feeds. */
export const sendLabel = (action: "send" | "echo", db: number) =>
  `${action === "send" ? "Rev" : "Dly"} ${sendText(db)}`;

function send(t: Track, action: "send" | "echo"): HTMLElement {
  const box = el("div", "strip-pan");
  const text = el("span", "strip-small", sendLabel(action, t.fx[action]));
  text.dataset.show = action;
  box.append(range(action, t.fx[action], `${t.name} ${action === "send" ? "reverb" : "delay"} send`), text);
  return box;
}

/** The slots of a chain of inserts, in the order they play. */
export function insertSlots(fx: Inserts, owner: string): HTMLElement {
  const slots = el("div", "fx-slots");
  slots.append(slot("eq", fx.eq.on, owner), slot("drive", fx.drive.on, owner), slot("comp", fx.comp.on, owner));
  return slots;
}

export function trackStrip(t: Track): HTMLElement {
  const s = strip(t.id, t.name, t.volumeDb);
  s.children[0].after(insertSlots(t.fx, t.name), send(t, "send"), send(t, "echo"));
  const pan = el("div", "strip-pan");
  const text = el("span", "strip-small", panText(t.pan));
  text.dataset.show = "pan";
  pan.append(range("pan", t.pan, `${t.name} pan`), text);
  s.children[3].after(pan);
  const ms = el("div", "strip-ms");
  ms.append(toggle("mute", t.mute, t.name), toggle("solo", t.solo, t.name));
  s.append(ms);
  return s;
}

export function masterStrip(volumeDb: number, fx: Inserts): HTMLElement {
  const s = strip("master", "Master", volumeDb);
  s.classList.add("strip-master");
  s.children[0].after(insertSlots(fx, "the master"), el("div", "strip-pan strip-small", "Stereo out"));
  return s;
}

/** A shared effect's return, the reverb or the delay: its settings and its fader. */
export function returnStrip(kind: "reverb" | "delay", returnDb: number): HTMLElement {
  const s = strip(kind, TITLES[kind], returnDb);
  s.classList.add("strip-return");
  const slots = el("div", "fx-slots");
  slots.append(slot(kind, true, `the ${kind} return`));
  s.children[0].after(slots, el("div", "strip-pan strip-small", "Return"));
  return s;
}
