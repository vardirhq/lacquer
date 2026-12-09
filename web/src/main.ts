import "./style.css";
import { decode, encodeWav, levels, Player, type Decoded, type Stereo, type Version } from "./audio";
import { drawToneChart, formatDb, formatHz, type Series } from "./chart";
import {
  autoSettings,
  type FromWorker,
  type Listening,
  type Report,
  type Settings,
  type StyleIndex,
  type ToWorker,
} from "./protocol";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const all = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => [...root.querySelectorAll<T>(sel)];
const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// ---------- State ----------

const STYLE_NAMES = ["Acoustic", "Pop", "Rock", "Beat-driven"];
const STYLE_NOUNS = ["acoustic", "pop", "rock", "beat-driven"];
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
let listening: Listening | undefined;
/** What the Adjust chips show. */
let settings: Settings | undefined;
/** What the current master was made with. */
let masteredWith: Settings | undefined;
let worker: Worker | undefined;
const player = new Player();

const autoFor = (style: StyleIndex) => autoSettings(listening!, style, !!reference);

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

// ---------- Motion helpers ----------

/** Counts a number shown in `el` from its last value to `to`. */
function countTo(el: HTMLElement, to: number, format: (v: number) => string, ms = 700): void {
  const from = Number(el.dataset.value ?? NaN);
  el.dataset.value = String(to);
  if (reducedMotion() || !Number.isFinite(from) || !Number.isFinite(to) || from === to) {
    el.textContent = format(to);
    return;
  }
  const start = performance.now();
  const step = (now: number) => {
    const t = Math.min(1, (now - start) / ms);
    const eased = 1 - (1 - t) ** 3;
    el.textContent = format(from + (to - from) * eased);
    if (t < 1 && el.dataset.value === String(to)) requestAnimationFrame(step);
    else if (t >= 1) el.textContent = format(to);
  };
  requestAnimationFrame(step);
}

/** Restarts a CSS entrance animation on an element. */
function replay(el: Element, cls: string): void {
  el.classList.remove(cls);
  void (el as HTMLElement).offsetWidth;
  el.classList.add(cls);
}

// ---------- Views ----------

type View = "empty" | "processing" | "results";
function show(view: View): void {
  for (const v of ["empty", "processing", "results"] as View[]) {
    const el = $(`view-${v}`);
    const visible = v === view;
    if (visible && el.hidden) replay(el, "enter");
    el.hidden = !visible;
  }
  window.scrollTo({ top: 0, behavior: reducedMotion() ? "auto" : "smooth" });
  if (view === "processing") $("proc-title").focus({ preventScroll: true });
  if (view === "results") {
    $("results-title").focus({ preventScroll: true });
    startTicker();
  }
}

function bind(name: string, text: string): void {
  for (const el of all(`[data-bind="${name}"]`)) el.textContent = text;
}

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
  masterAutomatically();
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
  $("ref-name").textContent = reference?.name ?? "";
  $("ref-name").title = reference?.name ?? "";
  $("tone-ref-chip").textContent = reference ? "Reference" : "Reference…";
  $("tone-ref-chip").title = reference ? reference.name : "Choose a reference track";
}

/** Called after a reference is chosen; set by whoever opened the picker. */
let onReferenceLoaded: (() => void) | undefined;
$("ref-add").addEventListener("click", () => {
  onReferenceLoaded = () => $("ref-remove").focus();
  $<HTMLInputElement>("ref-file").click();
});
$<HTMLInputElement>("ref-file").addEventListener("change", async (e) => {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  emptyError.hidden = true;
  try {
    reference = { ...(await decode(file)), name: file.name };
  } catch {
    const message = `Couldn't read the reference “${file.name}”. Try a WAV, FLAC or MP3 file.`;
    if ($("view-results").hidden) showEmptyError(message);
    else $("adjust-status").textContent = message;
    return;
  }
  showReference();
  onReferenceLoaded?.();
  onReferenceLoaded = undefined;
});
$("ref-remove").addEventListener("click", () => {
  reference = undefined;
  showReference();
  $("ref-add").focus();
});
showReference();

