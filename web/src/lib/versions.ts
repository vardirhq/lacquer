/**
 * Saved mastering settings, in this browser's local storage: a song's
 * versions (kept under a fingerprint of its file) and presets for any song.
 * Only settings and Balance's levels are kept, never audio. Each saved item
 * is read on its own: one that can't be read is skipped, and a setting
 * Adjust no longer offers is left out, so the song's current value is used.
 */

import type { Settings } from "../engine/protocol";
import wasmUrl from "../wasm/engine_bg.wasm?url";

export type Kind = "version" | "preset";

export interface Recipe {
  settings: Partial<Settings>;
  /** Balance's level for each part, in dB, by name; empty when Balance moved nothing. */
  gains: Record<string, number>;
  /** The reference track's fingerprint, when the tone matched one. */
  reference?: string;
}

export interface Saved extends Recipe {
  name: string;
  engine: string;
  savedAt: number;
}

const PREFIX = "lacquer.master.v1.";
const PRESETS = "presets";
/** Balance's range. */
const MAX_GAIN_DB = 4;
/** The intensity slider counts in percent. */
const PERCENT = 100;

/** The engine's build: the hash Vite puts in the engine's file name, which changes only when the engine does. */
export const engineVersion = /engine_bg-([\w-]+)\.wasm/.exec(wasmUrl)?.[1] ?? "dev";

/** Whether Adjust offers `value` for `key`: one of its chips, or within the intensity slider. */
function offered(key: string, value: unknown): value is number {
  if (typeof value !== "number" || !Number.isFinite(value)) return false;
  if (key === "intensity") {
    const slider = document.getElementById("intensity") as HTMLInputElement | null;
    return !!slider && value * PERCENT >= Number(slider.min) && value * PERCENT <= Number(slider.max);
  }
  const chips = document.querySelectorAll<HTMLElement>(`[data-setting="${key}"] [data-value]`);
  return [...chips].some((chip) => Number(chip.dataset.value) === value);
}

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

/** One saved item, or undefined if it can't be read. */
function parse(x: unknown): Saved | undefined {
  if (!isObject(x) || typeof x.name !== "string" || !x.name || !isObject(x.settings) || !isObject(x.gains)) return;
  const gains = Object.entries(x.gains);
  if (!gains.every(([, db]) => typeof db === "number" && Math.abs(db) <= MAX_GAIN_DB)) return;
  const settings = Object.fromEntries(Object.entries(x.settings).filter(([k, v]) => offered(k, v)));
  return {
    name: x.name,
    settings: settings as Partial<Settings>,
    gains: Object.fromEntries(gains) as Record<string, number>,
    reference: typeof x.reference === "string" ? x.reference : undefined,
    engine: typeof x.engine === "string" ? x.engine : "",
    savedAt: typeof x.savedAt === "number" ? x.savedAt : 0,
  };
}

/** Where a song's versions or the presets are kept: `song` is the file's fingerprint. */
export const keyFor = (kind: Kind, song?: string) => (kind === "preset" ? PRESETS : song);

/** The items kept under `key`, and how many couldn't be read. Throws if the browser refuses local storage. */
export function loadSaved(key: string): { items: Saved[]; skipped: number } {
  let raw: unknown;
  try {
    raw = JSON.parse(localStorage.getItem(PREFIX + key) ?? "[]");
  } catch (err) {
    if (err instanceof SyntaxError) return { items: [], skipped: 1 };
    throw err;
  }
  if (!Array.isArray(raw)) return { items: [], skipped: 1 };
  const items = raw.map(parse).filter((x): x is Saved => x !== undefined);
  return { items, skipped: raw.length - items.length };
}

export function storeSaved(key: string, items: Saved[]): void {
  if (items.length) localStorage.setItem(PREFIX + key, JSON.stringify(items));
  else localStorage.removeItem(PREFIX + key);
}
