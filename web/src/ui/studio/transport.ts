/** The transport: play and stop, back to the start, the display (position, tempo, time signature), zoom and seeking. */

import { $ } from "../../lib/dom";
import { barsBeats, projectEnd } from "../../studio/model";
import { checkpoint } from "../../studio/history";
import { loadInstruments, missingInstruments } from "../../studio/instruments";
import { changed, studio } from "../../studio/state";
import { setTempo } from "../../studio/tempo";
import { showReduction } from "./fx-window";
import { resetMeters, showMeters } from "./mixer";
import { status } from "./status";
import { headerPx, secondsAt, showPlayhead, showTimeline } from "./timeline";

/** Zoom limits and step, in px per second. */
const MIN_PPS = 5;
const MAX_PPS = 400;
export const ZOOM_STEP = 1.5;
/** Tempo limits, in beats per minute. */
const MIN_BPM = 40;
const MAX_BPM = 300;

let frame = 0;
const tickers: (() => void)[] = [];

/** Calls `fn` on every frame while playing, after the playhead moves, and whenever it is moved by hand. */
export function onTick(fn: () => void): void {
  tickers.push(fn);
}

const clock = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;

export function showTime(): void {
  // During a count-in the playhead is before the start; show the start.
  const pos = Math.max(0, studio.player.position());
  $("time").textContent = clock(pos);
  $("bars").textContent = barsBeats(studio.project, pos);
  $<HTMLInputElement>("tempo").value = String(studio.project.tempo);
  $<HTMLSelectElement>("signature").value = String(studio.project.beatsPerBar);
}

/** Keeps the playhead in view while playing, a page at a time, and follows it back when cycle jumps. */
function follow(): void {
  const arrange = $("arrange");
  const x = studio.player.position() * studio.pxPerSecond;
  const width = arrange.clientWidth - headerPx();
  if (x > arrange.scrollLeft + width - 40 || x < arrange.scrollLeft) arrange.scrollLeft = Math.max(0, x - 40);
}

function tick(): void {
  showPlayhead();
  showTime();
  showMeters();
  showReduction();
  for (const fn of tickers) fn();
  follow();
  frame = studio.player.playing ? requestAnimationFrame(tick) : 0;
}

export function setPlayingUi(on: boolean): void {
  const play = $("play");
  play.classList.toggle("playing", on);
  play.setAttribute("aria-label", on ? "Stop" : "Play");
  cancelAnimationFrame(frame);
  frame = on ? requestAnimationFrame(tick) : 0;
  if (!on) {
    resetMeters();
    showPlayhead();
    showTime();
    for (const fn of tickers) fn();
  }
}

/** Waits for the samples of the instruments the project uses, saying so. False if they can't be loaded. */
export async function instrumentsReady(): Promise<boolean> {
  const missing = missingInstruments(studio.project);
  if (missing.length === 0) return true;
  status(`Loading the ${missing.map((i) => i.name.toLowerCase()).join(" and ")}…`);
  try {
    await loadInstruments(studio.project);
    status("");
    return true;
  } catch {
    status("Couldn't load the instrument's sounds. Check your connection, then press Play again.");
    return false;
  }
}

export async function togglePlay(): Promise<void> {
  const { player, project } = studio;
  if (studio.stopRecording) return studio.stopRecording();
  if (player.playing) {
    player.pause();
    return setPlayingUi(false);
  }
  const end = projectEnd(project);
  if (end === 0) return;
  if (player.position() >= end && !project.cycle.on) player.setPosition(0);
  if (!(await instrumentsReady())) return;
  await player.play(project, player.position(), end);
  setPlayingUi(true);
}

export function seek(seconds: number): void {
  const { player, project } = studio;
  if (player.playing) void player.play(project, seconds, projectEnd(project));
  else player.setPosition(seconds);
  showPlayhead();
  showTime();
  for (const fn of tickers) fn();
}

/** Picks up a change to the cycle while playing, from where the playhead is. */
export function restart(): void {
  if (studio.player.playing) seek(studio.player.position());
}

export function toStart(): void {
  seek(0);
  $("arrange").scrollLeft = 0;
}

/**
 * Zooms around a point on the screen (a pinch's centre), or around the
 * middle of the view, keeping the start in view if it is showing.
 */
export function zoom(factor: number, clientX?: number): void {
  const arrange = $("arrange");
  const anchor =
    clientX === undefined
      ? (arrange.clientWidth - headerPx()) / 2
      : clientX - arrange.getBoundingClientRect().left - headerPx();
  const centre = (arrange.scrollLeft + anchor) / studio.pxPerSecond;
  const atStart = clientX === undefined && arrange.scrollLeft === 0;
  studio.pxPerSecond = Math.min(MAX_PPS, Math.max(MIN_PPS, studio.pxPerSecond * factor));
  showTimeline();
  arrange.scrollLeft = atStart ? 0 : centre * studio.pxPerSecond - anchor;
}

function initDisplay(): void {
  $("tempo").addEventListener("change", (e) => {
    const bpm = Math.round(Number((e.target as HTMLInputElement).value) * 100) / 100;
    checkpoint();
    if (Number.isFinite(bpm)) {
      const to = Math.min(MAX_BPM, Math.max(MIN_BPM, bpm));
      // The playhead keeps its place in the bars too.
      const at = studio.player.position() * (studio.project.tempo / to);
      setTempo(studio.project, to);
      seek(at);
    }
    changed();
    showTime();
  });
  $("signature").addEventListener("change", (e) => {
    checkpoint();
    studio.project.beatsPerBar = Number((e.target as HTMLSelectElement).value);
    changed();
    showTime();
  });
}

export function initTransport(): void {
  studio.player.onEnded = () => setPlayingUi(false);
  $("play").addEventListener("click", () => void togglePlay());
  $("to-start").addEventListener("click", toStart);
  $("zoom-in").addEventListener("click", () => zoom(ZOOM_STEP));
  $("zoom-out").addEventListener("click", () => zoom(1 / ZOOM_STEP));
  $("ticks").addEventListener("pointerdown", (e) => seek(secondsAt(e.clientX)));
  initDisplay();
  showTime();
}