// Drop anywhere on the page.
const overlay = $("drag-overlay");
let dragDepth = 0;
const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes("Files") ?? false;
document.addEventListener("dragenter", (e) => {
  if (!hasFiles(e)) return;
  dragDepth++;
  overlay.hidden = false;
  document.body.classList.add("dragging");
});
document.addEventListener("dragleave", () => {
  if (--dragDepth <= 0) {
    dragDepth = 0;
    overlay.hidden = true;
    document.body.classList.remove("dragging");
  }
});
document.addEventListener("dragover", (e) => {
  if (hasFiles(e)) e.preventDefault();
});
document.addEventListener("drop", (e) => {
  e.preventDefault();
  dragDepth = 0;
  overlay.hidden = true;
  document.body.classList.remove("dragging");
  const file = e.dataTransfer?.files[0];
  if (file) void loadFile(file);
});

// ---------- Waveforms ----------

/** Draws level bars. If the bar count is unchanged the bars glide to their
 * new heights (CSS transition); otherwise they grow in from the centre. */
function drawWave(wave: HTMLElement, data: Stereo): void {
  const width = wave.clientWidth || 800;
  const count = Math.max(40, Math.min(200, Math.floor((width - 32) / 5)));
  const heights = levels(data, count);
  for (const layer of all(".wave-bars", wave)) {
    if (layer.children.length === count) {
      [...layer.children].forEach((bar, i) => ((bar as HTMLElement).style.height = `${Math.max(2, heights[i] * 88).toFixed(1)}%`));
      continue;
    }
    layer.replaceChildren(
      ...heights.map((p, i) => {
        const bar = document.createElement("span");
        bar.style.height = `${Math.max(2, p * 88).toFixed(1)}%`;
        bar.style.setProperty("--i", String(i / count));
        return bar;
      }),
    );
    replay(layer, "grow");
  }
}

function setWaveProgress(wave: HTMLElement, fraction: number): void {
  const f = Math.max(0, Math.min(1, fraction));
  wave.querySelector<HTMLElement>(".wave-lit")!.style.clipPath = `inset(0 ${(100 - f * 100).toFixed(2)}% 0 0)`;
  const at = `calc(16px + (100% - 32px) * ${f.toFixed(4)})`;
  const head = wave.querySelector<HTMLElement>(".playhead");
  if (head) head.style.left = at;
  const edge = wave.querySelector<HTMLElement>(".wave-edge");
  if (edge) edge.style.left = at;
}

// ---------- Mastering ----------

const SEGMENTS = 40;
const progress = $("progress");
progress.replaceChildren(
  ...Array.from({ length: SEGMENTS }, () => document.createElement("span")),
);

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
const stageShown = (name: string, on: boolean) => (document.querySelector<HTMLElement>(`[data-stage="${name}"]`)!.hidden = !on);

function makeJob(auto: boolean, s: Settings): { job: ToWorker; transfer: Transferable[] } {
  // Copies, so the original stays available for playback.
  const job: ToWorker = {
    left: original!.left.slice(),
    right: original!.right.slice(),
    sampleRate: original!.sampleRate,
    auto,
    settings: s,
    reference: reference && {
      left: reference.left.slice(),
      right: reference.right.slice(),
      sampleRate: reference.sampleRate,
    },
  };
  const transfer: Transferable[] = [job.left.buffer, job.right.buffer];
  if (job.reference) transfer.push(job.reference.left.buffer, job.reference.right.buffer);
  return { job, transfer };
}

function runWorker(auto: boolean, s: Settings, on: (msg: FromWorker) => void, onFail: (message: string) => void): void {
  worker?.terminate();
  const w = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  worker = w;
  w.onmessage = (e: MessageEvent<FromWorker>) => {
    if (worker !== w) return;
    if (e.data.type === "done" || e.data.type === "error") {
      w.terminate();
      worker = undefined;
    }
    if (e.data.type === "error") onFail(e.data.message);
    else on(e.data);
  };
  w.onerror = (e) => {
    if (worker !== w) return;
    w.terminate();
    worker = undefined;
    onFail(e.message || "the engine stopped unexpectedly");
  };
  const { job, transfer } = makeJob(auto, s);
  w.postMessage(job, transfer);
}

