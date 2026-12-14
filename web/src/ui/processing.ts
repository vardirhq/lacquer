/** The processing screen: the first, automatic master of a file. */

import type { FromWorker, Listening, Settings } from "../engine/protocol";
import { runWorker, stopWorker } from "../engine/run";
import { $, reducedMotion } from "../lib/dom";
import { capital, khz, lower, num } from "../lib/format";
import { app, GLUE, STYLE_NAMES, WIDTH } from "../state";
import { afterMaster } from "./adjust";
import { resetBalance } from "./balance";
import { showTraits } from "./heard";
import { showResults } from "./results";
import { show, showEmptyError } from "./views";
import { drawWave, setWaveProgress } from "./wave";

const SEGMENTS = 40;
/** Pause on the finished state before switching to the results, in ms. */
const FINISH_PAUSE_MS = 450;
/** Sent with an auto job; the worker replaces it with its own picks. */
const PLACEHOLDER: Settings = {
  style: 1,
  target: 0,
  character: 1,
  dynamicEq: 1,
  saturation: 0,
  ceiling: -1,
  tone: 1,
  glue: 1,
  bass: 120,
  multiband: 1,
  intensity: 1,
  width: 0,
};

type StageState = "waiting" | "active" | "done";

function setProgress(fraction: number): void {
  const progress = $("progress");
  const lit = Math.round(fraction * SEGMENTS);
  progress.querySelectorAll("span").forEach((s, i) => s.classList.toggle("on", i < lit));
  progress.setAttribute("aria-valuenow", String(Math.round(fraction * 100)));
  setWaveProgress($("proc-wave"), fraction);
}

function stage(name: string, state: StageState, detail: string): void {
  const li = document.querySelector<HTMLElement>(`[data-stage="${name}"]`)!;
  li.classList.toggle("active", state === "active");
  li.classList.toggle("done", state === "done");
  li.querySelector("[data-detail]")!.textContent = detail;
}

const showStage = (name: string, on: boolean) =>
  (document.querySelector<HTMLElement>(`[data-stage="${name}"]`)!.hidden = !on);

function resetStages(): void {
  const { original } = app;
  stage(
    "decode",
    "done",
    original!.nativeRate ? `${khz(original!.sampleRate)}, kept as is` : `Resampled to ${khz(original!.sampleRate)}`,
  );
  stage("measure", "active", "Loudness and true peak");
  stage("listen", "waiting", "Genre, tone, beat, low end");
  for (const name of ["tone", "bass", "width", "dynamic", "multiband", "glue"]) {
    showStage(name, true);
    stage(name, "waiting", "Waiting");
  }
  stage("limit", "waiting", "Waiting");
  stage("verify", "waiting", "After each pass");
}

/** Marks the first processing step that will run as active. */
function activateFirstStep(s: Settings): void {
  if (s.tone) stage("tone", "active", s.tone === 2 ? `Toward ${app.reference?.name}` : "Comparing with the genre");
  else if (s.bass) stage("bass", "active", `Below ${s.bass} Hz`);
  else if (s.width) stage("width", "active", "Above 300 Hz");
  else if (s.multiband) stage("multiband", "active", "Lows, mids and highs");
  else if (s.glue) stage("glue", "active", "Evening out loud passages");
}

function onListened(l: Listening, s: Settings): void {
  const style = l.genre ? `like ${l.genre}` : lower(STYLE_NAMES[l.style]);
  stage("listen", "done", `Sounds ${style}`);
  $("proc-settings").textContent = `${STYLE_NAMES[s.style]} · Adaptive loudness · ${num(s.ceiling)} dBTP`;
  $("proc-status").textContent = `Sounds ${style}. Mastering to suit…`;
  showTraits($("proc-traits"), l);
  showStage("tone", s.tone !== 0);
  showStage("bass", s.bass !== 0);
  showStage("width", s.width !== 0);
  showStage("dynamic", s.dynamicEq === 1);
  showStage("multiband", s.multiband !== 0);
  showStage("glue", s.glue !== 0);
  activateFirstStep(s);
  setProgress(0.28);
}

function onPass(pass: number, maxPasses: number, s: Settings): void {
  if (pass === 1) {
    stage("tone", "done", s.tone === 2 ? "Matched to the reference" : "Auto EQ");
    stage("bass", "done", `Mono below ${s.bass} Hz`);
    stage("width", "done", WIDTH[s.width]);
    stage("dynamic", "done", "Checked center and sides");
    stage("multiband", "done", "Three bands");
    stage("glue", "done", `${capital(GLUE[s.glue].name)}, ${GLUE[s.glue].ratio}`);
  }
  stage("limit", "active", `Pass ${pass} of up to ${maxPasses}`);
  stage("verify", pass > 1 ? "active" : "waiting", pass > 1 ? "Tightening the ceiling" : "After each pass");
  $("proc-status").textContent = `Pass ${pass} of up to ${maxPasses}: limiting, then checking true peaks.`;
  setProgress(0.28 + 0.68 * (1 - 0.5 ** pass));
}

function onDone(msg: Extract<FromWorker, { type: "done" }>): void {
  stage("limit", "done", "Done");
  stage("verify", "done", `${num(msg.report.output.truePeakDbtp, 1, true)} dBTP`);
  setProgress(1);
  // A short beat so the finished state registers before the switch.
  setTimeout(
    () => {
      showResults(msg, false);
      afterMaster(false, msg.seconds);
    },
    reducedMotion() ? 0 : FINISH_PAUSE_MS,
  );
}

/** Listens to the loaded file, picks settings and masters it. */
export function masterAutomatically(): void {
  if (!app.original) return;
  app.listening = undefined;
  show("processing");
  $("proc-settings").textContent = "Auto";
  $("proc-status").textContent = "Listening to your mix…";
  $("proc-traits").replaceChildren();
  drawWave($("proc-wave"), app.original);
  setProgress(0.06);
  resetStages();

  let maxPasses = 6;
  let settings = PLACEHOLDER;
  const handle = (msg: Exclude<FromWorker, { type: "error" }>) => {
    if (msg.type === "measured") {
      maxPasses = msg.maxPasses;
      stage("measure", "done", `${num(msg.input.integratedLufs)} LUFS · ${num(msg.input.truePeakDbtp, 1, true)} dBTP`);
      stage("listen", "active", "Genre, tone, beat, low end");
      setProgress(0.18);
    } else if (msg.type === "listened") {
      app.listening = msg.listening;
      app.settings = { ...msg.settings };
      settings = msg.settings;
      onListened(msg.listening, settings);
    } else if (msg.type === "pass") onPass(msg.pass, maxPasses, settings);
    else onDone(msg);
  };
  resetBalance();
  runWorker(true, PLACEHOLDER, handle, (message) => showEmptyError(`Mastering failed: ${message}`));
}

export function initProcessing(): void {
  $("progress").replaceChildren(...Array.from({ length: SEGMENTS }, () => document.createElement("span")));
  $("cancel").addEventListener("click", () => {
    stopWorker();
    show("empty");
    $("choose").focus();
  });
}
