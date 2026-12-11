/** Cycle: drag across the strip above the ruler to set the range; click it, the button or C to turn cycle on or off. */

import { $ } from "../../lib/dom";
import { secondsPerBeat } from "../../studio/model";
import { checkpoint } from "../../studio/history";
import { changed, studio } from "../../studio/state";
import { drawCycle, snap } from "./ruler";
import { secondsAt } from "./timeline";
import { restart } from "./transport";

/** A drag shorter than this, in px, counts as a click. */
const CLICK_PX = 4;

export function toggleCycle(): void {
  checkpoint();
  const { cycle } = studio.project;
  cycle.on = !cycle.on;
  drawCycle();
  restart();
  changed();
}

function dragCycle(down: PointerEvent): void {
  const strip = $("cycle-strip");
  strip.setPointerCapture(down.pointerId);
  const anchor = snap(secondsAt(down.clientX));
  let moved = false;
  const move = (e: PointerEvent) => {
    if (!moved && Math.abs(e.clientX - down.clientX) < CLICK_PX) return;
    if (!moved) checkpoint();
    moved = true;
    const at = snap(secondsAt(e.clientX));
    const { cycle } = studio.project;
    const beat = secondsPerBeat(studio.project);
    [cycle.start, cycle.end] = at >= anchor ? [anchor, Math.max(at, anchor + beat)] : [at, anchor];
    cycle.on = true;
    drawCycle();
  };
  const up = () => {
    strip.removeEventListener("pointermove", move);
    if (!moved) return toggleCycle();
    restart();
    changed();
  };
  strip.addEventListener("pointermove", move);
  strip.addEventListener("pointerup", up, { once: true });
}

export function initCycle(): void {
  $("cycle").addEventListener("click", toggleCycle);
  $("cycle-strip").addEventListener("pointerdown", dragCycle);
}