/** First master of a file: listen, pick settings, master. */
function masterAutomatically(): void {
  if (!original) return;
  listening = undefined;
  show("processing");
  $("proc-settings").textContent = "Auto";
  $("proc-status").textContent = "Listening to your mix…";
  $("proc-traits").replaceChildren();
  drawWave($("proc-wave"), original);
  setProgress(0.06);
  stage("decode", "done", original.nativeRate ? `${khz(original.sampleRate)}, kept as is` : `Resampled to ${khz(original.sampleRate)}`);
  stage("measure", "active", "Loudness and true peak");
  stage("listen", "waiting", "Tone, beat, low end");
  for (const name of ["tone", "bass", "glue"]) {
    stageShown(name, true);
    stage(name, "waiting", "Waiting");
  }
  stage("limit", "waiting", "Waiting");
  stage("verify", "waiting", "After each pass");

  let maxPasses = 6;
  let s: Settings | undefined;
  runWorker(
    true,
    // Placeholder; the worker picks the settings.
    { style: 1, target: -14, ceiling: -1, tone: 1, glue: 1, bass: 120 },
    (msg) => {
      switch (msg.type) {
        case "measured":
          maxPasses = msg.maxPasses;
          stage("measure", "done", `${num(msg.input.integratedLufs)} LUFS · ${num(msg.input.truePeakDbtp, 1, true)} dBTP`);
          stage("listen", "active", "Tone, beat, low end");
          setProgress(0.18);
          break;
        case "listened": {
          listening = msg.listening;
          s = msg.settings;
          settings = { ...s };
          stage("listen", "done", `Sounds ${STYLE_NOUNS[listening.style]}`);
          $("proc-settings").textContent = `${STYLE_NAMES[s.style]} · ${num(s.target, 0)} LUFS · ${num(s.ceiling)} dBTP`;
          showTraits($("proc-traits"), listening);
          stageShown("tone", s.tone !== 0);
          stageShown("bass", s.bass !== 0);
          stageShown("glue", s.glue !== 0);
          const first = s.tone ? "tone" : s.bass ? "bass" : s.glue ? "glue" : "";
          if (first) stage(first, "active", first === "tone" ? (s.tone === 2 ? `Toward ${reference?.name}` : "Checking the tonal tilt") : first === "bass" ? `Below ${s.bass} Hz` : "Evening out loud passages");
          $("proc-status").textContent = `Sounds ${STYLE_NOUNS[listening.style]}. Mastering to suit…`;
          setProgress(0.28);
          break;
        }
        case "pass":
          if (msg.pass === 1 && s) {
            stage("tone", "done", s.tone === 2 ? "Matched to the reference" : "Auto EQ");
            stage("bass", "done", `Mono below ${s.bass} Hz`);
            const g = GLUE[s.glue];
            stage("glue", "done", `${g.name[0].toUpperCase()}${g.name.slice(1)}, ${g.ratio}`);
          }
          stage("limit", "active", `Pass ${msg.pass} of up to ${maxPasses}`);
          stage("verify", msg.pass > 1 ? "active" : "waiting", msg.pass > 1 ? "Tightening the ceiling" : "After each pass");
          $("proc-status").textContent = `Pass ${msg.pass} of up to ${maxPasses}: limiting, then checking true peaks.`;
          setProgress(0.28 + 0.68 * (1 - 0.5 ** msg.pass));
          break;
        case "done":
          stage("limit", "done", "Done");
          stage("verify", "done", `${num(msg.report.output.truePeakDbtp, 1, true)} dBTP`);
          setProgress(1);
          // A short beat so the finished state registers before the switch.
          setTimeout(() => finish(msg.left, msg.right, msg.report, msg.settings, msg.seconds, false), reducedMotion() ? 0 : 450);
          break;
      }
    },
    (message) => {
      show("empty");
      showEmptyError(`Mastering failed: ${message}`);
    },
  );
}

$("cancel").addEventListener("click", () => {
  worker?.terminate();
  worker = undefined;
  show("empty");
  $("choose").focus();
});

// ---------- Re-mastering in place ----------

let remasterTimer = 0;
function scheduleRemaster(): void {
  clearTimeout(remasterTimer);
  setUpdating(true, 0.04);
  remasterTimer = window.setTimeout(remaster, 260);
}

function setUpdating(on: boolean, fraction = 0): void {
  $("adjust").classList.toggle("updating", on);
  $("wave").classList.toggle("updating", on);
  $("mini-progress").querySelector("span")!.style.width = `${(fraction * 100).toFixed(1)}%`;
  if (on) $("adjust-status").textContent = "Updating the master…";
}

function remaster(): void {
  if (!original || !settings) return;
  const s = { ...settings };
  runWorker(
    false,
    s,
    (msg) => {
      if (msg.type === "measured") setUpdating(true, 0.2);
      if (msg.type === "pass") setUpdating(true, 0.25 + 0.7 * (1 - 0.5 ** msg.pass));
      if (msg.type === "done") {
        setUpdating(true, 1);
        finish(msg.left, msg.right, msg.report, msg.settings, msg.seconds, true);
      }
    },
    (message) => {
      setUpdating(false);
      $("adjust-status").textContent = `Couldn't update the master: ${message}`;
    },
  );
}

