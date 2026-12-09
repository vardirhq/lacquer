import "./style.css";
import { decode, encodeWav, levels, Player, type Decoded, type Stereo, type Version } from "./audio";
import { drawToneChart, formatDb, formatHz, type Series } from "./chart";
import type { FromWorker, Report, ToWorker } from "./protocol";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const all = <T extends HTMLElement = HTMLElement>(sel: string) => [...document.querySelectorAll<T>(sel)];

// ---------- State ----------

const settings = { target: -14, ceiling: -1, tone: 1, glue: 1, bass: 120 };
const GLUE = [
  { name: "off", ratio: "" },
  { name: "gentle", ratio: "2:1" },
  { name: "firm", ratio: "3:1" },
];

let fileName = "";
let original: Decoded | undefined;
let reference: (Decoded & { name: string }) | undefined;
let mastered: Stereo | undefined;
let report: Report | undefined;
let masteredWith = { ...settings, referenceName: "" };
let worker: Worker | undefined;
const player = new Player();

// ---------- Formatting ----------

/** Signed number with a real minus sign. */
function num(x: number, digits = 1, plus = false): string {
  if (!Number.isFinite(x)) return "–";
  const s = Math.abs(x).toFixed(digits);
  if (Number(s) === 0) return s;
  return x < 0 ? `−${s}` : plus ? `+${s}` : s;
}
const time = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const khz = (rate: number) => `${+(rate / 1000).toFixed(1)} kHz`;

// ---------- Views ----------

type View = "empty" | "processing" | "results";
function show(view: View): void {
  for (const v of ["empty", "processing", "results"] as View[]) $(`view-${v}`).hidden = v !== view;
  if (view === "processing") $("proc-title").focus();
  if (view === "results") {
    $("results-title").focus();
    startTicker();
  }
}

function bind(name: string, text: string): void {
  for (const el of all(`[data-bind="${name}"]`)) el.textContent = text;
}

// ---------- Settings chips ----------

function syncChips(): void {
  for (const group of all(".chips[data-setting]")) {
    const key = group.dataset.setting as keyof typeof settings;
    for (const chip of group.querySelectorAll<HTMLButtonElement>(".chip")) {
      chip.setAttribute("aria-pressed", String(Number(chip.dataset.value) === settings[key]));
    }
  }
}
for (const group of all(".chips[data-setting]")) {
  group.addEventListener("click", (e) => {
    const chip = (e.target as HTMLElement).closest<HTMLButtonElement>(".chip");
    if (!chip) return;
    settings[group.dataset.setting as keyof typeof settings] = Number(chip.dataset.value);
    syncChips();
  });
}
syncChips();

// ---------- Loading ----------

const emptyError = $("empty-error");
function showEmptyError(text: string): void {
  emptyError.textContent = text;
  emptyError.hidden = false;
}

async function loadFile(file: File): Promise<void> {
  if (!$("view-processing").hidden) return;
  emptyError.hidden = true;
  player.reset();
  setPlaying(false);
  try {
    original = await decode(file);
  } catch {
    show("empty");
    showEmptyError(`Couldn't read “${file.name}”. Try a WAV, FLAC or MP3 file.`);
    return;
  }
  fileName = file.name;
  const seconds = original.left.length / original.sampleRate;
  bind("file-name", file.name);
  bind("file-meta", `${time(seconds)} · ${khz(original.sampleRate)} · ${original.channels > 1 ? "stereo" : "mono"}`);
  startMastering();
}

$("choose").addEventListener("click", () => $<HTMLInputElement>("file").click());
$<HTMLInputElement>("file").addEventListener("change", (e) => {
  const input = e.target as HTMLInputElement;
  if (input.files?.[0]) void loadFile(input.files[0]);
  input.value = "";
});

// Tone reference

function showReference(): void {
  $("ref-add").hidden = !!reference;
  $("ref-loaded").hidden = !reference;
  $("tone-chips").hidden = !reference;
  $("ref-name").textContent = reference?.name ?? "";
  $("ref-name").title = reference?.name ?? "";
}
$("ref-add").addEventListener("click", () => $<HTMLInputElement>("ref-file").click());
$<HTMLInputElement>("ref-file").addEventListener("change", async (e) => {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  emptyError.hidden = true;
  try {
    reference = { ...(await decode(file)), name: file.name };
  } catch {
    showEmptyError(`Couldn't read the reference “${file.name}”. Try a WAV, FLAC or MP3 file.`);
    return;
  }
  showReference();
  $("ref-remove").focus();
});
$("ref-remove").addEventListener("click", () => {
  reference = undefined;
  showReference();
  $("ref-add").focus();
});

