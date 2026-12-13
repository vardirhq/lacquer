/**
 * The Match loudness page: add tracks (each is measured as it arrives), pick
 * a loudness, match them all, then download them one by one or as a zip.
 * Only the files are kept; each is decoded again when it's needed, so a long
 * album doesn't hold every track in memory.
 */

import { matchLevel, measureLevel } from "../../engine/level";
import { type BitDepth, decode, encodeWav } from "../../lib/audio";
import { $, all, replay } from "../../lib/dom";
import { initFileInput } from "../../lib/drop";
import { num } from "../../lib/format";
import { saveBlob } from "../../lib/save";
import { zip } from "../../lib/zip";
import { afterText, baseName, beforeText, CEILING, plan, type Target, targetLufs, type Track, usable } from "./tracks";

const tracks: Track[] = [];
let target: Target = -14;
let bits: BitDepth = 24;
/** Measurements run one after another, in the order the files arrived. */
let queue = Promise.resolve();
let matching = false;

function showView(view: "empty" | "tracks"): void {
  for (const v of ["empty", "tracks"]) {
    const el = $(`view-${v}`);
    if (v === view && el.hidden) replay(el, "enter");
    el.hidden = v !== view;
  }
}

function row(t: Track, i: number): HTMLLIElement {
  const li = document.createElement("li");
  li.className = "level-row";
  li.innerHTML = `<span class="level-name"></span><span class="muted small level-before"></span>
    <span class="small level-after"></span>`;
  li.querySelector(".level-name")!.textContent = t.file.name;
  li.querySelector(".level-before")!.textContent = beforeText(t);
  li.querySelector(".level-after")!.textContent = afterText(t);
  if (t.after) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn btn-ghost level-save";
    btn.textContent = "Download";
    btn.dataset.index = String(i);
    li.append(btn);
  }
  return li;
}

function render(): void {
  const n = tracks.length;
  $("tracks-title").textContent = `${n} track${n === 1 ? "" : "s"}`;
  $("level-list").replaceChildren(...tracks.map(row));
  $("target-note").textContent = plan(tracks, target);
  for (const chip of all("#target .chip"))
    chip.setAttribute("aria-pressed", String(chip.dataset.value === `${target}`));
  for (const chip of all("#bits .chip")) chip.setAttribute("aria-pressed", String(chip.dataset.value === `${bits}`));
  const done = n > 0 && tracks.every((t) => t.after || !usable(t));
  $<HTMLButtonElement>("match").disabled = matching || !tracks.some(usable);
  $("download-all").hidden = matching || !done || !tracks.some((t) => t.after);
}

/** Results no longer fit after the tracks or the settings change. */
function forget(): void {
  for (const t of tracks) t.after = undefined;
  $("tracks-status").textContent = "";
}

async function measureTrack(t: Track): Promise<void> {
  t.busy = true;
  render();
  try {
    t.before = await measureLevel(await decode(t.file));
  } catch {
    t.error = "Couldn't read this file. Try WAV, FLAC or MP3.";
  }
  t.busy = false;
  render();
}

function addFile(file: File): void {
  if (matching) return;
  const t: Track = { file };
  tracks.push(t);
  forget();
  showView("tracks");
  render();
  queue = queue.then(() => measureTrack(t));
}

async function matchTrack(t: Track, lufs: number): Promise<void> {
  t.busy = true;
  render();
  try {
    const audio = await decode(t.file);
    const sampleRate = audio.sampleRate;
    const r = await matchLevel(audio, lufs, CEILING);
    const blob = encodeWav({ left: r.left, right: r.right, sampleRate }, bits);
    t.after = { output: r.output, gainDb: r.gainDb, limitedDb: r.limitedDb, blob };
  } catch {
    t.error = "Couldn't match this file.";
  }
  t.busy = false;
}

async function matchAll(): Promise<void> {
  await queue;
  const lufs = targetLufs(tracks, target);
  if (lufs === undefined) return;
  matching = true;
  forget();
  const todo = tracks.filter(usable);
  for (const [i, t] of todo.entries()) {
    $("tracks-status").textContent = `Matching ${i + 1} of ${todo.length}…`;
    await matchTrack(t, lufs);
  }
  matching = false;
  $("tracks-status").textContent = `Done: ${todo.length} tracks at ${num(lufs)} LUFS.`;
  render();
}

const fileName = (t: Track) => `${baseName(t.file)}.wav`;

async function downloadAll(): Promise<void> {
  const lufs = targetLufs(tracks, target) ?? 0;
  const files = tracks.flatMap((t) => (t.after ? [{ name: fileName(t), blob: t.after.blob }] : []));
  saveBlob(await zip(files), `Matched to ${num(lufs)} LUFS.zip`);
}

function chipValue(e: Event): string | undefined {
  return (e.target as HTMLElement).closest<HTMLElement>(".chip")?.dataset.value;
}

function initSettings(): void {
  $("target").addEventListener("click", (e) => {
    const v = chipValue(e);
    if (v === undefined || matching) return;
    target = v === "quietest" ? v : Number(v);
    forget();
    render();
  });
  $("bits").addEventListener("click", (e) => {
    const v = chipValue(e);
    if (v === undefined || matching) return;
    bits = Number(v) as BitDepth;
    forget();
    render();
  });
}

export function initLevelPage(): void {
  initFileInput({ choose: "choose", input: "file", overlay: "drag-overlay", multiple: true }, addFile);
  $("add").addEventListener("click", () => $("file").click());
  $("clear").addEventListener("click", () => {
    if (matching) return;
    tracks.length = 0;
    showView("empty");
  });
  $("match").addEventListener("click", () => void matchAll());
  $("download-all").addEventListener("click", () => void downloadAll());
  $("level-list").addEventListener("click", (e) => {
    const i = (e.target as HTMLElement).closest<HTMLElement>(".level-save")?.dataset.index;
    const t = i === undefined ? undefined : tracks[Number(i)];
    if (t?.after) saveBlob(t.after.blob, fileName(t));
  });
  initSettings();
  render();
}
