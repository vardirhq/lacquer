/** The Analyzer's report: the verdict, the checks, the tone chart and every measurement. */

import type { Inspection } from "../../engine/inspect";
import type { StyleIndex } from "../../engine/protocol";
import { $, replay } from "../../lib/dom";
import { num } from "../../lib/format";
import { drawToneChart } from "../chart";
import { checks, styleName, verdict, type Check } from "./checks";

const MID_COLOR = "#f0582a";
/** Bands the tone chart shows: 31.5 Hz to 16 kHz, where releases are measured reliably. */
const FIRST_BAND = 2;
const LAST_BAND = 29;
const pick = (xs: number[]) => xs.slice(FIRST_BAND, LAST_BAND + 1);
const MARKS = { good: "✓", note: "!", fix: "!" };
/** A beat at least this regular is called steady. */
const STEADY_PULSE = 0.5;

function checkItem(c: Check): HTMLLIElement {
  const li = document.createElement("li");
  li.className = `check check-${c.status}`;
  const mark = document.createElement("span");
  mark.className = "check-mark";
  mark.setAttribute("aria-hidden", "true");
  mark.textContent = MARKS[c.status];
  const body = document.createElement("div");
  const title = document.createElement("span");
  title.className = "check-title";
  const status = { good: "", note: "Worth a look: ", fix: "To fix: " }[c.status];
  title.textContent = c.title;
  const hidden = document.createElement("span");
  hidden.className = "visually-hidden";
  hidden.textContent = status;
  const text = document.createElement("p");
  text.textContent = c.text;
  body.append(hidden, title, text);
  li.append(mark, body);
  return li;
}

function metric(name: string, value: string, usual = ""): HTMLDivElement {
  const div = document.createElement("div");
  div.className = "metric";
  const dt = document.createElement("dt");
  dt.textContent = name;
  const dd = document.createElement("dd");
  dd.textContent = value;
  div.append(dt, dd);
  if (usual) {
    const u = document.createElement("dd");
    u.className = "metric-usual";
    u.textContent = usual;
    div.append(u);
  }
  return div;
}

const usual = (r: number[], unit: string) => `Usual: ${num(r[0])} to ${num(r[2])} ${unit}`;

function showMetrics(m: Inspection, style: StyleIndex): void {
  const s = m.styles[style];
  const l = m.loudness;
  const beat = m.pulse >= STEADY_PULSE ? "steady beat" : "loose or no beat";
  $("metrics").replaceChildren(
    metric("Loudness", `${num(l.integratedLufs)} LUFS`, usual(s.lufs, "LUFS")),
    metric("Loudness range", `${num(l.loudnessRangeLu)} LU`),
    metric("True peak", `${num(l.truePeakDbtp, 1, true)} dBTP`),
    metric("Sample peak", `${num(l.samplePeakDbfs, 1, true)} dBFS`),
    metric("Peak to loudness", `${num(m.plrDb)} dB`, usual(s.plr, "dB")),
    metric("Crest factor", `${num(m.crestDb)} dB`),
    metric("Clipped runs", String(m.clippedRuns)),
    metric("Width (side to mid)", `${num(m.widthDb)} dB`, usual(s.width, "dB")),
    metric("Bass width, below 120 Hz", `${num(m.bassWidthDb)} dB`),
    metric("Lost in mono", `${num(m.monoLossDb)} dB`),
    metric("Correlation", num(m.correlation, 2)),
    metric("Tempo", `${Math.round(m.tempoBpm)} BPM`, beat),
  );
}

function showTone(m: Inspection, style: StyleIndex): void {
  const s = m.styles[style];
  const median = pick(s.median);
  const track = pick(m.mid).map((v, i) => v - median[i]);
  const band = {
    name: "Usual",
    lo: pick(s.p25).map((v, i) => v - median[i]),
    hi: pick(s.p75).map((v, i) => v - median[i]),
  };
  $("tone-caption").textContent =
    `Your track against the average of ${s.tracks.toLocaleString("en")} released ${styleName(style)} tracks. Above the line is more than usual, below is less.`;
  drawToneChart(
    $<SVGSVGElement & HTMLElement>("tone-svg"),
    $("tone-tip"),
    pick(m.bandCenters),
    [{ name: "This track", color: MID_COLOR, values: track }],
    band,
  );
  replay($("tone-chart"), "draw");
}

/** Shows the whole report, comparing with `style`. */
export function showReport(m: Inspection, style: StyleIndex): Check[] {
  const list = checks(m, style);
  const line = verdict(list);
  $("verdict").textContent = line;
  const heard = m.genre ? `It sounds closest to ${m.genre}. ` : "";
  const picked = style === m.style ? "" : " (your choice)";
  const tracks = m.styles[style].tracks.toLocaleString("en");
  $("compared").textContent = `${heard}Compared with ${tracks} released ${styleName(style)} tracks${picked}.`;
  for (const chip of $("compare").querySelectorAll<HTMLElement>(".chip")) {
    chip.setAttribute("aria-pressed", String(Number(chip.dataset.value) === style));
  }
  $("checks").replaceChildren(...list.map(checkItem));
  showTone(m, style);
  showMetrics(m, style);
  return list;
}
