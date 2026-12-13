/**
 * Editing automation lanes with the pointer: click or tap an empty place to
 * add a point there and drag it into place, drag a point to move it (its time
 * snaps to the grid; hold Alt to place freely), double-click a point to
 * remove it. Each is one step to undo. The A button on a track shows or hides
 * its lane; the lane's picker chooses the level or the pan line.
 */

import { $ } from "../../lib/dom";
import { addPoint, autoPoints, clearLine, movePoint, removePoint } from "../../studio/automation";
import { checkpoint } from "../../studio/history";
import type { AutoParam, AutoPoint, Track } from "../../studio/model";
import { changed, studio } from "../../studio/state";
import { drawLine, valueAtY, valueText, yOf } from "./auto-lane";
import { snap } from "./ruler";
import { restart } from "./transport";

interface Drag {
  /** Whether the project was remembered for undo yet: at once for a new point, on the first move for another. */
  saved: boolean;
  track: Track;
  param: AutoParam;
  point: AutoPoint;
  lane: HTMLElement;
}

let drag: Drag | undefined;
/** On a touch screen a swipe over a lane scrolls: a point is added on a tap instead, where it was. */
let tap: { x: number; y: number; lane: HTMLElement } | undefined;
/** A point within this many px of the pointer is grabbed. */
const REACH_PX = 9;
/** A tap moves less than this, in px. */
const TAP_PX = 8;

/** The lane's track and line for an element inside it. */
function laneOf(target: Element): { row: HTMLElement; track: Track; param: AutoParam } | undefined {
  const row = target.closest<HTMLElement>(".auto-row");
  const track = studio.project.tracks.find((t) => t.id === row?.dataset.track);
  return row && track ? { row, track, param: row.dataset.param as AutoParam } : undefined;
}

/** Moves the dragged point under the pointer and redraws its lane. */
function follow(d: Drag, e: PointerEvent): void {
  if (!d.saved) checkpoint();
  d.saved = true;
  const r = d.lane.getBoundingClientRect();
  const time = snap((e.clientX - r.left) / studio.pxPerSecond, e.altKey);
  movePoint(d.track, d.param, d.point, time, valueAtY(d.param, e.clientY - r.top));
  drawLine(d.lane.querySelector("svg")!, d.track, d.param, r.width);
  const shown = d.lane.parentElement!.querySelector(".auto-value");
  if (shown) shown.textContent = valueText(d.param, d.point.value);
}

function start(e: PointerEvent): void {
  const lane = (e.target as Element).closest<HTMLElement>(".auto-lane");
  const found = lane && laneOf(lane);
  if (!lane || !found || e.button !== 0) return;
  const index = (e.target as Element).closest<SVGElement>(".auto-point")?.dataset.point;
  if (index === undefined && e.pointerType === "touch") {
    tap = { x: e.clientX, y: e.clientY, lane };
    return;
  }
  const r = lane.getBoundingClientRect();
  const existing = index !== undefined ? autoPoints(found.track, found.param)[Number(index)] : undefined;
  if (!existing) checkpoint();
  const point =
    existing ?? addPoint(found.track, found.param, snap((e.clientX - r.left) / studio.pxPerSecond, e.altKey), 0);
  e.preventDefault();
  drag = { saved: !existing, track: found.track, param: found.param, point, lane };
  lane.setPointerCapture(e.pointerId);
  if (!existing) follow(drag, e);
}

/** Adds a point where a touch landed, if it was a tap rather than a swipe. */
function tapped(e: PointerEvent): void {
  const t = tap;
  tap = undefined;
  const found = t && laneOf(t.lane);
  if (!t || !found || Math.hypot(e.clientX - t.x, e.clientY - t.y) > TAP_PX) return;
  const r = t.lane.getBoundingClientRect();
  checkpoint();
  addPoint(found.track, found.param, snap((t.x - r.left) / studio.pxPerSecond), valueAtY(found.param, t.y - r.top));
  changed();
  restart();
}

function end(e?: PointerEvent): void {
  if (tap && e) return tapped(e);
  if (!drag) return;
  const moved = drag.saved;
  drag = undefined;
  if (!moved) return;
  changed();
  restart();
}

/** The point nearest a pointer in a lane, if one is within reach. */
function pointNear(lane: HTMLElement, t: Track, param: AutoParam, e: MouseEvent): AutoPoint | undefined {
  const r = lane.getBoundingClientRect();
  const [x, y] = [e.clientX - r.left, e.clientY - r.top];
  let best: AutoPoint | undefined;
  let bestPx = REACH_PX;
  for (const p of autoPoints(t, param)) {
    const px = Math.hypot(p.time * studio.pxPerSecond - x, yOf(param, p.value) - y);
    if (px < bestPx) [best, bestPx] = [p, px];
  }
  return best;
}

/** Double-click removes a point. Found by position: the first click redrew the lane. */
function remove(e: MouseEvent): void {
  const lane = (e.target as Element).closest<HTMLElement>(".auto-lane");
  const found = lane && laneOf(lane);
  const point = found && pointNear(lane, found.track, found.param, e);
  if (!found || !point) return;
  checkpoint();
  removePoint(found.track, found.param, point);
  changed();
  restart();
}

/** The A button, the line picker and the clear button. */
function controls(e: Event): void {
  const target = e.target as HTMLElement;
  const toggle = target.closest<HTMLElement>("[data-auto]");
  const t = studio.project.tracks.find((x) => x.id === toggle?.dataset.auto);
  if (t) {
    t.showAuto = t.showAuto ? undefined : "volume";
    return changed();
  }
  const found = laneOf(target);
  if (!found || !target.closest(".auto-clear")) return;
  checkpoint();
  clearLine(found.track, found.param);
  changed();
  restart();
}

export function initAutoEdit(): void {
  const lanes = $("lanes");
  lanes.addEventListener("pointerdown", start);
  lanes.addEventListener("pointermove", (e) => {
    if (drag && e.buttons) follow(drag, e);
  });
  lanes.addEventListener("pointerup", end);
  lanes.addEventListener("pointercancel", () => {
    tap = undefined;
    end();
  });
  lanes.addEventListener("dblclick", remove);
  lanes.addEventListener("click", controls);
  lanes.addEventListener("change", (e) => {
    const target = e.target as HTMLSelectElement;
    const found = target.classList.contains("auto-param") ? laneOf(target) : undefined;
    if (!found) return;
    found.track.showAuto = target.value as AutoParam;
    changed();
  });
}
