/**
 * Mastering in Studio: masters the rendered mix with the same engine as the
 * Master page, then says what it did, plays the mix and the master to compare
 * (at the same loudness unless that's turned off), offers the other styles,
 * and downloads the master. "More settings" opens the mix in Master.
 */

import { autoSettings, STYLE_NAMES, type Listening, type Settings, type StyleIndex } from "../../engine/protocol";
import { encodeWav, Player, type BitDepth, type Stereo, type Version } from "../../lib/audio";
import { $ } from "../../lib/dom";
import { num } from "../../lib/format";
import { HANDOFF_PARAM, handOff } from "../../lib/handoff";
import { saveBlob } from "../../lib/save";
import { masterMix, stopMastering, type Mastered } from "../../studio/mastering";
import { saveNow, studio } from "../../studio/state";
import { summaryLines } from "../summary";
import { status } from "./status";
import { setPlayingUi } from "./transport";

/** What a mix handed to Master peaks at, at most, in dBFS: mastering sets the level anyway. */
const HANDOFF_PEAK_DB = -1;

const now: { mix?: Stereo; listening?: Listening; mastered?: Mastered } = {};
const player = new Player();
const dialog = () => $<HTMLDialogElement>("master-dialog");

function setBusy(text: string): void {
  $("master-progress").textContent = text;
  $("master-result").classList.toggle("busy", text !== "");
  for (const b of document.querySelectorAll<HTMLButtonElement>("#master-dialog [data-needs-master]"))
    b.disabled = text !== "" || !now.mastered;
}

function showPlaying(): void {
  $("master-play").classList.toggle("playing", player.playing);
  $("master-play").setAttribute("aria-label", player.playing ? "Stop" : "Play");
}

function select(version: Version): void {
  player.switchTo(version);
  $("master-ab-mix").setAttribute("aria-pressed", String(version === "original"));
  $("master-ab-master").setAttribute("aria-pressed", String(version === "master"));
  applyMatch();
}

/** Plays the master at the mix's loudness, if matching is on, so the change is heard rather than the level. */
function applyMatch(): void {
  const r = now.mastered?.report;
  if (!r) return;
  const match = $<HTMLInputElement>("master-match").checked;
  const diff = r.output.integratedLufs - r.input.integratedLufs;
  player.setGainDb("master", match ? -diff : 0);
  $("master-match-note").textContent = match
    ? `The master plays ${num(Math.abs(diff))} dB ${diff >= 0 ? "quieter" : "louder"} than it is, at the mix's loudness.`
    : "Not matched: the louder version will tend to sound better.";
}

function showResult(): void {
  const { report: r, settings: s } = now.mastered!;
  const genre =
    now.listening?.genre && s.style === now.listening.style ? ` (it sounds like ${now.listening.genre})` : "";
  $("master-heard").textContent = `Mastered as ${STYLE_NAMES[s.style]}${genre}.`;
  $("master-numbers").textContent =
    `${num(r.input.integratedLufs)} → ${num(r.output.integratedLufs)} LUFS · true peak ${num(r.output.truePeakDbtp)} dBTP`;
  for (const chip of document.querySelectorAll<HTMLElement>("#master-styles [data-style]"))
    chip.setAttribute("aria-pressed", String(Number(chip.dataset.style) === s.style));
  for (const chip of document.querySelectorAll<HTMLElement>("#master-character [data-character]"))
    chip.setAttribute("aria-pressed", String(Number(chip.dataset.character) === s.character));
  $("master-summary").replaceChildren(
    ...summaryLines(r, s).map((t) => Object.assign(document.createElement("li"), { textContent: t })),
  );
  $("master-result").hidden = false;
  applyMatch();
}

/** Masters the mix: with auto mode's choice, or with `settings` (another style). */
async function run(settings?: Settings): Promise<void> {
  setBusy(settings ? `Mastering as ${STYLE_NAMES[settings.style]}…` : "Starting the engine…");
  try {
    const m = await masterMix(now.mix!, settings, setBusy, (l) => (now.listening = l));
    now.mastered = m;
    player.replace("master", { left: m.left, right: m.right, sampleRate: now.mix!.sampleRate });
    setBusy("");
    showResult();
  } catch (err) {
    if (!dialog().open) return;
    setBusy("");
    $("master-progress").textContent = `Couldn't master the mix: ${err instanceof Error ? err.message : err}.`;
  }
}

/** Opens the panel and masters `mix`, the rendered song. */
export function openMastering(mix: Stereo): void {
  if (studio.player.playing) {
    studio.player.pause();
    setPlayingUi(false);
  }
  now.mix = mix;
  now.mastered = undefined;
  player.reset();
  player.load("original", mix);
  $("master-result").hidden = true;
  select("master");
  showPlaying();
  dialog().showModal();
  void run();
}

function download(): void {
  const m = now.mastered!;
  const bits = Number($<HTMLSelectElement>("master-bits").value) as BitDepth;
  const name = `${studio.project.name} (Lacquer master${bits === 16 ? ", 16-bit" : ""}).wav`;
  saveBlob(encodeWav({ left: m.left, right: m.right, sampleRate: now.mix!.sampleRate }, bits), name);
  const out = m.report.output;
  status(`Saved “${name}”: ${num(out.integratedLufs)} LUFS, true peak ${num(out.truePeakDbtp)} dBTP.`);
}

/** Opens the mix in Master, for every setting. Turned down first if it peaks above −1 dBFS. */
async function openInMaster(): Promise<void> {
  const { left, right, sampleRate } = now.mix!;
  let peak = 0;
  for (const ch of [left, right]) for (const x of ch) peak = Math.max(peak, Math.abs(x));
  const g = Math.min(1, 10 ** (HANDOFF_PEAK_DB / 20) / Math.max(peak, 1e-9));
  const scaled = { left: left.map((x) => x * g), right: right.map((x) => x * g), sampleRate };
  await saveNow().catch(() => undefined);
  await handOff(new File([encodeWav(scaled, 24)], `${studio.project.name}.wav`, { type: "audio/wav" }));
  location.href = `./master.html?${HANDOFF_PARAM}=studio`;
}

export function initMasterPanel(): void {
  player.onEnded = showPlaying;
  $("master-play").addEventListener("click", () => {
    if (player.playing) player.pause();
    else player.play();
    showPlaying();
  });
  $("master-ab-mix").addEventListener("click", () => select("original"));
  $("master-ab-master").addEventListener("click", () => select("master"));
  $("master-match").addEventListener("change", applyMatch);
  $("master-styles").addEventListener("click", (e) => {
    const style = (e.target as HTMLElement).closest<HTMLElement>("[data-style]")?.dataset.style;
    if (style !== undefined && now.listening)
      void run({
        ...autoSettings(now.listening, Number(style) as StyleIndex, false),
        character: now.mastered?.settings.character ?? 1,
      });
  });
  $("master-character").addEventListener("click", (e) => {
    const value = (e.target as HTMLElement).closest<HTMLElement>("[data-character]")?.dataset.character;
    if (value !== undefined && now.mastered) void run({ ...now.mastered.settings, character: Number(value) });
  });
  $("master-download").addEventListener("click", download);
  $("master-more").addEventListener("click", () => void openInMaster());
  $("master-close").addEventListener("click", () => dialog().close());
  dialog().addEventListener("close", () => {
    stopMastering();
    player.reset();
    showPlaying();
  });
}
