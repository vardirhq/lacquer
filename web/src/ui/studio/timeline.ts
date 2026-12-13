/** The arrangement: the ruler, one lane per track with its clips, and the playhead. */

import { $ } from "../../lib/dom";
import { instrumentName } from "../../studio/instruments";
import { crossfadedClip } from "../../studio/crossfade";
import { autoRow } from "./auto-lane";
import { findClip } from "../../studio/edit";
import { audible, clipGainAt, clipSpeed, projectEnd, type Clip, type Faded, type Track } from "../../studio/model";
import { PEAKS_PER_SECOND, sourceAudio } from "../../studio/sources";
import { selectedTrack, studio } from "../../studio/state";
import { drawNotes } from "./notes-draw";
import { drawRuler } from "./ruler";
import { trackHeader } from "./tracks";

/** Width of the track headers in px, as studio.css sets it for this screen. */
export const headerPx = () => $("ruler").offsetLeft;
/** Empty time shown after the last clip, in seconds. */
const TAIL_SECONDS = 30;
/** Most canvas pixels drawn per clip; wider clips are stretched. */
const MAX_CANVAS_PX = 4096;
const WAVE_COLOR = "#f2b544";
const FADE_COLOR = "rgba(232, 230, 225, 0.75)";
/** Points along a drawn fade. */
const FADE_STEPS = 24;

/** The timeline's length in seconds: the project plus a tail, and at least the visible width. */
export function timelineSeconds(): number {
  const visible = ($("arrange").clientWidth - headerPx()) / studio.pxPerSecond;
  return Math.max(projectEnd(studio.project) + TAIL_SECONDS, visible);
}

/** Draws a clip's waveform, shaped by its gain and fades, or its notes. */
export function drawWave(canvas: HTMLCanvasElement, plain: Clip, widthPx: number): void {
  if (plain.notes) return drawNotes(canvas, plain, widthPx);
  const track = findClip(studio.project, plain.id)?.track;
  const clip = track ? crossfadedClip(track, plain) : plain;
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
  const perPx = (clip.duration * clipSpeed(clip) * PEAKS_PER_SECOND) / w;
  for (let x = 0; x < w; x++) {
    let peak = 0;
    const end = Math.min(audio.peaks.length, Math.ceil(first + (x + 1) * perPx));
    for (let i = Math.floor(first + x * perPx); i < end; i++) peak = Math.max(peak, audio.peaks[i]);
    const bar = Math.max(1, peak * clipGainAt(clip, (x + 0.5) * (clip.duration / w)) * h * 0.9);
    g.fillRect(x, (h - bar) / 2, 1, bar);
  }
  drawFades(g, clip, w, h);
}

/** Draws each fade as a line from silence to full level: straight, or curved for a crossfade. */
function drawFades(g: CanvasRenderingContext2D, clip: Faded, w: number, h: number): void {
  const px = w / clip.duration;
  const level = (t: number) => h - clipGainAt({ ...clip, gain: 1 }, t) * h;
  g.strokeStyle = FADE_COLOR;
  g.lineWidth = Math.max(1, h / 64);
  g.beginPath();
  for (const [a, b] of [
    [0, clip.fadeIn],
    [clip.duration - clip.fadeOut, clip.duration],
  ]) {
    if (b <= a) continue;
    for (let i = 0; i <= FADE_STEPS; i++) {
      const t = a + ((b - a) * i) / FADE_STEPS;
      if (i === 0) g.moveTo(t * px, level(t));
      else g.lineTo(t * px, level(t));
    }
  }
  g.stroke();
}

function part(cls: string, name: string, label = ""): HTMLElement {
  const e = document.createElement("span");
  e.className = cls;
  e.dataset.part = name;
  if (label) e.title = label;
  return e;
}

function clipElement(clip: Clip, name: string): HTMLElement {
  const pps = studio.pxPerSecond;
  const el = document.createElement("div");
  el.className = clip.id === studio.selectedClip ? "clip selected" : "clip";
  el.classList.toggle("notes", !!clip.notes);
  el.dataset.clip = clip.id;
  el.style.left = `${clip.start * pps}px`;
  el.style.width = `${clip.duration * pps}px`;
  const label = document.createElement("span");
  label.className = "clip-name";
  label.textContent = name;
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  const fadeIn = part("fade-handle fade-in", "fadeIn", "Drag to fade in");
  fadeIn.style.left = `${clip.fadeIn * pps}px`;
  const fadeOut = part("fade-handle fade-out", "fadeOut", "Drag to fade out");
  fadeOut.style.right = `${clip.fadeOut * pps}px`;
  const trims = [part("clip-edge edge-start", "trimStart"), part("clip-edge edge-end", "trimEnd")];
  el.append(label, canvas, ...trims, fadeIn, fadeOut);
  requestAnimationFrame(() => drawWave(canvas, clip, clip.duration * pps));
  return el;
}

function lane(track: Track, seconds: number): HTMLElement {
  const el = document.createElement("div");
  el.className = "lane";
  el.style.width = `${seconds * studio.pxPerSecond}px`;
  const names = new Map(studio.project.sources.map((s) => [s.id, s.name]));
  const notes = instrumentName(track.instrument);
  el.append(...track.clips.map((c) => clipElement(c, c.notes ? notes : (names.get(c.sourceId) ?? ""))));
  return el;
}

/** Redraws the ruler and every track. */
export function showTimeline(): void {
  const seconds = timelineSeconds();
  drawRuler(seconds);
  const rows = studio.project.tracks.flatMap((t, i) => {
    const row = document.createElement("div");
    row.className = "track-row";
    row.classList.toggle("selected", t.id === selectedTrack()?.id);
    row.classList.toggle("silent", !audible(studio.project, t));
    row.dataset.track = t.id;
    row.append(trackHeader(t, i), lane(t, seconds));
    const auto = autoRow(t, seconds);
    return auto ? [row, auto] : [row];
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
