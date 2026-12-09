import init, { master, type MasterResult } from "./wasm/engine.js";
import { decode, encodeWav, Player, type Stereo, type Version } from "./audio";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const drop = $<HTMLLabelElement>("drop");
const fileInput = $<HTMLInputElement>("file");
const dropText = $("drop-text");
const settings = $("settings");
const statusEl = $("status");
const results = $("results");
const report = $("report");
const masterBtn = $<HTMLButtonElement>("master");
const playBtn = $<HTMLButtonElement>("play");
const abOriginal = $<HTMLButtonElement>("ab-original");
const abMaster = $<HTMLButtonElement>("ab-master");
const match = $<HTMLInputElement>("match");
const downloadBtn = $<HTMLButtonElement>("download");

const player = new Player();
player.onEnded = () => (playBtn.textContent = "Play");

let fileName = "";
let original: Stereo | undefined;
let mastered: Stereo | undefined;
let loudnessDiffDb = 0;

const ready = init();

function setStatus(text: string, error = false): void {
  statusEl.textContent = text;
  statusEl.classList.toggle("error", error);
}

async function loadFile(file: File): Promise<void> {
  player.reset();
  results.hidden = true;
  mastered = undefined;
  fileName = file.name.replace(/\.[^.]+$/, "");
  dropText.textContent = file.name;
  settings.hidden = false;
  setStatus("Decoding…");
  try {
    original = await decode(file);
    player.load("original", original);
    const seconds = original.left.length / original.sampleRate;
    setStatus(`${formatTime(seconds)} · ${original.sampleRate} Hz. Ready to master.`);
  } catch (e) {
    original = undefined;
    setStatus(`Could not decode this file: ${(e as Error).message}`, true);
  }
}

async function runMaster(): Promise<void> {
  if (!original) return;
  masterBtn.disabled = true;
  setStatus("Mastering…");
  // Let the status paint before the (synchronous) engine call.
  await new Promise((r) => setTimeout(r, 20));
  try {
    await ready;
    const started = performance.now();
    const r = master(
      original.left,
      original.right,
      original.sampleRate,
      Number($<HTMLSelectElement>("target").value),
      Number($<HTMLSelectElement>("ceiling").value),
    );
    mastered = { left: r.left(), right: r.right(), sampleRate: original.sampleRate };
    loudnessDiffDb = r.output.integrated_lufs - r.input.integrated_lufs;
    showReport(r);
    r.free();
    player.reset();
    player.load("master", mastered);
    applyMatch();
    playBtn.textContent = "Play";
    results.hidden = false;
    setStatus(`Done in ${((performance.now() - started) / 1000).toFixed(1)} s.`);
  } catch (e) {
    setStatus(`Mastering failed: ${(e as Error).message}`, true);
  } finally {
    masterBtn.disabled = false;
  }
}

function showReport(r: MasterResult): void {
  const f = (x: number, unit: string) => (Number.isFinite(x) ? `${x.toFixed(1)} ${unit}` : "–");
  const rows: [string, string, string][] = [
    ["Integrated loudness", f(r.input.integrated_lufs, "LUFS"), f(r.output.integrated_lufs, "LUFS")],
    ["True peak", f(r.input.true_peak_dbtp, "dBTP"), f(r.output.true_peak_dbtp, "dBTP")],
    ["Loudness range", f(r.input.loudness_range_lu, "LU"), f(r.output.loudness_range_lu, "LU")],
    ["Gain applied", "", f(r.gain_db, "dB")],
    ["Peak limiting", "", f(-r.max_gain_reduction_db, "dB")],
  ];
  report.replaceChildren(
    ...rows.map((cells) => {
      const tr = document.createElement("tr");
      for (const c of cells) {
        const td = document.createElement("td");
        td.textContent = c;
        tr.append(td);
      }
      return tr;
    }),
  );
}

/** Louder always sounds better, so compare at equal loudness by default. */
function applyMatch(): void {
  player.setGainDb("master", match.checked ? -loudnessDiffDb : 0);
}

function select(version: Version): void {
  player.switchTo(version);
  abOriginal.setAttribute("aria-pressed", String(version === "original"));
  abMaster.setAttribute("aria-pressed", String(version === "master"));
}

function formatTime(s: number): string {
  return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
}

fileInput.addEventListener("change", () => fileInput.files?.[0] && loadFile(fileInput.files[0]));
drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
drop.addEventListener("dragleave", () => drop.classList.remove("over"));
drop.addEventListener("drop", (e) => {
  e.preventDefault();
  drop.classList.remove("over");
  const file = e.dataTransfer?.files[0];
  if (file) void loadFile(file);
});
masterBtn.addEventListener("click", () => void runMaster());
playBtn.addEventListener("click", () => {
  if (player.playing) { player.pause(); playBtn.textContent = "Play"; }
  else { player.play(); playBtn.textContent = "Pause"; }
});
abOriginal.addEventListener("click", () => select("original"));
abMaster.addEventListener("click", () => select("master"));
match.addEventListener("change", applyMatch);
downloadBtn.addEventListener("click", () => {
  if (!mastered) return;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(encodeWav(mastered));
  a.download = `${fileName} (Lacquer master).wav`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
});
