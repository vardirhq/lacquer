/**
 * The Balance panel: splits the song into its parts (the six-stem model, as the Stems page's Automatic) so each
 * part's level can be changed before mastering. The parts add up to the song exactly ("other" is the song less the
 * rest), so with every slider at 0 dB the master is the same as without Balance, and a part the model put in the
 * wrong stem only gets that stem's (small) change.
 */

import { measure } from "../engine/measure";
import { splitStems, stopStems, type StemsProgress } from "../engine/stems";
import type { Decoded, Stereo } from "../lib/audio";
import { $ } from "../lib/dom";
import { num } from "../lib/format";
import { app } from "../state";
import { rest } from "../stems/sum";
import { refresh } from "./adjust";
import { pickFor, type Pick } from "./balance-auto";

/** How far each part can move, in dB: enough to fix a balance, little enough that separation errors stay hidden. */
const RANGE_DB = 4;
const STEP_DB = 0.5;
const MB = 1e6;
/** The order and names of the parts. */
const NAMES: Record<string, string> = {
  vocals: "Vocals",
  drums: "Drums",
  bass: "Bass",
  guitar: "Guitar",
  piano: "Piano",
  other: "Everything else",
};

interface Parts {
  /** The song these parts are of. */
  of: Decoded;
  names: string[];
  stems: Stereo[];
  gains: number[];
  /** Lacquer's pick for each part, in dB. */
  picks: number[];
}

let parts: Parts | undefined;
let busy = false;

function view(which: "start" | "work" | "rows"): void {
  $("balance-start").hidden = which !== "start";
  $("balance-work").hidden = which !== "work";
  $("balance-rows").hidden = which !== "rows";
  $("balance-reset").hidden = which !== "rows";
  $("balance-after").hidden = which !== "rows";
}

function progress(p: StemsProgress): void {
  let text = "Finishing…";
  let fraction = 1;
  if (p.kind === "download") {
    fraction = p.loaded / p.total;
    text = `Downloading the model (only the first time): ${Math.round(p.loaded / MB)} of ${Math.round(p.total / MB)} MB.`;
  } else if (p.kind === "separating") {
    fraction = p.total ? p.done / p.total : 0;
    const where = p.backend === "gpu" ? "on the graphics card" : `on the processor (${p.threads} threads)`;
    const before = p.resumed ? ` (${Math.floor((p.resumed / p.total) * 100)}% from last time)` : "";
    text = `Splitting ${where}: ${Math.floor(fraction * 100)}% done${before}.`;
  }
  $("balance-status").textContent = text;
  $("balance-fill").style.width = `${(fraction * 100).toFixed(1)}%`;
}

const signed = (db: number) => (db === 0 ? "0 dB" : `${db > 0 ? "+" : "−"}${num(Math.abs(db))} dB`);

/** What the balance does, in a line for the summary; undefined when it does nothing. */
function describe(p: Parts): string | undefined {
  const moved = p.names.flatMap((n, i) => (p.gains[i] ? [`${NAMES[n].toLowerCase()} ${signed(p.gains[i])}`] : []));
  return moved.length ? `Rebalanced the parts before mastering: ${moved.join(", ")}.` : undefined;
}

/** Mixes the parts at their gains into the audio mastering starts from, then redoes the master. */
function apply(p: Parts, render = true): void {
  const text = describe(p);
  if (!text) {
    app.balanced = undefined;
  } else {
    const left = new Float32Array(p.of.left.length);
    const right = new Float32Array(p.of.right.length);
    p.stems.forEach((stem, s) => {
      const g = 10 ** (p.gains[s] / 20);
      for (let i = 0; i < left.length; i++) {
        left[i] += g * stem.left[i];
        right[i] += g * stem.right[i];
      }
    });
    app.balanced = { of: p.of, audio: { left, right, sampleRate: p.of.sampleRate }, text };
  }
  const atPicks = p.gains.every((g, s) => g === p.picks[s]);
  $<HTMLButtonElement>("balance-reset").disabled = atPicks;
  $<HTMLButtonElement>("balance-zero").disabled = !text;
  if (render) refresh();
}

function row(p: Parts, s: number): HTMLElement {
  const id = `balance-${p.names[s]}`;
  const wrap = document.createElement("div");
  wrap.className = "adjust-row";
  const head = Object.assign(document.createElement("div"), { className: "slider-head" });
  const label = Object.assign(document.createElement("label"), { className: "label", htmlFor: id });
  label.textContent = NAMES[p.names[s]];
  const out = Object.assign(document.createElement("output"), { className: "slider-value", htmlFor: id });
  const slider = document.createElement("div");
  slider.className = "slider slider-bipolar";
  const input = Object.assign(document.createElement("input"), { type: "range", id });
  // The range first: a value set before it is clamped to the default 0–100.
  Object.assign(input, { min: String(-RANGE_DB), max: String(RANGE_DB), step: String(STEP_DB) });
  input.value = String(p.gains[s]);
  const show = () => {
    const db = Number(input.value);
    out.textContent = signed(db);
    input.setAttribute("aria-valuetext", signed(db));
    const at = (db + RANGE_DB) / (2 * RANGE_DB);
    input.style.setProperty("--lo", `${Math.min(at, 0.5) * 100}%`);
    input.style.setProperty("--hi", `${Math.max(at, 0.5) * 100}%`);
  };
  const dot = Object.assign(document.createElement("span"), { className: "auto-dot slider-auto", ariaHidden: "true" });
  dot.style.setProperty("--at", String((p.picks[s] + RANGE_DB) / (2 * RANGE_DB)));
  input.addEventListener("input", show);
  input.addEventListener("change", () => {
    p.gains[s] = Number(input.value);
    apply(p);
  });
  show();
  head.append(label, out);
  slider.append(input, dot);
  wrap.append(head, slider);
  return wrap;
}

