/**
 * One set of listeners for every track control on the page: the headers, the
 * inspector and the mixer all mark their controls with `data-action` inside
 * an element with `data-track`, so a fader moved in one place moves in all.
 */

import { $ } from "../../lib/dom";
import type { Track } from "../../studio/model";
import { checkpoint } from "../../studio/history";
import { loadInstrument } from "../../studio/instruments";
import { changed, changedQuietly, studio } from "../../studio/state";
import { status } from "./status";
import { MIN_DB, panText, sendLabel, volumeText } from "./strip";
import { restart } from "./transport";

const trackOf = (id: string | undefined): Track | undefined => studio.project.tracks.find((t) => t.id === id);
const idOf = (e: Element) => e.closest<HTMLElement>("[data-track]")?.dataset.track;

let onSelect: () => void = () => {};
/** Whether the fader being dragged has been remembered for undo yet. */
let dragging = false;

/** Marks the selected track's header, lane and mixer strip, and redraws the inspector. */
export function select(id: string): void {
  studio.selected = id;
  for (const e of document.querySelectorAll<HTMLElement>(".track-row, .strip")) {
    e.classList.toggle("selected", e.dataset.track === id);
  }
  onSelect();
}

/** Shows a volume or pan value everywhere it appears, except in the control being moved. */
function sync(id: string, action: string, value: number, from?: Element): void {
  for (const box of document.querySelectorAll<HTMLElement>(`[data-track="${id}"]`)) {
    for (const r of box.querySelectorAll<HTMLInputElement>(`input[data-action="${action}"]`)) {
      if (r !== from) r.value = String(value);
    }
    for (const t of box.querySelectorAll<HTMLElement>(`[data-show="${action}"]`)) {
      t.textContent =
        action === "pan"
          ? panText(value)
          : action === "send" || action === "echo"
            ? sendLabel(action, value)
            : volumeText(value);
    }
  }
}

function setLevel(id: string, action: string, value: number, from?: Element): void {
  const t = trackOf(id);
  if (id === "master" && action === "volume") studio.project.masterDb = value;
  else if (id === "reverb" && action === "volume") studio.project.reverb.returnDb = value;
  else if (id === "delay" && action === "volume") studio.project.delay.returnDb = value;
  else if (t && action === "volume") t.volumeDb = value;
  else if (t && action === "send") t.fx.send = value;
  else if (t && action === "echo") t.fx.echo = value;
  else if (t && action === "pan") t.pan = value;
  else return;
  sync(id, action, value, from);
  changedQuietly();
}

function onClick(e: Event): void {
  const target = e.target as HTMLElement;
  const t = trackOf(idOf(target));
  const action = target.closest<HTMLElement>("button[data-action]")?.dataset.action;
  if (!t || (action !== "mute" && action !== "solo")) return;
  checkpoint();
  t[action] = !t[action];
  changed();
}

/** Plays an instrument track on another instrument, loading its samples if it has any. */
function setInstrument(t: Track, id: string): void {
  checkpoint();
  t.instrument = id;
  changed();
  restart();
  loadInstrument(id).then(
    () => changed(false),
    () => status("Couldn't load the instrument's sounds. Check your connection."),
  );
}

export function initControls(selected: () => void): void {
  onSelect = selected;
  const root = $("studio-app");
  root.addEventListener("click", onClick);
  root.addEventListener("pointerdown", (e) => {
    const id = idOf(e.target as HTMLElement);
    if (id && trackOf(id) && id !== studio.selected) select(id);
  });
  root.addEventListener("input", (e) => {
    const r = e.target as HTMLInputElement;
    const id = idOf(r);
    if (!id || !r.dataset.action || r.dataset.action === "rename") return;
    if (!dragging) checkpoint();
    dragging = true;
    setLevel(id, r.dataset.action, Number(r.value), r);
  });
  root.addEventListener("dblclick", (e) => {
    const r = e.target as HTMLInputElement;
    const id = idOf(r);
    if (!id || !r.matches("input[type=range][data-action]")) return;
    checkpoint();
    // Faders and pan go back to 0 (unity, centre); a send goes back to off.
    setLevel(id, r.dataset.action!, r.dataset.action === "send" || r.dataset.action === "echo" ? MIN_DB : 0);
  });
  root.addEventListener("change", (e) => {
    const input = e.target as HTMLInputElement;
    dragging = false;
    const t = trackOf(idOf(input));
    if (t && input.dataset.action === "instrument") return setInstrument(t, input.value);
    if (!t || input.dataset.action !== "rename") return;
    checkpoint();
    t.name = input.value.trim() || t.name;
    changed();
  });
}
