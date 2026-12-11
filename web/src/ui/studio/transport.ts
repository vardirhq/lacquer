/** The transport: play and pause, back to the start, the time, zoom, and seeking on the ruler. */

import { $ } from "../../lib/dom";
import { projectEnd } from "../../studio/model";
import { studio } from "../../studio/state";
import { headerPx, secondsAt, showPlayhead, showTimeline } from "./timeline";

/** Zoom limits and step, in px per second. */
const MIN_PPS = 5;
const MAX_PPS = 400;
const ZOOM_STEP = 1.5;

let frame = 0;

const clock = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;

function showTime(): void {
  $("time").textContent = clock(studio.player.position());
}

/** Keeps the playhead in view while playing, a page at a time. */
function follow(): void {
  const arrange = $("arrange");
  const x = studio.player.position() * studio.pxPerSecond;
  if (x > arrange.scrollLeft + arrange.clientWidth - headerPx() - 40) arrange.scrollLeft = x - 40;
}

function tick(): void {
  showPlayhead();
  showTime();
  follow();
  frame = studio.player.playing ? requestAnimationFrame(tick) : 0;
}

function setPlayingUi(on: boolean): void {
  const play = $("play");
  play.classList.toggle("playing", on);
  play.setAttribute("aria-label", on ? "Pause" : "Play");
  cancelAnimationFrame(frame);
  frame = on ? requestAnimationFrame(tick) : 0;
  if (!on) {
    showPlayhead();
    showTime();
  }
}

export async function togglePlay(): Promise<void> {
  const { player, project } = studio;
  if (player.playing) {
    player.pause();
    return setPlayingUi(false);
  }
  const end = projectEnd(project);
  if (end === 0) return;
  if (player.position() >= end) player.setPosition(0);
  await player.play(project, player.position(), end);
  setPlayingUi(true);
}

export function seek(seconds: number): void {
  const { player, project } = studio;
  if (player.playing) void player.play(project, seconds, projectEnd(project));
  else player.setPosition(seconds);
  showPlayhead();
  showTime();
}

function zoom(factor: number): void {
  const arrange = $("arrange");
  // Zoom around the middle of the view, or keep the start in view if it is showing.
  const half = (arrange.clientWidth - headerPx()) / 2;
  const centre = (arrange.scrollLeft + half) / studio.pxPerSecond;
  const atStart = arrange.scrollLeft === 0;
  studio.pxPerSecond = Math.min(MAX_PPS, Math.max(MIN_PPS, studio.pxPerSecond * factor));
  showTimeline();
  arrange.scrollLeft = atStart ? 0 : centre * studio.pxPerSecond - half;
}

const typing = (el: EventTarget | null) => el instanceof HTMLElement && el.matches("input, textarea, select, button");

export function initTransport(): void {
  studio.player.onEnded = () => setPlayingUi(false);
  $("play").addEventListener("click", () => void togglePlay());
  $("to-start").addEventListener("click", () => {
    seek(0);
    $("arrange").scrollLeft = 0;
  });
  $("zoom-in").addEventListener("click", () => zoom(ZOOM_STEP));
  $("zoom-out").addEventListener("click", () => zoom(1 / ZOOM_STEP));
  $("ruler").addEventListener("pointerdown", (e) => seek(secondsAt(e.clientX)));
  document.addEventListener("keydown", (e) => {
    if (e.key === " " && !typing(e.target)) {
      e.preventDefault();
      void togglePlay();
    }
    if (e.key === "Home" && !typing(e.target)) seek(0);
  });
  showTime();
}
