/** The Stems page's flow: load a song, split it with progress, show the stems, and hand them to Studio. */

import { splitStems, STEMS_RATE, stopStems, type BeatGrid, type StemsProgress } from "../../engine/stems";
import type { Backend } from "../../stems/model";
import { decode, type Stereo } from "../../lib/audio";
import { $, reducedMotion, replay } from "../../lib/dom";
import { initFileInput } from "../../lib/drop";
import { num, time } from "../../lib/format";
import { HANDOFF_PARAM, handOffToStudio, takeHandedOff, type StudioHandoff } from "../../lib/handoff";
import { isolate } from "../../lib/isolate";
import { remember } from "../../lib/recent";
import { keepSplit, loadSplit, splitId, stemsOf } from "../../stems/store";
import { initResults, showStems, stemTracks, stopStemsPlayback, type Separated } from "./results";
import { initSaved, showSaved } from "./saved";

type View = "empty" | "working" | "stems";

const state = {
  busy: false,
  run: 0,
  /** The song split last, and its beat grid, for Studio. */
  file: undefined as File | undefined,
  grid: undefined as BeatGrid | undefined,
};
const MB = 1e6;
/** The beat grid assumes bars of four. */
const BEATS_PER_BAR = 4;
/**
 * Float channels of the song's length alive at the peak: the song (three times while resampling), four stereo
 * stems at the model's rate and at the song's, and the page's copies.
 */
const BUFFERS_PER_SAMPLE = 28;
/**
 * The model and ONNX Runtime's working memory, in GB: Chromium's peak while splitting a 1-minute song on the CPU,
 * less the song's own buffers. One 7.8 s segment alone takes about 2.4 GB.
 */
const MODEL_GB = 3.3;
/** Warn when a split needs more than this share of the device's memory. */
const MEMORY_SHARE = 0.5;

function show(view: View): void {
  for (const v of ["empty", "working", "stems"] as View[]) {
    const el = $(`view-${v}`);
    if (v === view && el.hidden) replay(el, "enter");
    el.hidden = v !== view;
  }
  window.scrollTo({ top: 0, behavior: reducedMotion() ? "auto" : "smooth" });
  const focus = { empty: "choose", working: "work-title", stems: "stems-title" }[view];
  $(focus).focus({ preventScroll: true });
}

function fail(text: string): void {
  state.busy = false;
  show("empty");
  const error = $("empty-error");
  error.textContent = text;
  error.hidden = false;
}

function setBar(fraction: number): void {
  const pct = Math.round(Math.max(0, Math.min(1, fraction)) * 100);
  $("work-fill").style.width = `${pct}%`;
  $("work-bar").setAttribute("aria-valuenow", String(pct));
}

/** Shows the download or the separating, with the time left once a part has been timed. */
function progress(started: { at?: number; memory?: string }): (p: StemsProgress) => void {
  return (p) => {
    if (p.kind === "finishing") {
      setBar(1);
      $("work-status").textContent = "Finishing: bringing the stems to the song's rate and finding its beat…";
      return;
    }
    if (p.kind === "download") {
      setBar(p.loaded / p.total);
      $("work-status").textContent =
        `Downloading the model: ${Math.round(p.loaded / MB)} of ${Math.round(p.total / MB)} MB.`;
      $("work-note").textContent = "Only the first time: your browser keeps it for next time.";
      return;
    }
    const where = whereText(p.backend, p.threads);
    $("work-note").textContent = [
      p.backend === "gpu" ? "" : "No graphics card is available to this browser, so this takes a while.",
      started.memory ?? "",
    ].join(" ");
    if (!p.total) {
      started.at = performance.now();
      setBar(0);
      $("work-status").textContent = `Separating ${where}…`;
      return;
    }
    setBar(p.done / p.total);
    const per = (performance.now() - (started.at ?? performance.now())) / p.done / 1000;
    const left = p.done < p.total ? `, about ${time(Math.ceil(per * (p.total - p.done)))} left` : "";
    $("work-status").textContent = `Separating ${where}: ${p.done} of ${p.total} parts done${left}.`;
  };
}

const songName = (file: File) => file.name.replace(/\.[^.]+$/, "") || "Song";

const whereText = (backend: Backend, threads: number) =>
  backend === "gpu" ? "on the graphics card" : `on the processor (${threads} thread${threads === 1 ? "" : "s"})`;

/** How long the split took against the song's length, so a slow or fast machine shows as such. */
function speedText(seconds: number, duration: number): string {
  const ratio = seconds / Math.max(duration, 1e-6);
  return ratio >= 1 ? `${num(ratio)}× the song's length` : `${num(1 / ratio)}× faster than playing it`;
}

/**
 * A plain warning when a song looks long for this device's memory. Only
 * Chromium browsers say how much memory there is (and at most 8 GB).
 */
function memoryNote(seconds: number, rate: number): string | undefined {
  const gb = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  const need = (seconds * Math.max(rate, STEMS_RATE) * 4 * BUFFERS_PER_SAMPLE) / 1e9 + MODEL_GB;
  if (!gb || need < gb * MEMORY_SHARE) return undefined;
  return (
    `This song needs about ${num(need)} GB of memory and this device has about ${gb} GB. ` +
    "If the split stops, try a shorter part of the song."
  );
}

