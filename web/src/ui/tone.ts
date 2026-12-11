/** The tone panel: a chart and table of the EQ Lacquer applied. */

import type { Report, Settings } from "../engine/protocol";
import { $, replay } from "../lib/dom";
import { lower } from "../lib/format";
import { app, STYLE_NAMES } from "../state";
import { drawToneChart, formatDb, formatHz, type Series } from "./chart";
import { eqIsFlat } from "./summary";

// Chart series colours, validated for dark mode and colour-blind separation
// (also in styles/base.css as --eq-mid and --eq-side).
const MID_COLOR = "#f0582a";
const SIDE_COLOR = "#4f8fea";

function series(r: Report): Series[] {
  const out: Series[] = [{ name: "Mid", color: MID_COLOR, values: r.eqMid }];
  const sideDiffers = r.eqSide.some((v, i) => Math.abs(v - r.eqMid[i]) > 0.01);
  if (sideDiffers && r.eqSide.some((v) => Math.abs(v) > 0.01)) {
    out.push({ name: "Side", color: SIDE_COLOR, values: r.eqSide });
  }
  return out;
}

function row(cells: string[], head = false): HTMLTableRowElement {
  const tr = document.createElement("tr");
  for (const c of cells) {
    const td = document.createElement(head ? "th" : "td");
    td.textContent = c;
    tr.append(td);
  }
  return tr;
}

export function showTone(r: Report, s: Settings): void {
  const panel = $("tone-panel");
  panel.hidden = eqIsFlat(r);
  if (panel.hidden) return;
  $("tone-heading").textContent = s.tone === 2 ? "Tone match" : "Auto tone";
  $("tone-caption").textContent =
    s.tone === 2
      ? `The EQ that moved your mix toward “${app.reference?.name}”. Above the line is a boost, below is a cut.`
      : `Part of the way toward the average tonal balance of released ${lower(STYLE_NAMES[s.style])} music. Above the line is a boost, below is a cut.`;
  const lines = series(r);
  $("legend-side").hidden = lines.length < 2;
  $("tone-legend").hidden = lines.length < 2;
  drawToneChart($<SVGSVGElement & HTMLElement>("tone-svg"), $("tone-tip"), r.bandCenters, lines);
  replay($("tone-chart"), "draw");
  $("tone-table").replaceChildren(
    row(["Frequency", ...lines.map((x) => x.name)], true),
    ...r.bandCenters.map((f, i) => row([formatHz(f), ...lines.map((x) => formatDb(x.values[i]))])),
  );
}
