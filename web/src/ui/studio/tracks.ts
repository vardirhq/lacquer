/** Track headers beside each lane: number, name, record arm, mute, solo and a small volume slider. */

import type { Track } from "../../studio/model";
import { studio } from "../../studio/state";
import { el, range, toggle } from "./strip";

export function trackHeader(t: Track, index: number): HTMLElement {
  const head = el("div", "track-head");
  const name = el("input", "track-name");
  name.value = t.name;
  name.dataset.action = "rename";
  name.setAttribute("aria-label", `Track ${index + 1} name`);
  const ms = el("div", "track-ms");
  const arm = el("button", "track-btn", "R");
  arm.type = "button";
  arm.dataset.action = "arm";
  arm.setAttribute("aria-pressed", String(studio.armed === t.id));
  arm.setAttribute("aria-label", `Arm ${t.name} for recording`);
  arm.title = "Arm for recording";
  // Instrument tracks can't record audio: their place is kept so the buttons line up.
  if (t.kind === "instrument") arm.style.visibility = "hidden";
  ms.append(arm, toggle("mute", t.mute, t.name), toggle("solo", t.solo, t.name));
  const volume = range("volume", t.volumeDb, `${t.name} volume`);
  volume.className = "";
  head.append(el("span", "track-num", String(index + 1)), name, ms, volume);
  return head;
}