async function splitFile(file: File): Promise<void> {
  if (state.busy) return;
  state.busy = true;
  const run = ++state.run;
  stopStemsPlayback();
  $("empty-error").hidden = true;
  setBar(0);
  $("work-note").textContent = "";
  $("work-status").textContent = `Reading “${file.name}”…`;
  show("working");
  let audio;
  try {
    audio = await decode(file);
  } catch {
    return fail(`Couldn't read “${file.name}”. Try a WAV, FLAC or MP3 file.`);
  }
  const duration = audio.left.length / audio.sampleRate;
  let stems;
  try {
    stems = await splitStems(audio, progress({ memory: memoryNote(duration, audio.sampleRate) }));
  } catch (err) {
    if (run !== state.run) return;
    return fail(`Couldn't split “${file.name}”: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (run !== state.run) return;
  const meta =
    `${time(duration)} · ${stems.sources.length} stems · split in ${time(Math.round(stems.seconds))} ` +
    `${whereText(stems.backend, stems.threads)}, ${speedText(stems.seconds, duration)}`;
  const kept = new Blob(stems.stems.flat() as Float32Array<ArrayBuffer>[]);
  present(file, stems, audio, meta);
  remember(file.name, `Split into ${stems.sources.length} stems`, "stems.html");
  const info = { id: splitId(file), name: file.name, duration, sampleRate: audio.sampleRate, sources: stems.sources };
  const split = { ...info, grid: stems.grid, file, stems: kept, savedAt: Date.now(), bytes: kept.size + file.size };
  const ok = await keepSplit(split).catch(() => false);
  if (run !== state.run) return;
  $("file-meta").textContent += ok ? " · kept in this browser" : " · not kept: this browser's storage is full";
  void showSaved();
}

/** Shows split stems: from a split just made, or one kept in this browser. */
function present(file: File, stems: Separated, audio: Stereo, meta: string): void {
  state.busy = false;
  state.file = file;
  state.grid = stems.grid;
  $("file-name").textContent = file.name;
  $("file-meta").textContent = meta;
  show("stems");
  showStems(stems, songName(file), audio);
}

const day = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });

/** Opens a split kept in this browser. */
async function openSaved(id: string): Promise<void> {
  if (state.busy) return;
  state.busy = true;
  const run = ++state.run;
  stopStemsPlayback();
  $("empty-error").hidden = true;
  setBar(0);
  $("work-note").textContent = "";
  $("work-status").textContent = "Opening a kept split…";
  show("working");
  try {
    const split = await loadSplit(id);
    if (!split) throw new Error("gone");
    const audio = await decode(split.file);
    const stems = {
      sources: split.sources,
      stems: await stemsOf(split),
      sampleRate: split.sampleRate,
      grid: split.grid,
    };
    if (run !== state.run) return;
    const meta = `${time(split.duration)} · ${split.sources.length} stems · split on ${day.format(split.savedAt)}`;
    present(split.file, stems, audio, meta);
  } catch {
    if (run !== state.run) return;
    fail("Couldn't open that split: it may have been removed from this browser. Split the song again.");
    void showSaved();
  }
}

function cancel(): void {
  stopStems();
  state.run++;
  state.busy = false;
  show("empty");
}

/** What Studio needs to open the stems as a project: named tracks, the original muted, and the beat grid. */
function studioHandoff(file: File): StudioHandoff {
  const name = songName(file);
  const tracks = [...stemTracks(), { name: "Original", file, muted: true }];
  const grid = state.grid;
  if (!grid) return { name, tracks };
  // Move the song later so its first whole bar starts on one of Studio's bar lines.
  const bar = (60 / grid.bpm) * BEATS_PER_BAR;
  const start = (bar - grid.downbeat) % bar;
  return { name, tracks, tempo: grid.bpm, beatsPerBar: BEATS_PER_BAR, start };
}

async function toStudio(): Promise<void> {
  if (!state.file) return;
  stopStemsPlayback();
  try {
    await handOffToStudio(studioHandoff(state.file));
    location.href = `./studio.html?${HANDOFF_PARAM}=stems`;
  } catch {
    $("stems-note").textContent = "This browser wouldn't keep the stems for Studio. Download them and add them there.";
  }
}

/** Wires the page: the file button and drop, the buttons, and a file handed over from the home page. */
export function initStemsPage(): void {
  initFileInput({ choose: "choose", input: "file", overlay: "drag-overlay" }, (file) => void splitFile(file));
  initResults();
  initSaved((id) => void openSaved(id));
  $("cancel").addEventListener("click", cancel);
  $("another").addEventListener("click", () => (stopStemsPlayback(), show("empty"), void showSaved()));
  $("to-studio").addEventListener("click", () => void toStudio());
  // Isolate first (it may reload the page), then pick up a file from the home page.
  void isolate(() => !state.busy)
    .then(takeHandedOff)
    .then((file) => file && splitFile(file));
}
