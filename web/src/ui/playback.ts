/** The results player: A/B switch, loudness matching, transport and seeking. */

import type { Version } from "../lib/audio";
import { $ } from "../lib/dom";
import { num, time } from "../lib/format";
import { app, player } from "../state";
import { drawWave, fractionAt, setWaveProgress } from "./wave";

const SEEK_STEP_S = 5;

export function select(version: Version): void {
  player.switchTo(version);
  $("ab-original").setAttribute("aria-pressed", String(version === "original"));
  $("ab-master").setAttribute("aria-pressed", String(version === "master"));
  $("wave").classList.toggle("is-original", version === "original");
  document.querySelector(".segmented")!.classList.toggle("is-original", version === "original");
  $("wave-label").textContent = $("ab-" + version).textContent;
  const data = version === "master" ? app.mastered : (app.comparison?.audio ?? app.original);
  if (data) drawWave($("wave"), data);
  applyMatch();
}

/** Plays the master at the original's loudness, if matching is on. */
export function applyMatch(): void {
  if (!app.report) return;
  const match = $("match").getAttribute("aria-pressed") === "true";
  const original = app.originalLevels ?? app.report.input;
  const diff = app.report.output.integratedLufs - original.integratedLufs;
  player.setGainDb("master", match ? -diff : 0);
  if (app.comparison) {
    const gain = original.integratedLufs - app.comparison.levels.integratedLufs;
    player.setGainDb("original", match ? gain : 0);
    $("match-note").textContent = match
      ? "Both masters play at the original loudness. Downloads use B at full level."
      : "Playing each master at its own loudness. Downloads use B.";
    return;
  }
  player.setGainDb("original", 0);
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

export function setPlaying(on: boolean): void {
  $("play").classList.toggle("playing", on);
  $("play").setAttribute("aria-label", on ? "Pause" : "Play");
  $("wave").classList.toggle("playing", on);
}

let ticking = false;
/** Follows playback on the waveform and clock while the results show. */
export function startTicker(): void {
  if (ticking) return;
  ticking = true;
  const wave = $("wave");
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

export function initPlayback(): void {
  $("ab-original").addEventListener("click", () => select("original"));
  $("ab-master").addEventListener("click", () => select("master"));
  $("match").addEventListener("click", () => {
    const match = $("match");
    match.setAttribute("aria-pressed", String(match.getAttribute("aria-pressed") !== "true"));
    applyMatch();
  });
  player.onEnded = () => setPlaying(false);
  $("play").addEventListener("click", () => {
    if (player.playing) player.pause();
    else player.play();
    setPlaying(player.playing);
  });
  const wave = $("wave");
  wave.addEventListener("pointerdown", (e) => player.seek(fractionAt(wave, e.clientX) * player.duration));
  wave.addEventListener("keydown", (e) => {
    const moves: Record<string, number> = {
      ArrowLeft: player.position - SEEK_STEP_S,
      ArrowRight: player.position + SEEK_STEP_S,
      Home: 0,
      End: player.duration,
    };
    if (!(e.key in moves)) return;
    e.preventDefault();
    player.seek(moves[e.key]);
  });
}
