/** The inspector: the selected track's channel strip, what its audio is, and removing it. */

import { $ } from "../../lib/dom";
import { khz, time } from "../../lib/format";
import { selectedTrack, studio } from "../../studio/state";
import { el, trackStrip } from "./strip";

function facts(rows: [string, string][]): HTMLElement {
  const dl = el("dl", "insp-facts");
  for (const [k, v] of rows) dl.append(el("dt", "", k), el("dd", "", v));
  return dl;
}

export function showInspector(): void {
  const box = $("inspector");
  const t = selectedTrack();
  if (box.hidden || !t) return box.replaceChildren();
  const source = studio.project.sources.find((s) => s.id === t.clips[0]?.sourceId);
  const parts: HTMLElement[] = [el("h2", "insp-title", t.name), trackStrip(t)];
  if (source) {
    const channels = source.channels === 1 ? "Mono" : source.channels === 2 ? "Stereo" : `${source.channels} ch`;
    const rows: [string, string][] = [
      ["File", source.name],
      ["Length", time(source.duration)],
      ["Format", `${khz(source.sampleRate)}, ${channels.toLowerCase()}`],
    ];
    parts.push(el("div", "label", "Audio"), facts(rows));
  }
  const remove = el("button", "btn btn-ghost btn-sm", "Remove track");
  remove.type = "button";
  remove.dataset.action = "remove";
  remove.dataset.track = t.id;
  parts.push(remove);
  box.replaceChildren(...parts);
}
