/**
 * The inspector: the selected track's channel strip; the selected clip (where
 * it starts, its length, fades and gain, its speed and pitch, turning it into notes, with buttons to split, duplicate and
 * delete it, for touch screens) and its audio file; and removing the track.
 * On phones the clip's part opens in a sheet from the edit bar instead.
 */

import { $ } from "../../lib/dom";
import { khz, num, time } from "../../lib/format";
import { findClip } from "../../studio/edit";
import { checkpoint } from "../../studio/history";
import { barsBeats, type Clip, type Source } from "../../studio/model";
import { changed, changedQuietly, selectedTrack, studio } from "../../studio/state";
import { pitchForAll, timeParts, wireClipTime } from "./clip-time";
import { deleteSelectedClip, duplicateSelected, splitAtPlayhead } from "./commands";
import { heardNotes } from "./notes-draw";
import { el, instrumentPicker, trackStrip } from "./strip";
import { openRoll } from "./piano-roll";
import { toNotesParts, turnIntoNotes } from "./to-notes";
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

function clipButton(action: string, text: string): HTMLButtonElement {
  const b = el("button", "btn btn-ghost btn-sm", text);
  b.type = "button";
  b.dataset.clipAction = action;
  return b;
}

/** The clip's facts and gain slider, with the split, duplicate and delete buttons if `actions`. */
function clipParts(c: Clip, actions = true): HTMLElement[] {
  const rows: [string, string][] = [
    ["Starts", `Bar ${barsBeats(studio.project, c.start)}`],
    ["Length", `${num(c.duration, 2)} s`],
    ...((c.notes
      ? [["Notes", heardNotes(c).length.toLocaleString()]]
      : [
          ["Fade in", ms(c.fadeIn)],
          ["Fade out", ms(c.fadeOut)],
        ]) as [string, string][]),
  ];
  const db = gainDb(c.gain);
  const gain = el("input", "insp-gain");
  gain.type = "range";
  [gain.min, gain.max, gain.step] = [String(CLIP_MIN_DB), String(CLIP_MAX_DB), "0.5"];
  gain.value = String(Math.round(db * 2) / 2);
  gain.setAttribute("aria-label", "Clip gain");
  const value = el("span", "strip-small", `${num(db, 1, true)} dB`);
  value.dataset.show = "clip-gain";
  const row = el("label", "insp-gain-row");
  row.append(el("span", "", "Gain"), gain, value);
  const parts = [el("div", "label", "Clip"), facts(rows), row];
  if (c.notes) parts.push(clipButton("notes", "Edit notes"));
  else parts.push(...timeParts(c), ...toNotesParts());
  if (!actions) return parts;
  const buttons = el("div", "insp-actions");
  for (const [action, text] of [
    ["split", "Split"],
    ["duplicate", "Duplicate"],
    ["delete", "Delete"],
  ]) {
    buttons.append(clipButton(action, text));
  }
  return [...parts, buttons];
}

export function showInspector(): void {
  const box = $("inspector");
  const t = selectedTrack();
  if (box.hidden || !t) return box.replaceChildren();
  const found = findClip(studio.project, studio.selectedClip);
  const clip = found?.track === t ? found.clip : undefined;
  const source = studio.project.sources.find((s) => s.id === (clip ?? t.clips[0])?.sourceId);
  const parts: HTMLElement[] = [el("h2", "insp-title", t.name), trackStrip(t)];
  if (t.kind === "instrument") parts.push(instrumentPicker(t));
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
  notes: () => openRoll(studio.selectedClip),
  "pitch-all": pitchForAll,
  "to-notes": turnIntoNotes,
};

/** On phones: the selected clip's facts and gain in a sheet, opened from the edit bar. */
export function openClipSheet(): void {
  const found = findClip(studio.project, studio.selectedClip);
  if (!found) return;
  const done = el("button", "btn btn-primary btn-sm", "Done");
  done.type = "button";
  done.dataset.close = "";
  const actions = el("div", "rec-actions");
  actions.append(done);
  const box = el("div", "m-clip");
  box.append(el("h2", "insp-title", found.track.name), ...clipParts(found.clip, false), actions);
  $("m-sheet-body").replaceChildren(box);
  $<HTMLDialogElement>("m-sheet").showModal();
}

/** Clip gain, in the inspector or the phone's sheet: one undo step per drag, the waveform redrawn when it's let go. */
function wireClipGain(box: HTMLElement): void {
  let dragging = false;
  box.addEventListener("input", (e) => {
    const clip = findClip(studio.project, studio.selectedClip)?.clip;
    if (!clip || !(e.target as HTMLElement).classList.contains("insp-gain")) return;
    if (!dragging) checkpoint();
    dragging = true;
    const db = Number((e.target as HTMLInputElement).value);
    clip.gain = 10 ** (db / 20);
    box.querySelector("[data-show=clip-gain]")!.textContent = `${num(db, 1, true)} dB`;
    changedQuietly();
  });
  box.addEventListener("change", (e) => {
    if (!(e.target as HTMLElement).classList.contains("insp-gain")) return;
    dragging = false;
    changed();
    restart();
  });
}

export function initInspector(): void {
  $("inspector").addEventListener("click", (e) => {
    const action = (e.target as HTMLElement).closest<HTMLElement>("[data-clip-action]")?.dataset.clipAction;
    if (action) CLIP_ACTIONS[action]();
  });
  for (const box of [$("inspector"), $("m-sheet")]) {
    wireClipGain(box);
    wireClipTime(box);
  }
  $("m-sheet").addEventListener("click", (e) => {
    if ((e.target as HTMLElement).closest("[data-clip-action=pitch-all]")) return pitchForAll();
    if ((e.target as HTMLElement).closest("[data-clip-action=to-notes]")) {
      $<HTMLDialogElement>("m-sheet").close();
      return void turnIntoNotes();
    }
    if (!(e.target as HTMLElement).closest("[data-clip-action=notes]")) return;
    $<HTMLDialogElement>("m-sheet").close();
    openRoll(studio.selectedClip);
  });
}
