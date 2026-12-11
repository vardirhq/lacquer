/** Pinching the tracks with two fingers zooms the timeline, around the point between them. */

import { $ } from "../../lib/dom";
import { zoom } from "./transport";

/** Ignore pinches smaller than this, as a ratio, so the view doesn't jitter. */
const MIN_STEP = 0.03;

const spread = (t: TouchList) => Math.abs(t[0].clientX - t[1].clientX);
const middle = (t: TouchList) => (t[0].clientX + t[1].clientX) / 2;

export function initPinch(): void {
  const arrange = $("arrange");
  let last = 0;
  arrange.addEventListener("touchstart", (e) => {
    if (e.touches.length === 2) last = spread(e.touches);
  });
  arrange.addEventListener(
    "touchmove",
    (e) => {
      if (e.touches.length !== 2) return;
      // Keep the browser from zooming the whole page.
      e.preventDefault();
      const now = spread(e.touches);
      if (last < 20 || now < 20) return void (last = now);
      const factor = now / last;
      if (Math.abs(factor - 1) < MIN_STEP) return;
      zoom(factor, middle(e.touches));
      last = now;
    },
    { passive: false },
  );
}
