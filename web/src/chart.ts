/** The tone-match chart: EQ gain (dB) against frequency on a log axis. */

export interface Series {
  name: string;
  color: string;
  values: number[];
}

const SVG = "http://www.w3.org/2000/svg";
const M = { top: 26, right: 52, bottom: 28, left: 40 };
const F_MIN = 20;
const F_MAX = 20_000;
const X_TICKS = [50, 100, 200, 500, 1000, 2000, 5000, 10_000];
const GRID = "#26292c";
const ZERO = "#3a3d41";
const INK = "#8e9196";
const SURFACE = "#17191b";

export const formatHz = (f: number) => (f >= 1000 ? `${+(f / 1000).toFixed(f >= 10_000 ? 0 : 2)} kHz` : `${f} Hz`);
export const formatDb = (v: number) => `${v < -0.05 ? "−" : v > 0.05 ? "+" : ""}${Math.abs(v).toFixed(1)} dB`;

function el<K extends keyof SVGElementTagNameMap>(name: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
  const e = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

export function drawToneChart(svg: SVGSVGElement, tip: HTMLElement, freqs: number[], series: Series[]): void {
  const title = svg.querySelector("title");
  svg.replaceChildren(...(title ? [title] : []));
  const w = svg.clientWidth || 800;
  const h = svg.clientHeight || 240;
  const iw = w - M.left - M.right;
  const ih = h - M.top - M.bottom;
  const peak = Math.max(6, ...series.flatMap((s) => s.values.map(Math.abs)));
  const yMax = Math.ceil(peak / 3) * 3;
  const x = (f: number) => M.left + (Math.log(f / F_MIN) / Math.log(F_MAX / F_MIN)) * iw;
  const y = (db: number) => M.top + ((yMax - db) / (2 * yMax)) * ih;
  svg.setAttribute("viewBox", `0 0 ${w} ${h}`);

  // Grid and axes: hairlines, recessive.
  for (let v = -yMax; v <= yMax; v += 3) {
    svg.append(el("line", { x1: M.left, x2: M.left + iw, y1: y(v), y2: y(v), stroke: v === 0 ? ZERO : GRID, "stroke-width": 1 }));
    const label = el("text", { x: M.left - 8, y: y(v) + 4, "text-anchor": "end", fill: INK, "font-size": 11, "font-family": "JetBrains Mono, monospace" });
    label.textContent = v === 0 ? "0" : `${v > 0 ? "+" : "−"}${Math.abs(v)}`;
    svg.append(label);
  }
  const minGap = 44;
  let lastX = -Infinity;
  for (const f of X_TICKS) {
    const px = x(f);
    svg.append(el("line", { x1: px, x2: px, y1: M.top, y2: M.top + ih, stroke: GRID, "stroke-width": 1 }));
    if (px - lastX < minGap) continue;
    lastX = px;
    const label = el("text", { x: px, y: h - 8, "text-anchor": "middle", fill: INK, "font-size": 11, "font-family": "JetBrains Mono, monospace" });
    label.textContent = f >= 1000 ? `${f / 1000}k` : String(f);
    svg.append(label);
  }
  const unit = el("text", { x: M.left - 8, y: 11, "text-anchor": "end", fill: INK, "font-size": 11, "font-family": "JetBrains Mono, monospace" });
  unit.textContent = "dB";
  svg.append(unit);

  // Lines, with the series name at the right end.
  const ends: { y: number; name: string }[] = [];
  for (const s of series) {
    const d = s.values.map((v, i) => `${i ? "L" : "M"}${x(freqs[i]).toFixed(1)},${y(v).toFixed(1)}`).join("");
    svg.append(el("path", { d, class: "series", pathLength: 1, fill: "none", stroke: s.color, "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" }));
    ends.push({ y: y(s.values[s.values.length - 1]), name: s.name });
  }
  if (series.length > 1) {
    ends.sort((a, b) => a.y - b.y);
    for (let i = 1; i < ends.length; i++) ends[i].y = Math.max(ends[i].y, ends[i - 1].y + 14);
    for (const e of ends) {
      const t = el("text", { x: M.left + iw + 8, y: e.y + 4, fill: "#b9bbbe", "font-size": 12, "font-family": "Inter, sans-serif" });
      t.textContent = e.name;
      svg.append(t);
    }
  }

  // Hover: crosshair, ringed dots and a tooltip at the nearest band.
  const cross = el("line", { y1: M.top, y2: M.top + ih, stroke: "#5a5d61", "stroke-width": 1, visibility: "hidden" });
  const dots = series.map((s) => el("circle", { r: 4, fill: s.color, stroke: SURFACE, "stroke-width": 2, visibility: "hidden" }));
  svg.append(cross, ...dots);
  const hit = el("rect", { x: M.left, y: M.top, width: iw, height: ih, fill: "transparent" });
  svg.append(hit);

  const hide = () => {
    cross.setAttribute("visibility", "hidden");
    dots.forEach((d) => d.setAttribute("visibility", "hidden"));
    tip.hidden = true;
  };
  hit.addEventListener("pointerleave", hide);
  hit.addEventListener("pointermove", (e) => {
    const rect = svg.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * w;
    let i = 0;
    for (let k = 1; k < freqs.length; k++) if (Math.abs(x(freqs[k]) - px) < Math.abs(x(freqs[i]) - px)) i = k;
    const cx = x(freqs[i]);
    cross.setAttribute("x1", String(cx));
    cross.setAttribute("x2", String(cx));
    cross.setAttribute("visibility", "visible");
    dots.forEach((d, s) => {
      d.setAttribute("cx", String(cx));
      d.setAttribute("cy", String(y(series[s].values[i])));
      d.setAttribute("visibility", "visible");
    });
    tip.replaceChildren();
    const head = document.createElement("div");
    head.textContent = formatHz(freqs[i]);
    tip.append(head);
    for (const s of series) {
      const row = document.createElement("div");
      const key = document.createElement("span");
      key.className = "tip-key";
      key.style.background = s.color;
      row.append(key, `${s.name} ${formatDb(s.values[i])}`);
      tip.append(row);
    }
    tip.hidden = false;
    const left = (cx / w) * rect.width;
    const tw = tip.offsetWidth;
    tip.style.left = `${Math.min(Math.max(0, left + 12 + tw > rect.width ? left - tw - 12 : left + 12), rect.width - tw)}px`;
  });
}
