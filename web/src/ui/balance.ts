/**
 * The Balance panel: splits the song into its parts (the six-stem model, as the Stems page's Automatic) so each
 * part's level can be changed before mastering. The parts add up to the song exactly ("other" is the song less the
 * rest), so with every slider at 0 dB the master is the same as without Balance, and a part the model put in the
 * wrong stem only gets that stem's (small) change.
 */

import { splitStems, stopStems, type StemsProgress } from "../engine/stems";
import type { Decoded, Stereo } from "../lib/audio";
import { $ } from "../lib/dom";
import { num } from "../lib/format";
import { app } from "../state";
import { rest } from "../stems/sum";
import { refresh } from "./adjust";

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
}

let parts: Parts | undefined;
let busy = false;

function view(which: "start" | "work" | "rows"): void {
  $("balance-start").hidden = which !== "start";
  $("balance-work").hidden = which !== "work";
  $("balance-rows").hidden = which !== "rows";
  $("balance-reset").hidden = which !== "rows";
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
    text = `Splitting ${where}: ${Math.floor(fraction * 100)}% done.`;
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
function apply(p: Parts): void {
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
  $<HTMLButtonElement>("balance-reset").disabled = !text;
  refresh();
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
  const input = Object.assign(document.createElement("input"), { type: "range", id, value: String(p.gains[s]) });
  Object.assign(input, { min: String(-RANGE_DB), max: String(RANGE_DB), step: String(STEP_DB) });
  const show = () => {
    const db = Number(input.value);
    out.textContent = signed(db);
    input.setAttribute("aria-valuetext", signed(db));
    const at = (db + RANGE_DB) / (2 * RANGE_DB);
    input.style.setProperty("--lo", `${Math.min(at, 0.5) * 100}%`);
    input.style.setProperty("--hi", `${Math.max(at, 0.5) * 100}%`);
  };
  input.addEventListener("input", show);
  input.addEventListener("change", () => {
    p.gains[s] = Number(input.value);
    apply(p);
  });
  show();
  head.append(label, out);
  slider.append(input);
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
  return { of: song, names, stems: [...stereo, rest(song, stereo)], gains: names.map(() => 0) };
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
    parts = toParts(song, result.sources, result.stems);
    showRows(parts);
  } catch (err) {
    if (app.original !== song) return;
    view("start");
    $("balance-error").textContent = `Couldn't split the song: ${err instanceof Error ? err.message : String(err)}`;
    $("balance-error").hidden = false;
  } finally {
    busy = false;
  }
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
  $("balance-reset").addEventListener("click", () => {
    if (!parts) return;
    parts.gains.fill(0);
    showRows(parts);
    apply(parts);
  });
  view("start");
}
