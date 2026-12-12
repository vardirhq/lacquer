/**
 * Studio on phones: its own views instead of the desktop window. An app bar
 * (the project and Export), one view at a time chosen in a tab bar (Tracks,
 * Timeline, Mixer), and the transport above the tabs. studio-mobile.css lays
 * them out; this switches the views and wires the phone-only buttons.
 */

import { $ } from "../../lib/dom";
import { changed, onChange, studio } from "../../studio/state";
import { initCards, showCards } from "./mobile-tracks";
import { restorePanels, setPanel } from "./panels";

/** Keep in step with the media query in studio-mobile.css. */
export const PHONE = matchMedia("(max-width: 640px), (max-height: 500px)");

type View = "tracks" | "timeline" | "mixer";
const VIEW_KEY = "lacquer.studio.mview";

export function setView(view: View): void {
  $("studio-app").dataset.mview = view;
  for (const tab of document.querySelectorAll<HTMLElement>(".m-tabs [data-mview]"))
    tab.setAttribute("aria-selected", String(tab.dataset.mview === view));
  try {
    localStorage.setItem(VIEW_KEY, view);
  } catch {
    // Not remembered; the views still work.
  }
  // The mixer draws only while it is open: on a phone, while its view shows.
  if (PHONE.matches) setPanel("mixer", view === "mixer");
  changed(false);
}

function savedView(): View {
  try {
    const v = localStorage.getItem(VIEW_KEY);
    if (v === "timeline" || v === "mixer") return v;
  } catch {
    // Start on Tracks.
  }
  return "tracks";
}

export function initMobile(): void {
  onChange(showCards);
  onChange(() => ($("m-project-name").textContent = studio.project.name));
  initCards();
  for (const tab of document.querySelectorAll<HTMLElement>(".m-tabs [data-mview]"))
    tab.addEventListener("click", () => setView(tab.dataset.mview as View));
  $("m-project").addEventListener("click", () => $("project-menu").click());
  $("m-export").addEventListener("click", () => $("export").click());
  $("m-add-audio").addEventListener("click", () => $<HTMLInputElement>("file").click());
  $("m-rec-settings").addEventListener("click", () => $("rec-open-settings").click());
  PHONE.addEventListener("change", () => (PHONE.matches ? setView(savedView()) : restorePanels()));
  if (PHONE.matches) setView(savedView());
}