// Drop anywhere on the page.
const overlay = $("drag-overlay");
let dragDepth = 0;
const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes("Files") ?? false;
document.addEventListener("dragenter", (e) => {
  if (!hasFiles(e)) return;
  dragDepth++;
  overlay.hidden = false;
});
document.addEventListener("dragleave", () => {
  if (--dragDepth <= 0) {
    dragDepth = 0;
    overlay.hidden = true;
  }
});
document.addEventListener("dragover", (e) => {
  if (hasFiles(e)) e.preventDefault();
});
document.addEventListener("drop", (e) => {
  e.preventDefault();
  dragDepth = 0;
  overlay.hidden = true;
  const file = e.dataTransfer?.files[0];
  if (file) void loadFile(file);
});

// ---------- Waveforms ----------

function drawWave(wave: HTMLElement, data: Stereo): void {
  const width = wave.clientWidth || 800;
  const count = Math.max(40, Math.min(200, Math.floor((width - 32) / 5)));
  const heights = levels(data, count);
  for (const layer of wave.querySelectorAll<HTMLElement>(".wave-bars")) {
    layer.replaceChildren(
      ...heights.map((p) => {
        const bar = document.createElement("span");
        bar.style.height = `${Math.max(2, p * 88).toFixed(1)}%`;
        return bar;
      }),
    );
  }
}

function setWaveProgress(wave: HTMLElement, fraction: number): void {
  const f = Math.max(0, Math.min(1, fraction));
  wave.querySelector<HTMLElement>(".wave-lit")!.style.clipPath = `inset(0 ${(100 - f * 100).toFixed(2)}% 0 0)`;
  const head = wave.querySelector<HTMLElement>(".playhead");
  if (head) head.style.left = `calc(16px + (100% - 32px) * ${f.toFixed(4)})`;
}

// ---------- Mastering ----------

const SEGMENTS = 40;
const progress = $("progress");
progress.replaceChildren(...Array.from({ length: SEGMENTS }, () => document.createElement("span")));

function setProgress(fraction: number): void {
  const lit = Math.round(fraction * SEGMENTS);
  progress.querySelectorAll("span").forEach((s, i) => s.classList.toggle("on", i < lit));
  progress.setAttribute("aria-valuenow", String(Math.round(fraction * 100)));
  setWaveProgress($("proc-wave"), fraction);
}

function stage(name: string, state: "waiting" | "active" | "done", detail: string): void {
  const li = document.querySelector<HTMLElement>(`[data-stage="${name}"]`)!;
  li.classList.toggle("active", state === "active");
  li.classList.toggle("done", state === "done");
  li.querySelector("[data-detail]")!.textContent = detail;
}

function failed(message: string): void {
  worker?.terminate();
  worker = undefined;
  show("empty");
  showEmptyError(`Mastering failed: ${message}`);
}

