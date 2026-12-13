/**
 * Automation lanes in the timeline: under a track whose A button is on, a lane
 * that draws its level or pan line through its points, with a picker for which
 * line and a button to clear it. Editing them is in auto-edit.ts.
 */

import { AUTO_RANGE, autoPoints, valueAt } from "../../studio/automation";
import type { AutoParam, Track } from "../../studio/model";
import { studio } from "../../studio/state";
import { el, panText } from "./strip";

/** The lane's height, and the space kept above and below the line's range, in px. */
export const LANE_PX = 56;
const PAD_PX = 6;
const SVG = "http://www.w3.org/2000/svg";

/** A value as it reads: dB for the level, left and right for the pan. */
export function valueText(param: AutoParam, v: number): string {
  if (param === "pan") return panText(v);
  return v <= AUTO_RANGE.volume[0] + 0.5 ? "−∞ dB" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(1)} dB`;
}

/** The y position of a value in the lane, in px. */
export function yOf(param: AutoParam, v: number): number {
  const [lo, hi] = AUTO_RANGE[param];
  return PAD_PX + (1 - (v - lo) / (hi - lo)) * (LANE_PX - 2 * PAD_PX);
}

/** The value at a y position in the lane. */
export function valueAtY(param: AutoParam, y: number): number {
  const [lo, hi] = AUTO_RANGE[param];
  return lo + (1 - (y - PAD_PX) / (LANE_PX - 2 * PAD_PX)) * (hi - lo);
}

function svgEl<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>) {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

/** Draws a track's line into its lane's SVG: the line, its points, a guide at 0 dB or the centre, and labels. */
export function drawLine(svg: SVGSVGElement, t: Track, param: AutoParam, widthPx: number): void {
  const pps = studio.pxPerSecond;
  const points = autoPoints(t, param);
  const guide = yOf(param, 0);
  const at = (time: number, v: number) => `${(time * pps).toFixed(1)},${yOf(param, v).toFixed(1)}`;
  const fallback = param === "pan" ? t.pan : 0;
  const coords = [
    at(0, valueAt(points, 0, fallback)),
    ...points.map((p) => at(p.time, p.value)),
    at(widthPx / pps, valueAt(points, Infinity, fallback)),
  ];
  svg.setAttribute("width", String(widthPx));
  const label = (text: string, v: number) =>
    Object.assign(svgEl("text", { class: "auto-label", x: 4, y: yOf(param, v) + 3 }), { textContent: text });
  const labels = param === "pan" ? [label("R", 0.8), label("L", -0.8)] : [label("0 dB", -7), label("−∞", -45)];
  svg.replaceChildren(
    svgEl("line", { class: "auto-guide", x1: 0, x2: widthPx, y1: guide, y2: guide }),
    ...labels,
    svgEl("polyline", { class: points.length ? "auto-line" : "auto-line unset", points: coords.join(" ") }),
    ...points.map((p, i) =>
      svgEl("circle", { class: "auto-point", cx: p.time * pps, cy: yOf(param, p.value), r: 5, "data-point": i }),
    ),
  );
}

/** The lane under a track, or nothing if its lane is hidden. */
export function autoRow(t: Track, seconds: number): HTMLElement | undefined {
  const param = t.showAuto;
  if (!param) return undefined;
  const row = el("div", "auto-row");
  row.dataset.track = t.id;
  row.dataset.param = param;
  const head = el("div", "auto-head");
  const pick = el("select", "auto-param");
  pick.setAttribute("aria-label", `${t.name} automation`);
  for (const [value, text] of [
    ["volume", "Volume"],
    ["pan", "Pan"],
  ]) {
    const o = el("option", "", text);
    o.value = value;
    o.selected = value === param;
    pick.append(o);
  }
  const clear = el("button", "track-btn auto-clear", "×");
  clear.type = "button";
  clear.title = "Remove every point";
  clear.setAttribute("aria-label", `Clear ${t.name}'s ${param} automation`);
  const shown = el("span", "auto-value mono");
  head.append(pick, clear, shown);
  const lane = el("div", "auto-lane");
  lane.title = "Click to add a point, drag to move it, double-click to remove it";
  const width = seconds * studio.pxPerSecond;
  lane.style.width = `${width}px`;
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("height", String(LANE_PX));
  drawLine(svg, t, param, width);
  lane.append(svg);
  row.append(head, lane);
  return row;
}
