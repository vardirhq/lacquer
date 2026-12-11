/** The tone chart: EQ gain (dB) against frequency on a log axis, in SVG. */

export interface Series {
  name: string;
  color: string;
  values: number[];
}

/** A shaded range behind the lines, such as the middle half of releases. */
export interface Band {
  name: string;
  lo: number[];
  hi: number[];
}

const BAND_FILL = "rgba(242, 181, 68, 0.14)";
const BAND_EDGE = "rgba(242, 181, 68, 0.45)";

const SVG = "http://www.w3.org/2000/svg";
const M = { top: 26, right: 52, bottom: 28, left: 40 };
const F_MIN = 20;
const F_MAX = 20_000;
const X_TICKS = [50, 100, 200, 500, 1000, 2000, 5000, 10_000];
/** Smallest gap between x-axis labels, in px. */
const LABEL_GAP = 44;
/** Smallest y range, and the grid step, in dB. */
const MIN_RANGE_DB = 6;
const STEP_DB = 3;
/** Smallest gap between y-axis labels, in px; grid lines are thinned to match. */
const MIN_ROW_PX = 16;
const GRID = "#26292c";
const ZERO = "#3a3d41";
const INK = "#8e9196";
const SURFACE = "#17191b";
const MONO = { fill: INK, "font-size": 11, "font-family": "JetBrains Mono, monospace" };

export const formatHz = (f: number) => (f >= 1000 ? `${+(f / 1000).toFixed(f >= 10_000 ? 0 : 2)} kHz` : `${f} Hz`);
export const formatDb = (v: number) => `${v < -0.05 ? "−" : v > 0.05 ? "+" : ""}${Math.abs(v).toFixed(1)} dB`;

/** The chart's size and scales. */
interface Frame {
  svg: SVGSVGElement;
  w: number;
  ih: number;
  iw: number;
  yMax: number;
  x: (f: number) => number;
  y: (db: number) => number;
}

