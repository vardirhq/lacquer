/** The results screen: file details, meters and the written report. */

import type { FromWorker } from "../engine/protocol";
import { saveBlob } from "../lib/save";
import { encodeWav, type BitDepth } from "../lib/audio";
import { $, bind, countTo } from "../lib/dom";
import { khz, num, time } from "../lib/format";
import { remember } from "../lib/recent";
import { app, player } from "../state";
import { showHeard } from "./heard";
import { applyMatch, select } from "./playback";
import { showSummary } from "./summary";
import { showTone } from "./tone";
import { show } from "./views";
import { drawWave, setWaveProgress } from "./wave";

type Done = Extract<FromWorker, { type: "done" }>;

const LED_COUNT = 24;
/** Meter scales: [min, max] for loudness (LUFS) and true peak (dBTP). */
const LOUDNESS_SCALE = [-36, 0] as const;
const PEAK_SCALE = [-12, 3] as const;

function leds(el: HTMLElement, value: number, [min, max]: readonly [number, number]): void {
  if (el.children.length !== LED_COUNT) {
    el.replaceChildren(
      ...Array.from({ length: LED_COUNT }, (_, i) => {
        const s = document.createElement("span");
        s.style.setProperty("--i", String(i));
        return s;
      }),
    );
  }
  const lit = Number.isFinite(value) ? Math.round(((value - min) / (max - min)) * LED_COUNT) : 0;
  [...el.children].forEach((s, i) => s.classList.toggle("on", i < lit));
}

/** Shows `value` counting up, or `fallback` text when there is no value. */
function total(id: string, value: number | undefined, format: (v: number) => string, fallback: string): void {
  const el = $(id);
  if (value === undefined) {
    el.textContent = fallback;
    delete el.dataset.value;
  } else countTo(el, value, format);
}

/** A fresh file's meters count up from the bottom of their scales. */
function resetMeters(): void {
  const floors: Record<string, number> = {
    "loud-original-value": LOUDNESS_SCALE[0],
    "loud-master-value": LOUDNESS_SCALE[0],
    "peak-original-value": PEAK_SCALE[0],
    "peak-master-value": PEAK_SCALE[0],
    "gain-value": 0,
    "glue-value": 0,
    "limit-value": 0,
  };
  for (const [id, v] of Object.entries(floors)) $(id).dataset.value = String(v);
}

/** The two level rows describe the actual audio on the playback buttons. */
export function showMeters(): void {
  if (!app.report || !app.masteredWith) return;
  const r = app.report;
  const s = app.masteredWith;
  const input = app.comparison?.levels ?? app.originalLevels ?? r.input;
  for (const name of ["loud", "peak"]) {
    $(name + "-original").previousElementSibling!.textContent = app.comparison ? "A" : "Original";
    $(name + "-master").previousElementSibling!.textContent = app.comparison ? "B" : "Master";
  }
  leds($("loud-original"), input.integratedLufs, LOUDNESS_SCALE);
  leds($("loud-master"), r.output.integratedLufs, LOUDNESS_SCALE);
  leds($("peak-original"), input.truePeakDbtp, PEAK_SCALE);
  leds($("peak-master"), r.output.truePeakDbtp, PEAK_SCALE);
  countTo($("loud-original-value"), input.integratedLufs, (v) => num(v));
  countTo($("loud-master-value"), r.output.integratedLufs, (v) => num(v));
  countTo($("peak-original-value"), input.truePeakDbtp, (v) => num(v, 1, true));
  countTo($("peak-master-value"), r.output.truePeakDbtp, (v) => num(v, 1, true));
  countTo($("gain-value"), r.gainDb, (v) => `${num(v, 1, true)} dB`);
  total("glue-value", s.glue ? r.glueAverageDb : undefined, (v) => `${num(v)} dB`, "Off");
  total("limit-value", r.maxGainReductionDb > 0.05 ? r.maxGainReductionDb : undefined, (v) => `${num(v)} dB`, "None");
}

/**
 * Shows a finished master. `inline` means it replaces the current master
 * after an adjustment, rather than arriving from the processing screen.
 */
export function showResults(msg: Done, inline: boolean): void {
  const { original, listening } = app;
  if (!original || !listening) return;
  app.mastered = { left: msg.left, right: msg.right, sampleRate: original.sampleRate };
  if (!inline) app.originalLevels = msg.report.input;
  app.report = msg.report;
  app.masteredWith = msg.settings;
  if (inline) player.replace("master", app.mastered);
  else {
    player.reset();
    player.load("original", original);
    player.load("master", app.mastered);
    resetMeters();
  }
  const duration = original.left.length / original.sampleRate;
  const channels = original.channels > 1 ? "stereo" : "mono";
  bind(
    "file-meta-done",
    `${time(duration)} · ${khz(original.sampleRate)} · ${channels} · mastered in ${msg.seconds.toFixed(1)} s`,
  );
  $("time-total").textContent = time(duration);

  if (!inline) show("results");
  remember(app.fileName, `Mastered · ${num(msg.report.output.integratedLufs)} LUFS`, "master.html");
  showMeters();
  showHeard(listening, msg.settings);
  showSummary(msg.report, msg.settings, app.balanceUsed);
  showTone(msg.report, msg.settings);
  if (!inline) {
    select("master");
    setWaveProgress($("wave"), 0);
  } else {
    if (player.current === "master") drawWave($("wave"), app.mastered);
    applyMatch();
  }
}

/** Saves the master as a WAV file next to the original's name. */
function download(bits: BitDepth): void {
  if (!app.mastered) return;
  const suffix = bits === 16 ? ", 16-bit" : "";
  saveBlob(encodeWav(app.mastered, bits), `${app.fileName.replace(/\.[^.]+$/, "")} (Lacquer master${suffix}).wav`);
}

export function initResults(): void {
  $("download").addEventListener("click", () => download(24));
  $("download-16").addEventListener("click", () => download(16));
}
