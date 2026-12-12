/** Showing and hiding the inspector and the mixer. The choice is remembered on this device. */

import { $ } from "../../lib/dom";
import { changed } from "../../studio/state";

const KEY = "lacquer.studio.panels";

type Panel = "inspector" | "mixer";

function remember(): void {
  const open = { inspector: !$("inspector").hidden, mixer: !$("mixer").hidden };
  try {
    localStorage.setItem(KEY, JSON.stringify(open));
  } catch {
    // Not remembered; the panels still work.
  }
}

export function setPanel(panel: Panel, open: boolean): void {
  $(panel).hidden = !open;
  $(`toggle-${panel}`).setAttribute("aria-pressed", String(open));
}

export function togglePanel(panel: Panel): void {
  setPanel(panel, $(panel).hidden === true);
  remember();
  // The tracks get wider or shorter, and the panel needs drawing.
  changed(false);
}

function openSaved(): void {
  let open = { inspector: true, mixer: false };
  try {
    open = { ...open, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
  } catch {
    // Use the defaults.
  }
  setPanel("inspector", open.inspector);
  setPanel("mixer", open.mixer);
}

/** Opens the panels as they were last left on a bigger screen. */
export function restorePanels(): void {
  openSaved();
  changed(false);
}

export function initPanels(): void {
  openSaved();
  $("toggle-inspector").addEventListener("click", () => togglePanel("inspector"));
  $("toggle-mixer").addEventListener("click", () => togglePanel("mixer"));
}