// ---------- Adjust panel ----------

function syncChips(): void {
  if (!settings || !listening) return;
  const auto = autoFor(settings.style);
  for (const group of all(".chips[data-setting]")) {
    const key = group.dataset.setting as keyof Settings;
    const pick = key === "style" ? listening.style : auto[key];
    for (const chip of all<HTMLButtonElement>(".chip", group)) {
      const v = Number(chip.dataset.value);
      chip.setAttribute("aria-pressed", String(v === settings[key]));
      chip.toggleAttribute("data-auto", v === pick);
    }
  }
  const atAuto = JSON.stringify(settings) === JSON.stringify(autoFor(listening.style));
  $<HTMLButtonElement>("reset-auto").disabled = atAuto;
}

function change(next: Settings): void {
  settings = next;
  syncChips();
  scheduleRemaster();
}

for (const group of all(".chips[data-setting]")) {
  group.addEventListener("click", (e) => {
    const chip = (e.target as HTMLElement).closest<HTMLButtonElement>(".chip");
    if (!chip || !settings || !listening) return;
    const key = group.dataset.setting as keyof Settings;
    const value = Number(chip.dataset.value);
    if (key === "style") {
      // A style brings its own picks; the ceiling is a delivery choice and stays.
      change({ ...autoFor(value as StyleIndex), ceiling: settings.ceiling });
    } else if (key === "tone" && value === 2 && !reference) {
      onReferenceLoaded = () => settings && change({ ...settings, tone: 2 });
      $<HTMLInputElement>("ref-file").click();
    } else if (settings[key] !== value) {
      change({ ...settings, [key]: value });
    }
  });
}

$("reset-auto").addEventListener("click", () => {
  if (listening) change(autoFor(listening.style));
});

// ---------- Results ----------

function leds(el: HTMLElement, value: number, min: number, max: number): void {
  const n = 24;
  if (el.children.length !== n) {
    el.replaceChildren(
      ...Array.from({ length: n }, (_, i) => {
        const s = document.createElement("span");
        s.style.setProperty("--i", String(i));
        return s;
      }),
    );
  }
  const lit = Number.isFinite(value) ? Math.round(((value - min) / (max - min)) * n) : 0;
  [...el.children].forEach((s, i) => s.classList.toggle("on", i < lit));
}

function finish(left: Float32Array, right: Float32Array, r: Report, s: Settings, seconds: number, inline: boolean): void {
  if (!original || !listening) return;
  mastered = { left, right, sampleRate: original.sampleRate };
  report = r;
  masteredWith = s;
  if (inline) {
    player.replace("master", mastered);
  } else {
    player.reset();
    player.load("original", original);
    player.load("master", mastered);
    // Fresh meters animate up from zero.
    const floors: Record<string, number> = { "loud-original-value": -36, "loud-master-value": -36, "peak-original-value": -12, "peak-master-value": -12, "gain-value": 0, "glue-value": 0, "limit-value": 0 };
    for (const [id, v] of Object.entries(floors)) $(id).dataset.value = String(v);
  }

  const duration = original.left.length / original.sampleRate;
  bind("file-meta-done", `${time(duration)} · ${khz(original.sampleRate)} · ${original.channels > 1 ? "stereo" : "mono"} · mastered in ${seconds.toFixed(1)} s`);
  $("time-total").textContent = time(duration);

  if (!inline) show("results");
  leds($("loud-original"), r.input.integratedLufs, -36, 0);
  leds($("loud-master"), r.output.integratedLufs, -36, 0);
  leds($("peak-original"), r.input.truePeakDbtp, -12, 3);
  leds($("peak-master"), r.output.truePeakDbtp, -12, 3);
  countTo($("loud-original-value"), r.input.integratedLufs, (v) => num(v));
  countTo($("loud-master-value"), r.output.integratedLufs, (v) => num(v));
  countTo($("peak-original-value"), r.input.truePeakDbtp, (v) => num(v, 1, true));
  countTo($("peak-master-value"), r.output.truePeakDbtp, (v) => num(v, 1, true));
  countTo($("gain-value"), r.gainDb, (v) => `${num(v, 1, true)} dB`);
  if (s.glue === 0) {
    $("glue-value").textContent = "Off";
    delete $("glue-value").dataset.value;
  } else countTo($("glue-value"), r.glueAverageDb, (v) => `${num(v)} dB`);
  if (r.maxGainReductionDb > 0.05) countTo($("limit-value"), r.maxGainReductionDb, (v) => `${num(v)} dB`);
  else {
    $("limit-value").textContent = "None";
    delete $("limit-value").dataset.value;
  }

  showHeard(listening, s);
  showSummary(r, s);
  showTone(r, s);
  syncChips();
  setUpdating(false);
  $("adjust-status").innerHTML = "";
  $("adjust-status").append(
    Object.assign(document.createElement("span"), { className: "auto-dot", ariaHidden: "true" }),
    inline ? `Updated in ${seconds.toFixed(1)} s. The dot marks Lacquer's pick.` : "Marks Lacquer's pick. Changes update the master.",
  );

  if (inline) {
    if (player.current === "master") drawWave($("wave"), mastered);
    applyMatch();
  } else {
    select("master");
    setWaveProgress($("wave"), 0);
  }
}

