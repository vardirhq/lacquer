/** Track headers beside each lane: number, name, mute, solo and a small volume slider. */

import type { Track } from "../../studio/model";
import { el, range, toggle } from "./strip";

export function trackHeader(t: Track, index: number): HTMLElement {
  const head = el("div", "track-head");
  const name = el("input", "track-name");
  name.value = t.name;
  name.dataset.action = "rename";
  name.setAttribute("aria-label", `Track ${index + 1} name`);
  const ms = el("div", "track-ms");
  ms.append(toggle("mute", t.mute, t.name), toggle("solo", t.solo, t.name));
  const volume = range("volume", t.volumeDb, `${t.name} volume`);
  volume.className = "";
  head.append(el("span", "track-num", String(index + 1)), name, ms, volume);
  return head;
}