function el<K extends keyof SVGElementTagNameMap>(name: K, attrs: Record<string, string | number>) {
  const e = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

function text(content: string, attrs: Record<string, string | number>): SVGTextElement {
  const t = el("text", { ...MONO, ...attrs });
  t.textContent = content;
  return t;
}

function frame(svg: SVGSVGElement, series: Series[], band?: Band): Frame {
  const w = svg.clientWidth || 800;
  const h = svg.clientHeight || 240;
  const iw = w - M.left - M.right;
  const ih = h - M.top - M.bottom;
  const values = [...series.flatMap((s) => s.values), ...(band ? [...band.lo, ...band.hi] : [])];
  const peak = Math.max(MIN_RANGE_DB, ...values.map(Math.abs));
  const yMax = Math.ceil(peak / STEP_DB) * STEP_DB;
  svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
  return {
    svg,
    w,
    iw,
    ih,
    yMax,
    x: (f) => M.left + (Math.log(f / F_MIN) / Math.log(F_MAX / F_MIN)) * iw,
    y: (db) => M.top + ((yMax - db) / (2 * yMax)) * ih,
  };
}

/** Hairline grid and axis labels, kept recessive. */
function drawGrid({ svg, iw, ih, yMax, x, y }: Frame): void {
  const step = STEP_DB * Math.max(1, Math.ceil(MIN_ROW_PX / ((ih * STEP_DB) / (2 * yMax))));
  for (let v = -yMax; v <= yMax; v += STEP_DB) {
    if (v % step !== 0) continue;
    const stroke = v === 0 ? ZERO : GRID;
    svg.append(el("line", { x1: M.left, x2: M.left + iw, y1: y(v), y2: y(v), stroke, "stroke-width": 1 }));
    const label = v === 0 ? "0" : `${v > 0 ? "+" : "−"}${Math.abs(v)}`;
    svg.append(text(label, { x: M.left - 8, y: y(v) + 4, "text-anchor": "end" }));
  }
  let lastX = -Infinity;
  for (const f of X_TICKS) {
    const px = x(f);
    svg.append(el("line", { x1: px, x2: px, y1: M.top, y2: M.top + ih, stroke: GRID, "stroke-width": 1 }));
    if (px - lastX < LABEL_GAP) continue;
    lastX = px;
    const label = f >= 1000 ? `${f / 1000}k` : String(f);
    svg.append(text(label, { x: px, y: M.top + ih + M.bottom - 8, "text-anchor": "middle" }));
  }
  svg.append(text("dB", { x: M.left - 8, y: 11, "text-anchor": "end" }));
}

/** One line per series, named at its right end when there are several. */
function drawLines({ svg, iw, x, y }: Frame, freqs: number[], series: Series[]): void {
  const ends: { y: number; name: string }[] = [];
  for (const s of series) {
    const d = s.values.map((v, i) => `${i ? "L" : "M"}${x(freqs[i]).toFixed(1)},${y(v).toFixed(1)}`).join("");
    const style = {
      fill: "none",
      stroke: s.color,
      "stroke-width": 2,
      "stroke-linejoin": "round",
      "stroke-linecap": "round",
    };
    // pathLength 1 lets CSS draw the line in with a dash offset.
    svg.append(el("path", { d, class: "series", pathLength: 1, ...style }));
    ends.push({ y: y(s.values[s.values.length - 1]), name: s.name });
  }
  if (series.length < 2) return;
  ends.sort((a, b) => a.y - b.y);
  for (let i = 1; i < ends.length; i++) ends[i].y = Math.max(ends[i].y, ends[i - 1].y + 14);
  for (const e of ends) {
    const attrs = {
      x: M.left + iw + 8,
      y: e.y + 4,
      fill: "#b9bbbe",
      "font-size": 12,
      "font-family": "Inter, sans-serif",
    };
    svg.append(text(e.name, attrs));
  }
}

function drawBand({ svg, x, y }: Frame, freqs: number[], band: Band): void {
  const pt = (v: number, i: number) => `${x(freqs[i]).toFixed(1)},${y(v).toFixed(1)}`;
  const top = band.hi.map((v, i) => `${i ? "L" : "M"}${pt(v, i)}`).join("");
  const last = band.lo.length - 1;
  const bottom = band.lo.map((_, k) => `L${pt(band.lo[last - k], last - k)}`).join("");
  svg.append(el("path", { d: `${top}${bottom}Z`, fill: BAND_FILL, stroke: "none" }));
  for (const edge of [band.lo, band.hi]) {
    const d = edge.map((v, i) => `${i ? "L" : "M"}${pt(v, i)}`).join("");
    svg.append(el("path", { d, fill: "none", stroke: BAND_EDGE, "stroke-width": 1 }));
  }
}

function fillTip(tip: HTMLElement, freq: number, series: Series[], i: number, band?: Band): void {
  const head = document.createElement("div");
  head.textContent = formatHz(freq);
  tip.replaceChildren(head);
  for (const s of series) {
    const row = document.createElement("div");
    const key = document.createElement("span");
    key.className = "tip-key";
    key.style.background = s.color;
    row.append(key, `${s.name} ${formatDb(s.values[i])}`);
    tip.append(row);
  }
  if (!band) return;
  const row = document.createElement("div");
  row.className = "muted";
  row.textContent = `${band.name} ${formatDb(band.lo[i])} to ${formatDb(band.hi[i])}`;
  tip.append(row);
}

/** Hover: a crosshair, ringed dots and a tooltip at the nearest band. */
function addHover(f: Frame, tip: HTMLElement, freqs: number[], series: Series[], band?: Band): void {
  const { svg, w, iw, ih, x, y } = f;
  const cross = el("line", { y1: M.top, y2: M.top + ih, stroke: "#5a5d61", "stroke-width": 1, visibility: "hidden" });
  const dots = series.map((s) =>
    el("circle", { r: 4, fill: s.color, stroke: SURFACE, "stroke-width": 2, visibility: "hidden" }),
  );
  const hit = el("rect", { x: M.left, y: M.top, width: iw, height: ih, fill: "transparent" });
  svg.append(cross, ...dots, hit);
  const marks = [cross, ...dots];
  hit.addEventListener("pointerleave", () => {
    marks.forEach((m) => m.setAttribute("visibility", "hidden"));
    tip.hidden = true;
  });
  hit.addEventListener("pointermove", (e) => {
    const rect = svg.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * w;
    let i = 0;
    for (let k = 1; k < freqs.length; k++) if (Math.abs(x(freqs[k]) - px) < Math.abs(x(freqs[i]) - px)) i = k;
    const cx = String(x(freqs[i]));
    cross.setAttribute("x1", cx);
    cross.setAttribute("x2", cx);
    dots.forEach((d, s) => {
      d.setAttribute("cx", cx);
      d.setAttribute("cy", String(y(series[s].values[i])));
    });
    marks.forEach((m) => m.setAttribute("visibility", "visible"));
    fillTip(tip, freqs[i], series, i, band);
    tip.hidden = false;
    // Beside the crosshair, flipped to the left near the right edge.
    const left = (x(freqs[i]) / w) * rect.width;
    const tw = tip.offsetWidth;
    const side = left + 12 + tw > rect.width ? left - tw - 12 : left + 12;
    tip.style.left = `${Math.min(Math.max(0, side), rect.width - tw)}px`;
  });
}

export function drawToneChart(svg: SVGSVGElement, tip: HTMLElement, freqs: number[], series: Series[], band?: Band) {
  const title = svg.querySelector("title");
  svg.replaceChildren(...(title ? [title] : []));
  const f = frame(svg, series, band);
  drawGrid(f);
  if (band) drawBand(f, freqs, band);
  drawLines(f, freqs, series);
  addHover(f, tip, freqs, series, band);
}
