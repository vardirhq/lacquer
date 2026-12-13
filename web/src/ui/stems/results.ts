/** The stems view: a row per stem with its waveform, solo, mute and download, one transport, and saving them all. */

import type { Stems } from "../../engine/stems";
import { STEMS_RATE } from "../../engine/stems";
import { encodeWav, levels, type Stereo } from "../../lib/audio";
import { $, all } from "../../lib/dom";
import { time } from "../../lib/format";
import { saveBlob } from "../../lib/save";
import { zip } from "../../lib/zip";
import { drawWave, fractionAt, setWaveProgress } from "../wave";
import { StemPlayer } from "./player";

/** Display order and names, by the model's source names. */
const ORDER = ["vocals", "drums", "bass", "other"];
const NAMES: Record<string, string> = { vocals: "Vocals", drums: "Drums", bass: "Bass", other: "Other" };
/** Arrow keys on a waveform move this many seconds. */
const STEP_S = 5;
/** Quiet stems' waveforms are scaled up together, so the loudest fills this much of the height, by at most MAX_GAIN. */
const FILL = 0.9;
const MAX_GAIN = 8;

const player = new StemPlayer();
let shown: { name: string; audio: Stereo }[] = [];
let song = "";
let gain = 1;
let frame = 0;

const label = (source: string) => NAMES[source] ?? source[0].toUpperCase() + source.slice(1);

const rank = (source: string) => (ORDER.includes(source) ? ORDER.indexOf(source) : ORDER.length);

/** The stems in display order, named. */
function ordered(stems: Stems): { name: string; audio: Stereo }[] {
  const list = stems.sources.map((source, i) => ({ source, stem: stems.stems[i] }));
  list.sort((a, b) => rank(a.source) - rank(b.source));
  return list.map(({ source, stem }) => ({
    name: label(source),
    audio: { left: stem[0], right: stem[1], sampleRate: STEMS_RATE },
  }));
}

const fileName = (stem: string) => `${song} - ${stem}.wav`;

/** Every stem as a 24-bit WAV file. */
export function stemFiles(): File[] {
  return shown.map((s) => new File([encodeWav(s.audio, 24)], fileName(s.name), { type: "audio/wav" }));
}

function showPosition(): void {
  const d = player.duration || 1;
  const f = player.position / d;
  for (const wave of all(".stem-wave")) {
    setWaveProgress(wave, f);
    wave.setAttribute("aria-valuenow", String(Math.round(f * 100)));
  }
  $("time-now").textContent = time(player.position);
  $("play").classList.toggle("playing", player.playing);
  $("play").setAttribute("aria-label", player.playing ? "Pause" : "Play");
  if (player.playing) frame = requestAnimationFrame(showPosition);
}

function showToggles(): void {
  all("#stem-rows .stem-row").forEach((row, i) => {
    const solo = row.querySelector<HTMLElement>("[data-stem-action=solo]")!;
    const mute = row.querySelector<HTMLElement>("[data-stem-action=mute]")!;
    solo.setAttribute("aria-pressed", String(player.soloed[i]));
    mute.setAttribute("aria-pressed", String(player.muted[i]));
    row.classList.toggle("silent", !player.audible(i));
  });
}

function stemRow(name: string): HTMLElement {
  const li = ($<HTMLTemplateElement>("stem-row").content.firstElementChild as HTMLElement).cloneNode(
    true,
  ) as HTMLElement;
  li.querySelector(".stem-name")!.textContent = name;
  li.querySelector(".stem-wave")!.setAttribute("aria-label", `${name}: playback position`);
  li.querySelector("[data-stem-action=solo]")!.setAttribute("aria-label", `Solo ${name}`);
  li.querySelector("[data-stem-action=mute]")!.setAttribute("aria-label", `Mute ${name}`);
  li.querySelector("[data-stem-action=save]")!.setAttribute("aria-label", `Download ${name} as WAV`);
  return li;
}

/** Shows `stems` of the song `name` (its file name without the extension). */
export function showStems(stems: Stems, name: string): void {
  song = name;
  const named = ordered(stems);
  // Keep the player's copies only: four stereo stems of a long song are hundreds of MB.
  const views = player.load(named.map((s) => s.audio));
  shown = named.map((s, i) => ({ name: s.name, audio: views[i] }));
  stems.stems = [];
  $("stem-rows").replaceChildren(...shown.map((s) => stemRow(s.name)));
  const loudest = Math.max(...shown.map((s) => Math.max(...levels(s.audio, 200))));
  gain = Math.max(1, Math.min(MAX_GAIN, FILL / Math.max(loudest, 1e-6)));
  all(".stem-wave").forEach((wave, i) => drawWave(wave, shown[i].audio, gain));
  $("time-total").textContent = time(player.duration);
  $("stems-note").textContent =
    `Solo or mute a stem while it plays. Each downloads as a 24-bit WAV at ${STEMS_RATE / 1000} kHz, ` +
    `the rate the model works at, lined up from the song's first sample.`;
  showToggles();
  showPosition();
}

/** Stops playback, as when leaving the view. */
export function stopStemsPlayback(): void {
  player.pause();
  cancelAnimationFrame(frame);
  showPosition();
}

function onRowClick(e: MouseEvent): void {
  const target = e.target as HTMLElement;
  const li = target.closest<HTMLElement>(".stem-row");
  if (!li) return;
  const i = [...li.parentElement!.children].indexOf(li);
  const wave = target.closest<HTMLElement>(".stem-wave");
  if (wave) return (player.seek(fractionAt(wave, e.clientX) * player.duration), showPosition());
  const action = target.closest<HTMLElement>("[data-stem-action]")?.dataset.stemAction;
  if (action === "solo") player.toggleSolo(i);
  if (action === "mute") player.toggleMute(i);
  if (action === "save")
    saveBlob(new Blob([encodeWav(shown[i].audio, 24)], { type: "audio/wav" }), fileName(shown[i].name));
  showToggles();
}

function onWaveKey(e: KeyboardEvent): void {
  if (!(e.target as HTMLElement).classList.contains("stem-wave")) return;
  const step = { ArrowLeft: -STEP_S, ArrowRight: STEP_S, Home: -Infinity, End: Infinity }[e.key];
  if (step === undefined) return;
  e.preventDefault();
  player.seek(Math.max(0, player.position + step));
  showPosition();
}

async function downloadAll(button: HTMLButtonElement): Promise<void> {
  button.disabled = true;
  const text = button.textContent;
  button.textContent = "Zipping…";
  try {
    const files = stemFiles();
    saveBlob(await zip(files.map((f) => ({ name: f.name, blob: f }))), `${song} - stems.zip`);
  } finally {
    button.disabled = false;
    button.textContent = text;
  }
}

export function initResults(): void {
  player.onEnded = showPosition;
  $("play").addEventListener("click", () => {
    if (player.playing) player.pause();
    else player.play();
    showPosition();
  });
  $("stem-rows").addEventListener("click", onRowClick);
  $("stem-rows").addEventListener("keydown", onWaveKey);
  $<HTMLButtonElement>("download-all").addEventListener(
    "click",
    (e) => void downloadAll(e.currentTarget as HTMLButtonElement),
  );
  window.addEventListener("resize", () =>
    all(".stem-wave").forEach((wave, i) => shown[i] && drawWave(wave, shown[i].audio, gain)),
  );
}
