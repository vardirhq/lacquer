/** Switching between the three screens: empty, processing and results. */

import { $, reducedMotion, replay } from "../lib/dom";
import { startTicker } from "./playback";

export type View = "empty" | "processing" | "results";
const VIEWS: View[] = ["empty", "processing", "results"];

export function show(view: View): void {
  for (const v of VIEWS) {
    const el = $(`view-${v}`);
    const visible = v === view;
    // Panels rise in, staggered, whenever a screen appears.
    if (visible && el.hidden) replay(el, "enter");
    el.hidden = !visible;
  }
  window.scrollTo({ top: 0, behavior: reducedMotion() ? "auto" : "smooth" });
  if (view === "processing") $("proc-title").focus({ preventScroll: true });
  if (view === "results") {
    $("results-title").focus({ preventScroll: true });
    startTicker();
  }
}

/** Goes back to the empty screen with an error under the drop zone. */
export function showEmptyError(text: string): void {
  show("empty");
  const error = $("empty-error");
  error.textContent = text;
  error.hidden = false;
}

export function clearEmptyError(): void {
  $("empty-error").hidden = true;
}