function startMastering(): void {
  if (!original) return;
  masteredWith = { ...settings, referenceName: reference?.name ?? "" };
  show("processing");
  $("proc-settings").textContent = `Target ${num(settings.target, 0)} LUFS · Ceiling ${num(settings.ceiling)} dBTP`;
  $("proc-status").textContent = "Measuring loudness and peaks…";
  drawWave($("proc-wave"), original);
  setProgress(0.1);
  stage("decode", "done", original.nativeRate ? `${khz(original.sampleRate)}, kept as is` : `Resampled to ${khz(original.sampleRate)}`);
  stage("measure", "active", "Loudness and true peak");
  document.querySelector<HTMLElement>('[data-stage="tone"]')!.hidden = !reference;
  stage("tone", "waiting", "Waiting");
  document.querySelector<HTMLElement>('[data-stage="bass"]')!.hidden = settings.bass === 0;
  stage("bass", "waiting", "Waiting");
  document.querySelector<HTMLElement>('[data-stage="glue"]')!.hidden = settings.glue === 0;
  stage("glue", "waiting", "Waiting");
  stage("limit", "waiting", "Waiting");
  stage("verify", "waiting", "After each pass");

  worker?.terminate();
  worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  let maxPasses = 6;
  worker.onmessage = (e: MessageEvent<FromWorker>) => {
    const msg = e.data;
    switch (msg.type) {
      case "measured":
        maxPasses = msg.maxPasses;
        stage("measure", "done", `${num(msg.input.integratedLufs)} LUFS · ${num(msg.input.truePeakDbtp, 1, true)} dBTP`);
        // Show the first step that will run as active.
        if (reference) stage("tone", "active", `Toward ${reference.name}`);
        else if (settings.bass) stage("bass", "active", `Below ${settings.bass} Hz`);
        else if (settings.glue) stage("glue", "active", "Evening out loud passages");
        setProgress(0.25);
        break;
      case "pass":
        if (reference && msg.pass === 1) stage("tone", "done", settings.tone < 1 ? "Subtle EQ applied" : "EQ applied");
        if (msg.pass === 1) {
          stage("bass", "done", `Mono below ${settings.bass} Hz`);
          const g = GLUE[settings.glue];
          stage("glue", "done", `${g.name[0].toUpperCase()}${g.name.slice(1)}, ${g.ratio}`);
        }
        stage("limit", "active", `Pass ${msg.pass} of up to ${maxPasses}`);
        stage("verify", msg.pass > 1 ? "active" : "waiting", msg.pass > 1 ? "Tightening the ceiling" : "After each pass");
        $("proc-status").textContent = `Pass ${msg.pass} of up to ${maxPasses}: limiting, then checking true peaks.`;
        setProgress(0.25 + 0.7 * (1 - 0.5 ** msg.pass));
        break;
      case "done":
        worker?.terminate();
        worker = undefined;
        setProgress(1);
        finish(msg.left, msg.right, msg.report, msg.seconds);
        break;
      case "error":
        failed(msg.message);
        break;
    }
  };
  worker.onerror = (e) => failed(e.message || "the engine stopped unexpectedly");
  // Copies, so the original stays available for playback.
  const job: ToWorker = {
    left: original.left.slice(),
    right: original.right.slice(),
    sampleRate: original.sampleRate,
    targetLufs: settings.target,
    ceilingDb: settings.ceiling,
    toneStrength: settings.tone,
    glue: settings.glue,
    monoBassHz: settings.bass,
    reference: reference && {
      left: reference.left.slice(),
      right: reference.right.slice(),
      sampleRate: reference.sampleRate,
    },
  };
  const transfer: Transferable[] = [job.left.buffer, job.right.buffer];
  if (job.reference) transfer.push(job.reference.left.buffer, job.reference.right.buffer);
  worker.postMessage(job, transfer);
}

$("cancel").addEventListener("click", () => {
  worker?.terminate();
  worker = undefined;
  show("empty");
  $("choose").focus();
});

// ---------- Results ----------

function leds(el: HTMLElement, value: number, min: number, max: number): void {
  const n = 24;
  const lit = Number.isFinite(value) ? Math.round(((value - min) / (max - min)) * n) : 0;
  el.replaceChildren(
    ...Array.from({ length: n }, (_, i) => {
      const s = document.createElement("span");
      if (i < lit) s.className = "on";
      return s;
    }),
  );
}

