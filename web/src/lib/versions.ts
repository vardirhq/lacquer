/** Small local mastering recipes. Source audio and rendered buffers never go into storage. */
import type { Settings } from "../engine/protocol";
import { version } from "../wasm/package.json";

const PREFIX = "lacquer.master.v1.";
export interface Recipe {
  settings: Settings;
  gains: Record<string, number>;
  reference?: string;
}

export interface Saved extends Recipe {
  name: string;
  engine: string;
  savedAt: number;
}

export const engineVersion = version;

function key(source?: string): string {
  return PREFIX + (source ?? "presets");
}

function valid(item: Saved): boolean {
  const s = item?.settings;
  return (
    typeof item?.name === "string" &&
    !!s &&
    [0, 1, 2, 3].includes(s.style) &&
    [-16, -14, -11, -9].includes(s.target) &&
    [-2, -1, -0.3].includes(s.ceiling) &&
    [0, 1, 2].includes(s.tone) &&
    [0, 1, 2].includes(s.glue) &&
    [0, 80, 120].includes(s.bass) &&
    [0, 1].includes(s.multiband) &&
    [0, 1, 2].includes(s.width) &&
    Number.isFinite(s.intensity) &&
    s.intensity >= 0 &&
    s.intensity <= 1.5 &&
    !!item.gains &&
    Object.values(item.gains).every((db) => Number.isFinite(db) && Math.abs(db) <= 4)
  );
}

export function saved(source?: string): Saved[] {
  const items: unknown = JSON.parse(localStorage.getItem(key(source)) ?? "[]");
  if (!Array.isArray(items) || !items.every(valid)) throw new Error("Unreadable mastering settings");
  return items;
}

export function store(items: Saved[], source?: string): void {
  if (items.length) localStorage.setItem(key(source), JSON.stringify(items));
  else localStorage.removeItem(key(source));
}