// What Lacquer heard

interface Trait {
  text: string;
  tone: "on" | "off";
}

function traits(l: Listening, style: StyleIndex): Trait[] {
  const out: Trait[] = [];
  out.push(l.pulse >= 0.6 ? { text: "Steady beat", tone: "on" } : l.pulse >= 0.45 ? { text: "Some pulse", tone: "on" } : { text: "Free rhythm", tone: "off" });
  out.push(l.subDb > -12 ? { text: "Heavy sub", tone: "on" } : l.subDb < -25 ? { text: "Light low end", tone: "off" } : { text: "Solid low end", tone: "on" });
  const p = l.plans[style];
  out.push(
    l.tiltDbPerOctave < p.tiltLow
      ? { text: "Darker than usual", tone: "on" }
      : l.tiltDbPerOctave > p.tiltHigh
        ? { text: "Brighter than usual", tone: "on" }
        : { text: "Balanced tone", tone: "off" },
  );
  out.push(l.plrDb >= 14 ? { text: "Very dynamic", tone: "on" } : l.plrDb <= 9 ? { text: "Already dense", tone: "on" } : { text: "Moderate dynamics", tone: "off" });
  if (l.bassWidthDb > -12) out.push({ text: "Wide bass", tone: "on" });
  if (l.widthDb < -30) out.push({ text: "Nearly mono", tone: "off" });
  else if (l.widthDb > -8) out.push({ text: "Wide stereo", tone: "on" });
  return out;
}

function showTraits(list: HTMLElement, l: Listening, style: StyleIndex = l.style): void {
  list.replaceChildren(
    ...traits(l, style).map((t, i) => {
      const li = document.createElement("li");
      li.className = `trait trait-${t.tone}`;
      li.textContent = t.text;
      li.style.setProperty("--i", String(i));
      return li;
    }),
  );
}

function heardSentence(l: Listening): string {
  switch (l.style) {
    case 3:
      return `Sounds beat-driven: a steady beat${l.subDb > -15 ? " over solid sub bass" : ""}.`;
    case 2:
      return "Sounds like rock: dense and bright, without a machine-steady beat.";
    case 0:
      return `Sounds acoustic: wide dynamics${l.pulse < 0.3 ? " and no steady beat" : ""}.`;
    default:
      return "Sounds closest to pop: it doesn't lean strongly toward acoustic, rock or beat-driven music.";
  }
}

function showHeard(l: Listening, s: Settings): void {
  let text = heardSentence(l);
  if (s.style !== l.style) text += ` You're mastering it as ${STYLE_NOUNS[s.style]}.`;
  $("heard").textContent = text;
  const key = `${l.style}-${s.style}`;
  const list = $("traits");
  if (list.dataset.key !== key) {
    list.dataset.key = key;
    showTraits(list, l, s.style);
  }
}

// What it did

