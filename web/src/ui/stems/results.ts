/**
 * The stems view: a row per stem with its waveform, solo, mute and download,
 * one transport, whether "other" makes the stems add up to the song, and
 * saving them all.
 */

import type { Stems } from "../../engine/stems";
import { encodeWav, levels, type Stereo } from "../../lib/audio";
import { $, all } from "../../lib/dom";
import { khz, num, time } from "../../lib/format";
import { saveBlob } from "../../lib/save";
import { zip } from "../../lib/zip";
import { rest, shortfallDb } from "../../stems/sum";
import { drawWave, fractionAt, setWaveProgress } from "../wave";
import { StemPlayer } from "./player";

/** Display order and names, by the model's source names. */
const ORDER = ["vocals", "drums", "bass", "guitar", "piano", "other"];
const NAMES: Record<string, string> = {
  vocals: "Vocals",
  drums: "Drums",
  bass: "Bass",
  guitar: "Guitar",
  piano: "Piano",
  other: "Other",
};
/** Arrow keys on a waveform move this many seconds. */
const STEP_S = 5;
/** Quiet stems' waveforms are scaled up together, so the loudest fills this much of the height, by at most MAX_GAIN. */
const FILL = 0.9;
const MAX_GAIN = 8;

/** Where the choice of "other" is kept between visits. */
const EXACT_KEY = "lacquer.stems.exact";

interface Shown {
  source: string;
  name: string;
  audio: Stereo;
}

const player = new StemPlayer();
let shown: Shown[] = [];
let song = "";
let gain = 1;
let frame = 0;
/** The song itself, and the model's own "other", to switch between it and the song less the rest. */
let mix: Stereo | undefined;
let modelOther: Stereo | undefined;
/** How closely the model's stems add up to the song, in dB. */
let gapDb = 0;
let exact = localStorage.getItem(EXACT_KEY) !== "0";

const label = (source: string) => NAMES[source] ?? source[0].toUpperCase() + source.slice(1);

const rank = (source: string) => (ORDER.includes(source) ? ORDER.indexOf(source) : ORDER.length);

/** The stems in display order, named. */
function ordered(stems: Separated): Shown[] {
  const list = stems.sources.map((source, i) => ({ source, stem: stems.stems[i] }));
  list.sort((a, b) => rank(a.source) - rank(b.source));
  return list.map(({ source, stem }) => ({
    source,
    name: label(source),
    audio: { left: stem[0], right: stem[1], sampleRate: stems.sampleRate },
  }));
}

const fileName = (stem: string) => `${song} - ${stem}.wav`;

/** Every stem as a 24-bit WAV file, with its name. */
export function stemTracks(): { name: string; file: File }[] {
  return shown.map((s) => ({
    name: s.name,
    file: new File([encodeWav(s.audio, 24)], fileName(s.name), { type: "audio/wav" }),
  }));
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

const otherIndex = () => shown.findIndex((s) => s.source === "other");

/** "Other" as the song less the rest, or the model's own. */
function otherAudio(): Stereo | undefined {
  const i = otherIndex();
  if (i < 0 || !mix || !modelOther) return undefined;
  return exact
    ? rest(
        mix,
        shown.filter((_, j) => j !== i).map((s) => s.audio),
      )
    : modelOther;
}

function showNote(): void {
  const sum =
    otherIndex() < 0
      ? ""
      : exact
        ? "Other holds everything the other stems don't, so together they are the song, sample for sample. "
        : "Other is the model's own estimate: sometimes cleaner, but then the stems miss the song by a residue " +
          `at ${num(gapDb, 0)} dB. `;
  $("stems-note").textContent =
    `Solo or mute a stem while it plays. ${sum}Each downloads as a 24-bit WAV at ${khz(player.sampleRate)}, ` +
    "the song's own rate, lined up from its first sample.";
  for (const chip of all("#other-mode .chip"))
    chip.setAttribute("aria-pressed", String((chip.dataset.value === "exact") === exact));
}

function setExact(on: boolean): void {
  exact = on;
  try {
    localStorage.setItem(EXACT_KEY, on ? "1" : "0");
  } catch {
    // Not kept for next time; this visit still switches.
  }
  const i = otherIndex();
  const audio = otherAudio();
  if (i >= 0 && audio) {
    shown[i].audio = player.replace(i, audio);
    drawWave(all(".stem-wave")[i], shown[i].audio, gain);
  }
  showNote();
}

/** Stems to show: a split just made, or one kept in this browser. */
export type Separated = Pick<Stems, "sources" | "stems" | "sampleRate" | "grid">;

/** Shows `stems` of the song `name` (its file name without the extension), split from `original`. */
export function showStems(stems: Separated, name: string, original: Stereo): void {
  song = name;
  mix = original;
  const named = ordered(stems);
  gapDb = shortfallDb(
    original,
    named.map((s) => s.audio),
  );
  // Keep the player's copies only: four stereo stems of a long song are hundreds of MB.
  const views = player.load(named.map((s) => s.audio));
  shown = named.map((s, i) => ({ ...s, audio: views[i] }));
  stems.stems = [];
  const i = otherIndex();
  modelOther = i >= 0 ? shown[i].audio : undefined;
  if (exact && i >= 0) shown[i].audio = player.replace(i, otherAudio()!);
  $("other-options").hidden = i < 0;
  $("stem-rows").replaceChildren(...shown.map((s) => stemRow(s.name)));
  const loudest = Math.max(...shown.map((s) => Math.max(...levels(s.audio, 200))));
  gain = Math.max(1, Math.min(MAX_GAIN, FILL / Math.max(loudest, 1e-6)));
  all(".stem-wave").forEach((wave, j) => drawWave(wave, shown[j].audio, gain));
  $("time-total").textContent = time(player.duration);
  showNote();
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

/** The stems `keep` picks, mixed: everything but the vocals for an instrumental, or the vocals alone. */
function mixOf(keep: (source: string) => boolean): Stereo {
  const length = shown[0]?.audio.left.length ?? 0;
  const out = { left: new Float32Array(length), right: new Float32Array(length), sampleRate: player.sampleRate };
  for (const { source, audio } of shown) {
    if (!keep(source)) continue;
    for (let i = 0; i < length; i++) {
      out.left[i] += audio.left[i];
      out.right[i] += audio.right[i];
    }
  }
  return out;
}

function saveMix(vocals: boolean): void {
  const audio = mixOf((source) => (source === "vocals") === vocals);
  saveBlob(new Blob([encodeWav(audio, 24)], { type: "audio/wav" }), fileName(vocals ? "A cappella" : "Instrumental"));
}

async function downloadAll(button: HTMLButtonElement): Promise<void> {
  button.disabled = true;
  const text = button.textContent;
  button.textContent = "Zipping…";
  try {
    const files = stemTracks().map((t) => t.file);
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
  $("save-instrumental").addEventListener("click", () => saveMix(false));
  $("save-acappella").addEventListener("click", () => saveMix(true));
  $("other-mode").addEventListener("click", (e) => {
    const value = (e.target as HTMLElement).closest<HTMLElement>(".chip")?.dataset.value;
    if (value) setExact(value === "exact");
  });
  $("stem-rows").addEventListener("keydown", onWaveKey);
  $<HTMLButtonElement>("download-all").addEventListener(
    "click",
    (e) => void downloadAll(e.currentTarget as HTMLButtonElement),
  );
  window.addEventListener("resize", () =>
    all(".stem-wave").forEach((wave, i) => shown[i] && drawWave(wave, shown[i].audio, gain)),
  );
}
