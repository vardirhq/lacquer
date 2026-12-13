/**
 * The Match loudness page's tracks: what each measured, what was done to it,
 * and the plain-language lines that describe both.
 */

import type { Measured } from "../../engine/protocol";
import { num } from "../../lib/format";

/** True-peak ceiling in dBTP: the limiter keeps peaks of turned-up tracks under it. */
export const CEILING = -1;
/** Below this, a track counts as silent and can't be matched (LUFS). */
const SILENT_LUFS = -60;

export interface Track {
  file: File;
  before?: Measured;
  after?: { output: Measured; gainDb: number; limitedDb: number; blob: Blob };
  error?: string;
  /** Being measured or matched right now. */
  busy?: boolean;
}

/** A loudness target: a level in LUFS, or the quietest track's level. */
export type Target = number | "quietest";

export const usable = (t: Track): t is Track & { before: Measured } =>
  t.before !== undefined && t.before.integratedLufs > SILENT_LUFS;

/** The file's name without its extension. */
export const baseName = (file: File) => file.name.replace(/\.[^.]+$/, "");

/** The level every track goes to, in LUFS, or undefined until a track is measured. */
export function targetLufs(tracks: Track[], target: Target): number | undefined {
  if (target !== "quietest") return target;
  const levels = tracks.filter(usable).map((t) => t.before.integratedLufs);
  return levels.length ? Math.min(...levels) : undefined;
}

/** How far a track's true peaks would go over the ceiling at `lufs`, in dB (0 when they don't). */
const overBy = (m: Measured, lufs: number) => Math.max(0, m.truePeakDbtp + (lufs - m.integratedLufs) - CEILING);

/** One line on what matching to `target` will do across the tracks. */
export function plan(tracks: Track[], target: Target): string {
  const lufs = targetLufs(tracks, target);
  const ready = tracks.filter(usable);
  if (lufs === undefined || !ready.length) return "";
  const up = ready.filter((t) => t.before.integratedLufs < lufs - 0.05).length;
  const down = ready.filter((t) => t.before.integratedLufs > lufs + 0.05).length;
  const over = ready.map((t) => overBy(t.before, lufs)).filter((db) => db > 0);
  const to = `${num(lufs)} LUFS`;
  const parts = [`Every track to ${to}: ${up} turned up, ${down} turned down.`];
  if (over.length) {
    const worst = num(Math.max(...over));
    parts.push(`The limiter will hold peaks in ${over.length} of them, by at least ${worst} dB.`);
    if (Math.max(...over) > 3)
      parts.push("Past 3 dB it can be heard on drums; master those tracks or pick a lower level.");
  } else parts.push(`No peaks go over ${num(CEILING)} dBTP, so nothing is limited.`);
  return parts.join(" ");
}

/** What a track measured, in a few words. */
export function beforeText(t: Track): string {
  if (t.error) return t.error;
  if (!t.before) return t.busy ? "Measuring…" : "Waiting to be measured";
  if (!usable(t)) return "Silent, so it can't be matched";
  return `${num(t.before.integratedLufs)} LUFS · peak ${num(t.before.truePeakDbtp)} dBTP`;
}

/** What matching did to a track, in a few words. */
export function afterText(t: Track): string {
  if (!t.after) return t.busy && t.before ? "Matching…" : "";
  const { output, gainDb, limitedDb } = t.after;
  const turned =
    Math.abs(gainDb) < 0.05 ? "left as is" : `turned ${gainDb > 0 ? "up" : "down"} ${num(Math.abs(gainDb))} dB`;
  const limited = limitedDb > 0.05 ? `, peaks held by ${num(limitedDb)} dB` : "";
  return `Now ${num(output.integratedLufs)} LUFS: ${turned}${limited}`;
}