function finish(left: Float32Array, right: Float32Array, r: Report, seconds: number): void {
  if (!original) return;
  mastered = { left, right, sampleRate: original.sampleRate };
  report = r;
  player.reset();
  player.load("original", original);
  player.load("master", mastered);

  const duration = original.left.length / original.sampleRate;
  bind("file-meta-done", `${time(duration)} · ${khz(original.sampleRate)} · ${original.channels > 1 ? "stereo" : "mono"} · mastered in ${seconds.toFixed(1)} s`);
  $("time-total").textContent = time(duration);

  leds($("loud-original"), r.input.integratedLufs, -36, 0);
  leds($("loud-master"), r.output.integratedLufs, -36, 0);
  leds($("peak-original"), r.input.truePeakDbtp, -12, 3);
  leds($("peak-master"), r.output.truePeakDbtp, -12, 3);
  $("loud-original-value").textContent = num(r.input.integratedLufs);
  $("loud-master-value").textContent = num(r.output.integratedLufs);
  $("peak-original-value").textContent = num(r.input.truePeakDbtp, 1, true);
  $("peak-master-value").textContent = num(r.output.truePeakDbtp, 1, true);
  $("gain-value").textContent = `${num(r.gainDb, 1, true)} dB`;
  $("glue-value").textContent = masteredWith.glue === 0 ? "Off" : `${num(r.glueAverageDb)} dB`;
  $("limit-value").textContent = r.maxGainReductionDb > 0.05 ? `${num(r.maxGainReductionDb)} dB` : "None";

  // One line per step, in the order the chain runs them.
  const target = masteredWith.target;
  const lines: string[] = [];
  lines.push(r.eqMid.length ? toneSummary(r) : "Tone left as is. Add a reference track to match a song's tone.");
  lines.push(bassSummary(r));
  const glue = GLUE[masteredWith.glue];
  lines.push(
    masteredWith.glue === 0
      ? "No glue compression: it was set to off."
      : r.glueMaxDb < 0.1
        ? `Glue compression (${glue.name}, ${glue.ratio}) found nothing to even out.`
        : `Glued the mix with ${glue.name} compression (${glue.ratio}): about ${num(r.glueAverageDb)} dB on average, and up to ${num(r.glueMaxDb)} dB on the loudest passages.`,
  );
  lines.push(`${r.gainDb >= 0 ? "Raised" : "Lowered"} the level by ${num(Math.abs(r.gainDb))} dB to reach your ${num(target, 0)} LUFS target.`);
  lines.push(
    r.maxGainReductionDb > 0.05
      ? `Held every peak, including those between samples, at or under ${num(masteredWith.ceiling)} dBTP. The loudest hits were turned down by up to ${num(r.maxGainReductionDb)} dB.`
      : `Peaks stayed under ${num(masteredWith.ceiling)} dBTP without any limiting.`,
  );
  if (Math.abs(r.output.integratedLufs - target) > 0.3) {
    lines.push(`Reached ${num(r.output.integratedLufs)} LUFS rather than ${num(target, 0)}, to keep peaks under the ceiling.`);
  }
  $("summary").replaceChildren(
    ...lines.map((t) => {
      const li = document.createElement("li");
      li.textContent = t;
      return li;
    }),
  );

  show("results");
  select("master");
  setWaveProgress($("wave"), 0);
  showTone(r);
}

// Mono low end

function bassSummary(r: Report): string {
  if (!r.bassCrossoverHz) return "Bass stereo width left as is: mono low end was off.";
  const hz = `${r.bassCrossoverHz} Hz`;
  if (r.bassWidthBeforeDb < -40) return `The bass below ${hz} was already mono, so nothing changed there.`;
  const w = r.bassWidthBeforeDb;
  const before =
    w > 0.5
      ? `its stereo part was ${num(w, 0)} dB louder than its centre`
      : w >= -0.5
        ? "its stereo part was as loud as its centre"
        : `its stereo part sat ${num(Math.abs(w), 0)} dB below its centre`;
  return `Made everything below ${hz} mono. Before, ${before}.`;
}

// Tone match

function toneSummary(r: Report): string {
  const name = `“${masteredWith.referenceName}”`;
  const v = r.eqMid;
  // Describe the biggest boost and cut, naming the whole range of bands
  // within 0.5 dB of each extreme.
  const describe = (extreme: number, near: (x: number) => boolean) => {
    const bands = v.map((x, i) => (near(x) ? i : -1)).filter((i) => i >= 0);
    const lo = formatHz(r.bandCenters[bands[0]]);
    const hi = formatHz(r.bandCenters[bands[bands.length - 1]]);
    return `${formatDb(extreme)} ${lo === hi ? `around ${lo}` : `from ${lo} to ${hi}`}`;
  };
  const max = Math.max(...v);
  const min = Math.min(...v);
  const parts: string[] = [];
  if (max >= 0.5) parts.push(`up to ${describe(max, (x) => x >= max - 0.5)}`);
  if (min <= -0.5) parts.push(`up to ${describe(min, (x) => x <= min + 0.5)}`);
  if (!parts.length) return `Your mix's tone was already close to ${name}, so the EQ changed less than 0.5 dB anywhere.`;
  return `Moved the tonal balance toward ${name}: ${parts.join(", and ")}.`;
}

function toneSeries(r: Report): Series[] {
  const series: Series[] = [{ name: "Mid", color: "#f0582a", values: r.eqMid }];
  if (r.eqSide.some((v) => Math.abs(v) > 0.01)) series.push({ name: "Side", color: "#4f8fea", values: r.eqSide });
  return series;
}

