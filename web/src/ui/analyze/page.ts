/** The Analyzer page's flow: load a track, measure it, show the report, hand it on to mastering. */

import { inspectAudio, type Inspection } from "../../engine/inspect";
import type { StyleIndex } from "../../engine/protocol";
import { decode } from "../../lib/audio";
import { $, reducedMotion, replay } from "../../lib/dom";
import { initFileInput } from "../../lib/drop";
import { khz, time } from "../../lib/format";
import { HANDOFF_PARAM, handOff, takeHandedOff } from "../../lib/handoff";
import { remember } from "../../lib/recent";
import { showReport } from "./report";

type View = "empty" | "working" | "report";

const state: { file?: File; inspection?: Inspection; busy: boolean } = { busy: false };

function show(view: View): void {
  for (const v of ["empty", "working", "report"] as View[]) {
    const el = $(`view-${v}`);
    if (v === view && el.hidden) replay(el, "enter");
    el.hidden = v !== view;
  }
  window.scrollTo({ top: 0, behavior: reducedMotion() ? "auto" : "smooth" });
  const focus = { empty: "choose", working: "work-title", report: "verdict" }[view];
  $(focus).focus({ preventScroll: true });
}

function fail(text: string): void {
  state.busy = false;
  show("empty");
  const error = $("empty-error");
  error.textContent = text;
  error.hidden = false;
}

async function analyzeFile(file: File): Promise<void> {
  if (state.busy) return;
  state.busy = true;
  $("empty-error").hidden = true;
  $("work-status").textContent = `Reading “${file.name}”…`;
  show("working");
  let audio;
  try {
    audio = await decode(file);
  } catch {
    return fail(`Couldn't read “${file.name}”. Try a WAV, FLAC or MP3 file.`);
  }
  $("work-status").textContent = "Measuring loudness, peaks, stereo and tone, and listening for the genre…";
  try {
    state.inspection = await inspectAudio(audio);
  } catch (err) {
    return fail(`Couldn't measure “${file.name}”: ${err instanceof Error ? err.message : String(err)}.`);
  }
  state.file = file;
  state.busy = false;
  const { left, sampleRate, channels } = audio;
  $("file-name").textContent = file.name;
  $("file-meta").textContent =
    `${time(left.length / sampleRate)} · ${khz(sampleRate)} · ${channels > 1 ? "stereo" : "mono"}`;
  show("report");
  const fixes = showReport(state.inspection, state.inspection.style).filter((c) => c.status === "fix").length;
  remember(file.name, `Analyzed · ${fixes ? `${fixes} to fix` : "ready to release"}`, "analyze.html");
}

function initReport(): void {
  $("compare").addEventListener("click", (e) => {
    const chip = (e.target as HTMLElement).closest<HTMLElement>(".chip");
    if (chip && state.inspection) showReport(state.inspection, Number(chip.dataset.value) as StyleIndex);
  });
  $("another").addEventListener("click", () => show("empty"));
  $("to-master").addEventListener("click", async () => {
    if (!state.file) return;
    try {
      await handOff(state.file);
      location.href = `./master.html?${HANDOFF_PARAM}=analyze`;
    } catch {
      location.href = "./master.html";
    }
  });
}

/** Wires the page: the file button and drop, the report's buttons, and a file handed over from another page. */
export function initAnalyzer(): void {
  initFileInput({ choose: "choose", input: "file", overlay: "drag-overlay" }, (file) => void analyzeFile(file));
  initReport();
  void takeHandedOff().then((file) => file && analyzeFile(file));
}
