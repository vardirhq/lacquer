/**
 * Editing clips with the pointer. Drag a clip to move it, onto another track
 * too; drag its edges to trim it; drag the small handles at its top corners
 * to fade it in or out. Moves and trims snap to the grid; hold Alt (Option) to
 * place freely. Each drag is one step to undo.
 *
 * On touch screens a swipe over a clip scrolls, so a tap selects it first;
 * then it can be dragged. Phones only select: editing needs a bigger screen.
 */

import { $ } from "../../lib/dom";
import { findClip, moveClip, setFade, trimEnd, trimStart } from "../../studio/edit";
import { checkpoint } from "../../studio/history";
import type { Clip, Track } from "../../studio/model";
import { changed, studio } from "../../studio/state";
import { select } from "./controls";
import { snap } from "./ruler";
import { drawWave, secondsAt } from "./timeline";
import { restart } from "./transport";

/** Movement under this many px is a click, not a drag. */
const DRAG_PX = 3;
/** Screens this small play and mix but don't edit clips by touch. Keep in step with studio.css. */
const PHONE = matchMedia("(max-width: 640px), (max-height: 500px)");

type Part = "move" | "trimStart" | "trimEnd" | "fadeIn" | "fadeOut";

interface Drag {
  part: Part;
  clip: Clip;
  el: HTMLElement;
  /** Seconds between the clip's start and where it was grabbed. */
  grab: number;
  x: number;
  y: number;
  moved: boolean;
}

/** Selects a clip (and its track), or none with "". */
export function selectClip(id: string): void {
  studio.selectedClip = id;
  for (const c of document.querySelectorAll<HTMLElement>(".clip"))
    c.classList.toggle("selected", c.dataset.clip === id);
  const found = id ? findClip(studio.project, id) : undefined;
  select(found?.track.id ?? studio.selected);
}

/** The track whose row is under a pointer's y position. */
function trackAt(clientY: number): Track | undefined {
  for (const row of document.querySelectorAll<HTMLElement>(".track-row")) {
    const r = row.getBoundingClientRect();
    if (clientY >= r.top && clientY < r.bottom) return studio.project.tracks.find((t) => t.id === row.dataset.track);
  }
  return undefined;
}

/** Shows the clip where its data now says it is, while dragging. */
function place(d: Drag, redraw: boolean): void {
  const pps = studio.pxPerSecond;
  d.el.style.left = `${d.clip.start * pps}px`;
  d.el.style.width = `${d.clip.duration * pps}px`;
  d.el.querySelector<HTMLElement>(".fade-in")!.style.left = `${d.clip.fadeIn * pps}px`;
  d.el.querySelector<HTMLElement>(".fade-out")!.style.right = `${d.clip.fadeOut * pps}px`;
  if (redraw) drawWave(d.el.querySelector("canvas")!, d.clip, d.clip.duration * pps);
}

function dragTo(d: Drag, e: PointerEvent): void {
  const p = studio.project;
  const at = secondsAt(e.clientX);
  const c = d.clip;
  if (d.part === "move") {
    const to = trackAt(e.clientY) ?? findClip(p, c.id)!.track;
    moveClip(p, c.id, to, snap(at - d.grab, e.altKey));
    // Shift it into the row under the pointer; the redraw after the drag puts it in that lane.
    const row = document.querySelector(`.track-row[data-track="${to.id}"]`)!;
    const dy = row.getBoundingClientRect().top - d.el.parentElement!.getBoundingClientRect().top;
    d.el.style.transform = dy ? `translateY(${dy}px)` : "";
  }
  if (d.part === "trimStart") trimStart(c, snap(at, e.altKey));
  if (d.part === "trimEnd") trimEnd(p, c, snap(at, e.altKey));
  if (d.part === "fadeIn") setFade(c, "fadeIn", at - c.start);
  if (d.part === "fadeOut") setFade(c, "fadeOut", c.start + c.duration - at);
  place(d, d.part !== "move");
}

function startDrag(e: PointerEvent, el: HTMLElement): void {
  const found = findClip(studio.project, el.dataset.clip!);
  if (!found) return;
  const wasSelected = studio.selectedClip === found.clip.id;
  selectClip(found.clip.id);
  if (e.pointerType !== "mouse" && (!wasSelected || PHONE.matches)) return;
  const target = e.target as HTMLElement;
  const part = (target.dataset.part as Part | undefined) ?? "move";
  const grab = secondsAt(e.clientX) - found.clip.start;
  const d: Drag = { part, clip: found.clip, el, grab, x: e.clientX, y: e.clientY, moved: false };
  el.setPointerCapture(e.pointerId);
  const move = (m: PointerEvent) => {
    if (!d.moved && Math.hypot(m.clientX - d.x, m.clientY - d.y) < DRAG_PX) return;
    if (!d.moved) checkpoint();
    d.moved = true;
    dragTo(d, m);
  };
  const up = () => {
    el.removeEventListener("pointermove", move);
    el.removeEventListener("pointerup", up);
    el.removeEventListener("lostpointercapture", up);
    if (!d.moved) return;
    changed();
    restart();
  };
  el.addEventListener("pointermove", move);
  el.addEventListener("pointerup", up);
  el.addEventListener("lostpointercapture", up);
}

export function initClips(): void {
  $("lanes").addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    const el = (e.target as HTMLElement).closest<HTMLElement>(".clip");
    if (el) startDrag(e, el);
    else if ((e.target as HTMLElement).closest(".lane")) selectClip("");
  });
}