function showTone(r: Report): void {
  const panel = $("tone-panel");
  panel.hidden = !r.eqMid.length;
  if (panel.hidden) return;
  const strength = masteredWith.tone < 1 ? "subtle" : "full";
  $("tone-caption").textContent = `The EQ that moved your mix toward “${masteredWith.referenceName}” (${strength} strength). Above the line is a boost, below is a cut.`;
  const series = toneSeries(r);
  $("legend-side").hidden = series.length < 2;
  $("tone-legend").hidden = series.length < 2;
  drawToneChart($<SVGSVGElement & HTMLElement>("tone-svg"), $("tone-tip"), r.bandCenters, series);

  const table = $("tone-table");
  const row = (cells: string[], head = false) => {
    const tr = document.createElement("tr");
    for (const c of cells) {
      const td = document.createElement(head ? "th" : "td");
      td.textContent = c;
      tr.append(td);
    }
    return tr;
  };
  table.replaceChildren(
    row(["Frequency", ...series.map((s) => s.name)], true),
    ...r.bandCenters.map((f, i) => row([formatHz(f), ...series.map((s) => formatDb(s.values[i]))])),
  );
}

// A/B and loudness matching

const matchBtn = $("match");
function select(version: Version): void {
  player.switchTo(version);
  $("ab-original").setAttribute("aria-pressed", String(version === "original"));
  $("ab-master").setAttribute("aria-pressed", String(version === "master"));
  $("wave").classList.toggle("is-original", version === "original");
  $("wave-label").textContent = version === "master" ? "Master" : "Original";
  const data = version === "master" ? mastered : original;
  if (data) drawWave($("wave"), data);
  applyMatch();
}

function applyMatch(): void {
  if (!report) return;
  const match = matchBtn.getAttribute("aria-pressed") === "true";
  const diff = report.output.integratedLufs - report.input.integratedLufs;
  player.setGainDb("master", match ? -diff : 0);
  const amount = `${num(Math.abs(diff))} dB`;
  let note = "Levels are not matched, so the louder version will tend to sound better.";
  if (match) {
    note =
      player.current === "master"
        ? `Master playing ${amount} ${diff >= 0 ? "quieter" : "louder"}, at the same loudness as the original.`
        : `Original playing at its own level. The master is turned ${diff >= 0 ? "down" : "up"} ${amount} to match it.`;
  }
  $("match-note").textContent = note;
}

$("ab-original").addEventListener("click", () => select("original"));
$("ab-master").addEventListener("click", () => select("master"));
matchBtn.addEventListener("click", () => {
  matchBtn.setAttribute("aria-pressed", String(matchBtn.getAttribute("aria-pressed") !== "true"));
  applyMatch();
});

// Transport

const playBtn = $("play");
function setPlaying(on: boolean): void {
  playBtn.classList.toggle("playing", on);
  playBtn.setAttribute("aria-label", on ? "Pause" : "Play");
}
player.onEnded = () => setPlaying(false);
playBtn.addEventListener("click", () => {
  if (player.playing) player.pause();
  else player.play();
  setPlaying(player.playing);
});

const wave = $("wave");
wave.addEventListener("pointerdown", (e) => {
  const rect = wave.getBoundingClientRect();
  player.seek(((e.clientX - rect.left - 16) / (rect.width - 32)) * player.duration);
});
wave.addEventListener("keydown", (e) => {
  const moves: Record<string, number> = {
    ArrowLeft: player.position - 5,
    ArrowRight: player.position + 5,
    Home: 0,
    End: player.duration,
  };
  if (e.key in moves) {
    e.preventDefault();
    player.seek(moves[e.key]);
  }
});

let ticking = false;
function startTicker(): void {
  if (ticking) return;
  ticking = true;
  const tick = () => {
    if ($("view-results").hidden) {
      ticking = false;
      return;
    }
    const d = player.duration;
    const f = d > 0 ? player.position / d : 0;
    setWaveProgress(wave, f);
    wave.setAttribute("aria-valuenow", String(Math.round(f * 100)));
    wave.setAttribute("aria-valuetext", `${time(player.position)} of ${time(d)}`);
    $("time-now").textContent = time(player.position);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

let resizeTimer = 0;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(() => {
    const data = player.current === "master" ? mastered : original;
    if (data && !$("view-results").hidden) drawWave(wave, data);
    if (report && !$("tone-panel").hidden) showTone(report);
  }, 150);
});

// Actions

$("download").addEventListener("click", () => {
  if (!mastered) return;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(encodeWav(mastered));
  a.download = `${fileName.replace(/\.[^.]+$/, "")} (Lacquer master).wav`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
});

$("another").addEventListener("click", () => {
  player.reset();
  setPlaying(false);
  original = mastered = report = undefined;
  show("empty");
  $("choose").focus();
});

$("again").addEventListener("click", () => {
  player.reset();
  setPlaying(false);
  startMastering();
});