function showRows(p: Parts): void {
  $("balance-rows").replaceChildren(...p.names.map((_, s) => row(p, s)));
  view("rows");
}

/** The stems in display order, "other" made the song less the rest so they add up to it exactly. */
function toParts(song: Decoded, sources: string[], stems: Float32Array[][]): Parts {
  const order = Object.keys(NAMES).filter((n) => sources.includes(n));
  const named = order.filter((n) => n !== "other");
  const stereo = named.map((n) => {
    const [left, right] = stems[sources.indexOf(n)];
    return { left, right, sampleRate: song.sampleRate };
  });
  const names = [...named, "other"];
  const zeros = names.map(() => 0);
  return { of: song, names, stems: [...stereo, rest(song, stereo)], gains: zeros, picks: zeros.slice() };
}

const db1 = (x: number) => `${x < 0 ? "−" : ""}${num(Math.abs(x))}`;

/** Why Lacquer picked what it did, in a sentence or two. */
function reasons(picks: Pick[]): string {
  const moved = picks.filter((p) => p.db);
  if (!moved.length) return "Every part sits within the usual range for released music, so Lacquer left them at 0 dB.";
  return moved
    .map((p) => {
      // "Bass" takes a singular verb and pronoun; "vocals" and "drums" plural.
      const one = p.part === "bass";
      const side = p.db > 0 ? "below" : "above";
      const verb = p.db > 0 ? "raised" : "lowered";
      return (
        `${NAMES[p.part]} ${one ? "sits" : "sit"} at ${db1(p.level)} LU against the song, ${side} the usual ` +
        `${db1(p.range[0])} to ${db1(p.range[1])} LU for released music, so Lacquer ${verb} ${one ? "it" : "them"} ` +
        `${num(Math.abs(p.db))} dB.`
      );
    })
    .join(" ");
}

/** Measures the parts against the song and sets Lacquer's picks as their levels. */
async function autoPick(p: Parts): Promise<string> {
  const song = (await measure(p.of)).integratedLufs;
  const picks: Pick[] = [];
  for (const [s, name] of p.names.entries()) {
    if (name === "other" || name === "guitar" || name === "piano") continue;
    const pick = pickFor(name, (await measure(p.stems[s])).integratedLufs - song);
    picks.push(pick);
    p.picks[s] = pick.db;
  }
  p.gains = p.picks.slice();
  return reasons(picks);
}

async function split(): Promise<void> {
  const song = app.original;
  if (!song || busy) return;
  busy = true;
  progress({ kind: "download", loaded: 0, total: 1, part: 1, parts: 1 });
  view("work");
  try {
    const result = await splitStems(song, "six", progress);
    if (app.original !== song) return;
    $("balance-status").textContent = "Measuring the parts…";
    const found = toParts(song, result.sources, result.stems);
    const why = await autoPick(found);
    if (app.original !== song) return;
    parts = found;
    $("balance-note").textContent = why;
    showRows(parts);
    apply(parts);
  } catch (err) {
    if (app.original !== song) return;
    view("start");
    $("balance-error").textContent = `Couldn't split the song: ${err instanceof Error ? err.message : String(err)}`;
    $("balance-error").hidden = false;
  } finally {
    busy = false;
  }
}

/** Sets every part's level from `gains` (of the current parts), and redoes the master. */
function setAll(gains: (p: Parts) => number[]): void {
  if (!parts) return;
  parts.gains = gains(parts).slice();
  showRows(parts);
  apply(parts);
}

/** Forgets the parts, for a new song. */
export function resetBalance(): void {
  stopStems();
  busy = false;
  parts = undefined;
  app.balanced = undefined;
  $("balance-error").hidden = true;
  view("start");
}

export function initBalance(): void {
  $("balance-split").addEventListener("click", () => {
    $("balance-error").hidden = true;
    void split();
  });
  $("balance-cancel").addEventListener("click", resetBalance);
  $("balance-reset").addEventListener("click", () => setAll((p) => p.picks));
  $("balance-zero").addEventListener("click", () => setAll((p) => p.picks.map(() => 0)));
  view("start");
}

/** Store part names alongside gains so a different split cannot silently move the wrong part. */
export function balanceSnapshot(): Record<string, number> {
  if (!parts || !app.balanced) return {};
  return Object.fromEntries(parts.names.map((name, i) => [name, parts!.gains[i]]));
}

/** Whether a split is running now. */
export const balanceBusy = () => busy;

/** Restore the mix before the caller renders the saved mastering settings. False if the parts don't match. */
export function restoreBalance(gains: Record<string, number>): boolean {
  if (busy) return false;
  const names = Object.keys(gains);
  if (!parts) return !names.length;
  if (names.length && (names.length !== parts.names.length || !parts.names.every((name) => Object.hasOwn(gains, name))))
    return false;
  parts.gains = parts.names.map((name) => gains[name] ?? 0);
  showRows(parts);
  apply(parts, false);
  return true;
}
