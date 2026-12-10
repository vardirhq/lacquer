/** The listening test's three screens, and the score chart they share. */

import { type Summary, band } from "../../lib/blind";
import { $, reducedMotion, replay } from "../../lib/dom";
import { num } from "../../lib/format";

export type View = "setup" | "trial" | "done";
const VIEWS: View[] = ["setup", "trial", "done"];
const TITLES: Partial<Record<View, string>> = { trial: "trial-title", done: "done-title" };

export function show(view: View): void {
  for (const v of VIEWS) {
    const screen = $(`view-${v}`);
    if (v === view && screen.hidden) replay(screen, "enter");
    screen.hidden = v !== view;
  }
  window.scrollTo({ top: 0, behavior: reducedMotion() ? "auto" : "smooth" });
  const title = TITLES[view];
  if (title) $(title).focus({ preventScroll: true });
}

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text) e.textContent = text;
  return e;
}

/**
 * Mean scores as bars on the 0–100 scale, best first, with the 95%
 * interval as a whisker. `caption` says what the numbers are.
 */
export function scoreChart(summary: Summary[], caption: string): HTMLElement {
  const figure = el("figure", "scores");
  for (const s of summary) {
    const row = el("div", "score-row");
    const track = el("div", "score-track");
    const bar = el("span", "score-bar");
    bar.style.setProperty("--mean", `${s.mean}%`);
    const whisker = el("span", "score-ci");
    whisker.style.setProperty("--lo", `${Math.max(0, s.mean - s.ci95)}%`);
    whisker.style.setProperty("--hi", `${Math.min(100, s.mean + s.ci95)}%`);
    whisker.hidden = s.ci95 === 0;
    track.append(bar, whisker);
    const value = s.ci95 ? `${num(s.mean, 0)} ± ${num(s.ci95, 0)}` : num(s.mean, 0);
    row.append(el("span", "score-name", s.version), track, el("span", "score-value mono", value));
    row.title = `${s.version}: ${band(s.mean)}, from ${s.n} rating${s.n === 1 ? "" : "s"}`;
    figure.append(row);
  }
  figure.append(el("figcaption", "muted small", caption));
  return figure;
}

/** A plain table: a header row, then rows of text. */
export function table(head: string[], rows: (string | number)[][]): HTMLElement {
  const wrap = el("div", "table-wrap");
  const t = el("table", "values");
  const tr = el("tr");
  for (const h of head) tr.append(el("th", "", h));
  t.append(el("thead"));
  t.tHead!.append(tr);
  const body = el("tbody");
  for (const r of rows) {
    const row = el("tr");
    for (const c of r) row.append(el("td", "", String(c)));
    body.append(row);
  }
  t.append(body);
  wrap.append(t);
  return wrap;
}
