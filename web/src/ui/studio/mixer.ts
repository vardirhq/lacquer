/** The mixer: a channel strip per track, the reverb and delay returns and the master, below the tracks, and the level meters. */

import { $ } from "../../lib/dom";
import { studio } from "../../studio/state";
import { masterStrip, returnStrip, trackStrip } from "./strip";

/** Meter scale: the bottom of the meter, and how far it falls per frame once the level drops, in dB. */
const FLOOR_DB = -60;
const TOP_DB = 6;
const FALL_DB = 1.2;

const shown = new Map<string, number>();
let inputLevel: (id: string) => number | undefined = () => undefined;

/** Lets recording show the input's level on the armed track's meter. */
export function setInputLevel(fn: (id: string) => number | undefined): void {
  inputLevel = fn;
}

export function showMixer(): void {
  const mixer = $("mixer");
  if (mixer.hidden) return;
  const strips = studio.project.tracks.map(trackStrip);
  for (const s of strips) s.classList.toggle("selected", s.dataset.track === studio.selected);
  $("mixer-strips").replaceChildren(
    ...strips,
    returnStrip("reverb", studio.project.reverb.returnDb),
    returnStrip("delay", studio.project.delay.returnDb),
    masterStrip(studio.project.masterDb, studio.project.master),
  );
}

/** Moves every meter on the page to its strip's current level. */
export function showMeters(): void {
  for (const m of document.querySelectorAll<HTMLElement>("[data-meter]")) {
    const id = m.dataset.meter!;
    const peak = inputLevel(id) ?? studio.player.level(id);
    const db = peak > 0 ? 20 * Math.log10(peak) : FLOOR_DB;
    const level = Math.max(db, (shown.get(id) ?? FLOOR_DB) - FALL_DB, FLOOR_DB);
    shown.set(id, level);
    const fill = (level - FLOOR_DB) / (TOP_DB - FLOOR_DB);
    const axis = m.classList.contains("h") ? "scaleX" : "scaleY";
    (m.firstElementChild as HTMLElement).style.transform = `${axis}(${Math.min(1, fill).toFixed(3)})`;
    if (peak > 1) m.classList.add("over");
  }
}

/** Empties the meters, once playback stops. */
export function resetMeters(): void {
  shown.clear();
  for (const m of document.querySelectorAll<HTMLElement>("[data-meter]")) {
    (m.firstElementChild as HTMLElement).style.transform = m.classList.contains("h") ? "scaleX(0)" : "scaleY(0)";
    m.classList.remove("over");
  }
}
