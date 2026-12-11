/**
 * The inspector: the selected track's channel strip; the selected clip (where
 * it starts, its length, fades and gain, with buttons to split, duplicate and
 * delete it, for touch screens) and its audio file; and removing the track.
 */

import { $ } from "../../lib/dom";
import { khz, num, time } from "../../lib/format";
import { findClip } from "../../studio/edit";
import { checkpoint } from "../../studio/history";
import { barsBeats, type Clip, type Source } from "../../studio/model";
import { changed, changedQuietly, selectedTrack, studio } from "../../studio/state";
import { deleteSelectedClip, duplicateSelected, splitAtPlayhead } from "./commands";
import { el, trackStrip } from "./strip";
import { restart } from "./transport";

/** Clip gain range, in dB. */
const CLIP_MIN_DB = -24;
const CLIP_MAX_DB = 12;

const ms = (s: number) => (s > 0 ? `${Math.round(s * 1000)} ms` : "None");
const gainDb = (g: number) => 20 * Math.log10(Math.max(g, 1e-6));

function facts(rows: [string, string][]): HTMLElement {
  const dl = el("dl", "insp-facts");
  for (const [k, v] of rows) dl.append(el("dt", "", k), el("dd", "", v));
  return dl;
}

function sourceFacts(s: Source): HTMLElement[] {
  const channels = s.channels === 1 ? "mono" : s.channels === 2 ? "stereo" : `${s.channels} channels`;
  const rows: [string, string][] = [
    ["File", s.name],
    ["Length", time(s.duration)],
    ["Format", `${khz(s.sampleRate)}, ${channels}`],
  ];
  return [el("div", "label", "Audio file"), facts(rows)];
}

function clipParts(c: Clip): HTMLElement[] {
  const rows: [string, string][] = [
    ["Starts", `Bar ${barsBeats(studio.project, c.start)}`],
    ["Length", `${num(c.duration, 2)} s`],
    ["Fade in", ms(c.fadeIn)],
    ["Fade out", ms(c.fadeOut)],
  ];
  const db = gainDb(c.gain);
  const gain = el("input", "insp-gain");
  gain.type = "range";
  [gain.min, gain.max, gain.step] = [String(CLIP_MIN_DB), String(CLIP_MAX_DB), "0.5"];
  gain.value = String(Math.round(db * 2) / 2);
  gain.id = "clip-gain";
  gain.setAttribute("aria-label", "Clip gain");
  const value = el("span", "strip-small", `${num(db, 1, true)} dB`);
  value.id = "clip-gain-db";
  const row = el("label", "insp-gain-row");
  row.append(el("span", "", "Gain"), gain, value);
  const actions = el("div", "insp-actions");
  for (const [action, text] of [
    ["split", "Split"],
    ["duplicate", "Duplicate"],
    ["delete", "Delete"],
  ]) {
    const b = el("button", "btn btn-ghost btn-sm", text);
    b.type = "button";
    b.dataset.clipAction = action;
    actions.append(b);
  }
  return [el("div", "label", "Clip"), facts(rows), row, actions];
}

export function showInspector(): void {
  const box = $("inspector");
  const t = selectedTrack();
  if (box.hidden || !t) return box.replaceChildren();
  const found = findClip(studio.project, studio.selectedClip);
  const clip = found?.track === t ? found.clip : undefined;
  const source = studio.project.sources.find((s) => s.id === (clip ?? t.clips[0])?.sourceId);
  const parts: HTMLElement[] = [el("h2", "insp-title", t.name), trackStrip(t)];
  if (clip) parts.push(...clipParts(clip));
  if (source) parts.push(...sourceFacts(source));
  const remove = el("button", "btn btn-ghost btn-sm", "Remove track");
  remove.type = "button";
  remove.dataset.action = "remove";
  remove.dataset.track = t.id;
  parts.push(remove);
  box.replaceChildren(...parts);
}

const CLIP_ACTIONS: Record<string, () => unknown> = {
  split: splitAtPlayhead,
  duplicate: duplicateSelected,
  delete: deleteSelectedClip,
};

/** Clip gain: one undo step per drag, the waveform redrawn when it's let go. And the clip buttons. */
export function initInspector(): void {
  let dragging = false;
  const box = $("inspector");
  box.addEventListener("click", (e) => {
    const action = (e.target as HTMLElement).closest<HTMLElement>("[data-clip-action]")?.dataset.clipAction;
    if (action) CLIP_ACTIONS[action]();
  });
  box.addEventListener("input", (e) => {
    const clip = findClip(studio.project, studio.selectedClip)?.clip;
    if (!clip || (e.target as HTMLElement).id !== "clip-gain") return;
    if (!dragging) checkpoint();
    dragging = true;
    const db = Number((e.target as HTMLInputElement).value);
    clip.gain = 10 ** (db / 20);
    $("clip-gain-db").textContent = `${num(db, 1, true)} dB`;
    changedQuietly();
  });
  box.addEventListener("change", (e) => {
    if ((e.target as HTMLElement).id !== "clip-gain") return;
    dragging = false;
    changed();
    restart();
  });
}
