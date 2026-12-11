/** The arrangement: the ruler, one lane per track with its clips, and the playhead. */

import { $ } from "../../lib/dom";
import { audible, projectEnd, type Clip, type Track } from "../../studio/model";
import { PEAKS_PER_SECOND, sourceAudio } from "../../studio/sources";
import { selectedTrack, studio } from "../../studio/state";
import { drawRuler } from "./ruler";
import { trackHeader } from "./tracks";

/** Width of the track headers in px, as studio.css sets it for this screen. */
export const headerPx = () => $("ruler").offsetLeft;
/** Empty time shown after the last clip, in seconds. */
const TAIL_SECONDS = 30;
/** Most canvas pixels drawn per clip; wider clips are stretched. */
const MAX_CANVAS_PX = 4096;
const WAVE_COLOR = "#f2b544";

/** The timeline's length in seconds: the project plus a tail, and at least the visible width. */
export function timelineSeconds(): number {
  const visible = ($("arrange").clientWidth - headerPx()) / studio.pxPerSecond;
  return Math.max(projectEnd(studio.project) + TAIL_SECONDS, visible);
}

function drawWave(canvas: HTMLCanvasElement, clip: Clip, widthPx: number): void {
  const audio = sourceAudio(clip.sourceId);
  if (!audio) return;
  const scale = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.max(1, Math.min(MAX_CANVAS_PX, Math.round(widthPx * scale)));
  const h = Math.round(canvas.clientHeight * scale) || 64;
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext("2d")!;
  g.fillStyle = WAVE_COLOR;
  const first = clip.offset * PEAKS_PER_SECOND;
  const perPx = (clip.duration * PEAKS_PER_SECOND) / w;
  for (let x = 0; x < w; x++) {
    let peak = 0;
    const end = Math.min(audio.peaks.length, Math.ceil(first + (x + 1) * perPx));
    for (let i = Math.floor(first + x * perPx); i < end; i++) peak = Math.max(peak, audio.peaks[i]);
    const bar = Math.max(1, peak * clip.gain * h * 0.9);
    g.fillRect(x, (h - bar) / 2, 1, bar);
  }
}

function clipElement(clip: Clip, name: string): HTMLElement {
  const pps = studio.pxPerSecond;
  const el = document.createElement("div");
  el.className = "clip";
  el.dataset.clip = clip.id;
  el.style.left = `${clip.start * pps}px`;
  el.style.width = `${clip.duration * pps}px`;
  const label = document.createElement("span");
  label.className = "clip-name";
  label.textContent = name;
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  el.append(label, canvas);
  requestAnimationFrame(() => drawWave(canvas, clip, clip.duration * pps));
  return el;
}

function lane(track: Track, seconds: number): HTMLElement {
  const el = document.createElement("div");
  el.className = "lane";
  el.style.width = `${seconds * studio.pxPerSecond}px`;
  const names = new Map(studio.project.sources.map((s) => [s.id, s.name]));
  el.append(...track.clips.map((c) => clipElement(c, names.get(c.sourceId) ?? "")));
  return el;
}

/** Redraws the ruler and every track. */
export function showTimeline(): void {
  const seconds = timelineSeconds();
  drawRuler(seconds);
  const rows = studio.project.tracks.map((t, i) => {
    const row = document.createElement("div");
    row.className = "track-row";
    row.classList.toggle("selected", t.id === selectedTrack()?.id);
    row.classList.toggle("silent", !audible(studio.project, t));
    row.dataset.track = t.id;
    row.append(trackHeader(t, i), lane(t, seconds));
    return row;
  });
  $("lanes").replaceChildren(...rows);
  showPlayhead();
}

/** Moves the playhead line to the player's position. */
export function showPlayhead(): void {
  $("playhead").style.transform = `translateX(${headerPx() + studio.player.position() * studio.pxPerSecond}px)`;
}

/** Seconds on the timeline under a pointer's x position. */
export function secondsAt(clientX: number): number {
  const rect = $("ruler").getBoundingClientRect();
  return Math.max(0, (clientX - rect.left) / studio.pxPerSecond);
}
