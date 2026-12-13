/**
 * The Convert page: add tracks (each is read as it arrives), pick a format,
 * bit depth and sample rate, convert them all, then download them one by one
 * or as a zip. Only the files are kept; each is decoded again to convert.
 */

import { convertTrack } from "../../engine/convert";
import { decode } from "../../lib/audio";
import { $, all, replay } from "../../lib/dom";
import { initFileInput } from "../../lib/drop";
import { saveBlob } from "../../lib/save";
import { zip } from "../../lib/zip";
import { type Choices, notes, outName, outRate, outText, sourceText, type Track } from "./tracks";

const tracks: Track[] = [];
const choices: Choices = { container: "flac", format: "24", rate: "keep" };
/** Files are read one after another, in the order they arrived. */
let queue = Promise.resolve();
let converting = false;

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
  li.querySelector(".level-before")!.textContent = sourceText(t);
  li.querySelector(".level-after")!.textContent = outText(t, choices);
  if (t.out) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn btn-ghost level-save";
    btn.textContent = "Download";
    btn.dataset.index = String(i);
    li.append(btn);
  }
  return li;
}

function pressed(group: string, value: string): void {
  for (const chip of all(`#${group} .chip`)) chip.setAttribute("aria-pressed", String(chip.dataset.value === value));
}

function render(): void {
  const n = tracks.length;
  $("tracks-title").textContent = `${n} track${n === 1 ? "" : "s"}`;
  $("level-list").replaceChildren(...tracks.map(row));
  $("target-note").textContent = notes(tracks, choices);
  pressed("container", choices.container);
  pressed("format", choices.format);
  pressed("rate", String(choices.rate));
  $<HTMLButtonElement>("format-32f").disabled = choices.container === "flac";
  const ready = tracks.filter((t) => t.source);
  $<HTMLButtonElement>("match").disabled = converting || !ready.length;
  $("download-all").hidden = converting || !ready.length || !ready.every((t) => t.out || t.error);
}

/** Converted files no longer fit after the tracks or the settings change. */
function forget(): void {
  for (const t of tracks) t.out = undefined;
  $("tracks-status").textContent = "";
}

async function read(t: Track): Promise<void> {
  t.busy = true;
  render();
  try {
    const d = await decode(t.file);
    t.source = {
      rate: d.sampleRate,
      channels: d.channels,
      seconds: d.left.length / d.sampleRate,
      nativeRate: d.nativeRate,
    };
  } catch {
    t.error = "Couldn't read this file. Try WAV, FLAC or MP3.";
  }
  t.busy = false;
  render();
}

function addFile(file: File): void {
  if (converting) return;
  const t: Track = { file };
  tracks.push(t);
  forget();
  showView("tracks");
  render();
  queue = queue.then(() => read(t));
}

async function convertOne(t: Track): Promise<void> {
  t.busy = true;
  render();
  try {
    const d = await decode(t.file);
    const channels = d.channels === 1 ? [d.left] : [d.left, d.right];
    const settings = { container: choices.container, format: choices.format, outRate: outRate(choices, t.source!) };
    const bytes = await convertTrack(channels, d.sampleRate, settings);
    t.out = new Blob([bytes], { type: choices.container === "flac" ? "audio/flac" : "audio/wav" });
  } catch (err) {
    t.error = `Couldn't convert this file: ${err instanceof Error ? err.message : err}`;
  }
  t.busy = false;
}

async function convertAll(): Promise<void> {
  await queue;
  converting = true;
  forget();
  const todo = tracks.filter((t) => t.source);
  for (const [i, t] of todo.entries()) {
    $("tracks-status").textContent = `Converting ${i + 1} of ${todo.length}…`;
    await convertOne(t);
  }
  converting = false;
  $("tracks-status").textContent = `Done: ${todo.filter((t) => t.out).length} files.`;
  render();
}

async function downloadAll(): Promise<void> {
  const files = tracks.flatMap((t) => (t.out ? [{ name: outName(t, choices), blob: t.out }] : []));
  saveBlob(await zip(files), `Converted to ${choices.container.toUpperCase()}.zip`);
}

/** Wires a chip group to a setting. */
function onChip(group: string, set: (value: string) => void): void {
  $(group).addEventListener("click", (e) => {
    const chip = (e.target as HTMLElement).closest<HTMLButtonElement>(".chip");
    if (!chip?.dataset.value || chip.disabled || converting) return;
    set(chip.dataset.value);
    forget();
    render();
  });
}

function initSettings(): void {
  onChip("container", (v) => {
    choices.container = v as Choices["container"];
    if (choices.container === "flac" && choices.format === "32f") choices.format = "24";
  });
  onChip("format", (v) => (choices.format = v as Choices["format"]));
  onChip("rate", (v) => (choices.rate = v === "keep" ? v : Number(v)));
}

export function initConvertPage(): void {
  initFileInput({ choose: "choose", input: "file", overlay: "drag-overlay", multiple: true }, addFile);
  $("add").addEventListener("click", () => $("file").click());
  $("clear").addEventListener("click", () => {
    if (converting) return;
    tracks.length = 0;
    showView("empty");
  });
  $("match").addEventListener("click", () => void convertAll());
  $("download-all").addEventListener("click", () => void downloadAll());
  $("level-list").addEventListener("click", (e) => {
    const i = (e.target as HTMLElement).closest<HTMLElement>(".level-save")?.dataset.index;
    const t = i === undefined ? undefined : tracks[Number(i)];
    if (t?.out) saveBlob(t.out, outName(t, choices));
  });
  initSettings();
  render();
}