function showSummary(r: Report, s: Settings): void {
  const lines: string[] = [];
  lines.push(toneSummary(r, s));
  lines.push(bassSummary(r));
  const glue = GLUE[s.glue];
  lines.push(
    s.glue === 0
      ? "No glue compression."
      : r.glueMaxDb < 0.1
        ? `Glue compression (${glue.name}, ${glue.ratio}) found nothing to even out.`
        : `Glued the mix with ${glue.name} compression (${glue.ratio}): about ${num(r.glueAverageDb)} dB on average, and up to ${num(r.glueMaxDb)} dB on the loudest passages.`,
  );
  lines.push(`${r.gainDb >= 0 ? "Raised" : "Lowered"} the level by ${num(Math.abs(r.gainDb))} dB to reach ${num(s.target, 0)} LUFS.`);
  lines.push(
    r.maxGainReductionDb > 0.05
      ? `Held every peak, including those between samples, at or under ${num(s.ceiling)} dBTP. The loudest hits were turned down by up to ${num(r.maxGainReductionDb)} dB.`
      : `Peaks stayed under ${num(s.ceiling)} dBTP without any limiting.`,
  );
  if (Math.abs(r.output.integratedLufs - s.target) > 0.3) {
    lines.push(`Reached ${num(r.output.integratedLufs)} LUFS rather than ${num(s.target, 0)}, to keep peaks under the ceiling.`);
  }
  $("summary").replaceChildren(
    ...lines.map((t, i) => {
      const li = document.createElement("li");
      li.textContent = t;
      li.style.setProperty("--i", String(i));
      return li;
    }),
  );
}

function bassSummary(r: Report): string {
  if (!r.bassCrossoverHz) return "Bass stereo width left as mixed.";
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

const eqIsFlat = (r: Report) => !r.eqMid.length || r.eqMid.every((v) => Math.abs(v) < 0.05);

function toneSummary(r: Report, s: Settings): string {
  if (s.tone === 0) return "Tone left as mixed.";
  if (s.tone === 1) {
    const style = STYLE_NOUNS[s.style];
    if (eqIsFlat(r)) return `Tone left as mixed: its balance already sits where ${style} masters usually do.`;
    const top = r.eqMid[27];
    const max = Math.max(...r.eqMid);
    const min = Math.min(...r.eqMid);
    return top > 0
      ? `The mix was darker than most ${style} masters, so Lacquer tilted it brighter around 1 kHz: up to ${formatDb(max)} on top and ${formatDb(min)} at the bottom.`
      : `The mix was brighter than most ${style} masters, so Lacquer tilted it warmer around 1 kHz: ${formatDb(min)} on top and up to ${formatDb(max)} at the bottom.`;
  }
  const name = `“${reference?.name ?? "the reference"}”`;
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
  const sideDiffers = r.eqSide.some((v, i) => Math.abs(v - r.eqMid[i]) > 0.01);
  if (sideDiffers && r.eqSide.some((v) => Math.abs(v) > 0.01)) series.push({ name: "Side", color: "#4f8fea", values: r.eqSide });
  return series;
}

function showTone(r: Report, s: Settings): void {
  const panel = $("tone-panel");
  panel.hidden = eqIsFlat(r);
  if (panel.hidden) return;
  $("tone-heading").textContent = s.tone === 2 ? "Tone match" : "Auto tone";
  $("tone-caption").textContent =
    s.tone === 2
      ? `The EQ that moved your mix toward “${reference?.name}”. Above the line is a boost, below is a cut.`
      : `A gentle tilt toward the tonal balance usual for ${STYLE_NOUNS[s.style]} masters. Above the line is a boost, below is a cut.`;
  const series = toneSeries(r);
  $("legend-side").hidden = series.length < 2;
  $("tone-legend").hidden = series.length < 2;
  drawToneChart($<SVGSVGElement & HTMLElement>("tone-svg"), $("tone-tip"), r.bandCenters, series);
  replay($("tone-chart"), "draw");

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
    row(["Frequency", ...series.map((x) => x.name)], true),
    ...r.bandCenters.map((f, i) => row([formatHz(f), ...series.map((x) => formatDb(x.values[i]))])),
  );
}

// A/B and loudness matching

const matchBtn = $("match");
function select(version: Version): void {
  player.switchTo(version);
  $("ab-original").setAttribute("aria-pressed", String(version === "original"));
  $("ab-master").setAttribute("aria-pressed", String(version === "master"));
  $("wave").classList.toggle("is-original", version === "original");
  document.querySelector(".segmented")!.classList.toggle("is-original", version === "original");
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
  $("wave").classList.toggle("playing", on);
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
    if (report && masteredWith && !$("tone-panel").hidden) showTone(report, masteredWith);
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
  worker?.terminate();
  worker = undefined;
  clearTimeout(remasterTimer);
  player.reset();
  setPlaying(false);
  original = mastered = report = listening = settings = masteredWith = undefined;
  $("traits").dataset.key = "";
  show("empty");
  $("choose").focus();
});
