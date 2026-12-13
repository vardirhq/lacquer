/**
 * The Tracks view on phones: a card per track with its name, record arm,
 * mute and solo, the whole song's waveform (tap it to move the playhead), a
 * volume slider and a level meter. Tapping the name opens the track's sheet:
 * rename, effects, pan, reverb send, volume, and removing it.
 */

import { $ } from "../../lib/dom";
import { crossfaded } from "../../studio/crossfade";
import { audible, clipGainAt, projectEnd, sourceTime, type Track } from "../../studio/model";
import { PEAKS_PER_SECOND, sourceAudio } from "../../studio/sources";
import { studio } from "../../studio/state";
import { paintNotes } from "./notes-draw";
import { el, insertSlots, instrumentPicker, panText, range, sendLabel, toggle, volumeText } from "./strip";
import { onTick, seek } from "./transport";

const WAVE_COLOR = "#f2b544";

/** The length the cards show: the song, or a minute while it is short or empty. */
const span = () => Math.max(projectEnd(studio.project), 1);

/** Draws the track's clips across the whole song: one bar per pixel, from the loudest peak under it. */
function drawOverview(canvas: HTMLCanvasElement, t: Track): void {
  const scale = Math.min(window.devicePixelRatio || 1, 2);
  const w = (canvas.width = Math.max(1, Math.round(canvas.clientWidth * scale)));
  const h = (canvas.height = Math.max(1, Math.round(canvas.clientHeight * scale)));
  const g = canvas.getContext("2d")!;
  g.fillStyle = WAVE_COLOR;
  const perPx = span() / w;
  for (const c of crossfaded(t)) {
    if (c.notes) {
      paintNotes(g, c, { x0: c.start / perPx, w: c.duration / perPx, h });
      continue;
    }
    const peaks = sourceAudio(c.sourceId)?.peaks;
    if (!peaks) continue;
    const x0 = Math.floor(c.start / perPx);
    const x1 = Math.min(w, Math.ceil((c.start + c.duration) / perPx));
    for (let x = x0; x < x1; x++) {
      const from = Math.max(0, x * perPx - c.start);
      const to = Math.min(c.duration, from + perPx);
      let peak = 0;
      const end = sourceTime(c, to) * PEAKS_PER_SECOND;
      for (let i = Math.floor(sourceTime(c, from) * PEAKS_PER_SECOND); i < end; i++)
        peak = Math.max(peak, peaks[i] ?? 0);
      const bar = Math.max(1, Math.min(1, peak * clipGainAt(c, from)) * h * 0.9);
      g.fillRect(x, (h - bar) / 2, 1, bar);
    }
  }
}

function head(t: Track): HTMLElement {
  const box = el("div", "m-card-head");
  const name = el("button", "m-card-name", t.name);
  name.type = "button";
  name.dataset.sheet = "";
  name.title = "Effects, pan and more";
  const arm = el("button", "track-btn", "R");
  arm.type = "button";
  arm.dataset.action = "arm";
  arm.setAttribute("aria-pressed", String(studio.armed === t.id));
  arm.setAttribute("aria-label", `Arm ${t.name} for recording`);
  box.append(name, arm, toggle("mute", t.mute, t.name), toggle("solo", t.solo, t.name));
  return box;
}

function card(t: Track): HTMLElement {
  const c = el("article", "m-card");
  c.dataset.track = t.id;
  c.classList.toggle("selected", t.id === studio.selected);
  c.classList.toggle("silent", !audible(studio.project, t));
  const wave = el("div", "m-wave");
  wave.append(el("canvas", "m-overview"), el("div", "m-playhead"));
  const vol = el("div", "m-card-vol");
  const slider = range("volume", t.volumeDb, `${t.name} volume`);
  slider.className = "";
  const db = el("span", "", volumeText(t.volumeDb));
  db.dataset.show = "volume";
  vol.append(slider, db);
  const meter = el("div", "meter h");
  meter.dataset.meter = t.id;
  meter.append(el("i", ""));
  c.append(head(t), wave, vol, meter);
  return c;
}

function showCardPlayheads(): void {
  const at = `${(Math.max(0, studio.player.position()) / span()) * 100}%`;
  for (const p of document.querySelectorAll<HTMLElement>(".m-playhead")) p.style.left = at;
}

/** Redraws the cards. The phone layout shows them; on bigger screens the box stays hidden. */
export function showCards(): void {
  const { tracks } = studio.project;
  const box = $("m-tracks");
  box.hidden = tracks.length === 0;
  if (getComputedStyle(box).display === "none") return;
  const cards = tracks.map(card);
  $("m-cards").replaceChildren(...cards);
  cards.forEach((c, i) => drawOverview(c.querySelector("canvas")!, tracks[i]));
  showCardPlayheads();
}

function row(label: string, input: HTMLInputElement, show: string, text: string): HTMLElement {
  const r = el("label", "m-row");
  input.className = "";
  const value = el("span", "", text);
  value.dataset.show = show;
  r.append(el("span", "", label), input, value);
  return r;
}

function openSheet(t: Track): void {
  const box = el("div", "");
  box.dataset.track = t.id;
  const name = el("input", "track-name");
  name.value = t.name;
  name.dataset.action = "rename";
  name.setAttribute("aria-label", "Track name");
  const slots = insertSlots(t.fx, t.name);
  const remove = el("button", "btn btn-ghost btn-sm", "Remove track");
  remove.type = "button";
  remove.dataset.action = "remove";
  remove.dataset.track = t.id;
  const done = el("button", "btn btn-primary btn-sm", "Done");
  done.type = "button";
  done.dataset.close = "";
  const actions = el("div", "rec-actions");
  actions.append(remove, done);
  box.append(
    name,
    ...(t.kind === "instrument" ? [instrumentPicker(t)] : []),
    slots,
    row("Pan", range("pan", t.pan, `${t.name} pan`), "pan", panText(t.pan)),
    row("Reverb", range("send", t.fx.send, `${t.name} reverb send`), "send", sendLabel("send", t.fx.send)),
    row("Delay", range("echo", t.fx.echo, `${t.name} delay send`), "echo", sendLabel("echo", t.fx.echo)),
    row("Volume", range("volume", t.volumeDb, `${t.name} volume`), "volume", volumeText(t.volumeDb)),
    actions,
  );
  $("m-sheet-body").replaceChildren(box);
  $<HTMLDialogElement>("m-sheet").showModal();
}

export function initCards(): void {
  const cards = $("m-cards");
  cards.addEventListener("click", (e) => {
    const target = e.target as HTMLElement;
    const t = studio.project.tracks.find((x) => x.id === target.closest<HTMLElement>("[data-track]")?.dataset.track);
    if (t && target.closest("[data-sheet]")) openSheet(t);
  });
  cards.addEventListener("pointerdown", (e) => {
    const wave = (e.target as HTMLElement).closest<HTMLElement>(".m-wave");
    if (!wave) return;
    const r = wave.getBoundingClientRect();
    seek(((e.clientX - r.left) / r.width) * span());
  });
  // The sheet closes for an effect's window, for Done and once its track is removed.
  $("m-sheet").addEventListener("click", (e) => {
    if ((e.target as HTMLElement).closest(".fx-slot, [data-close], [data-action=remove]"))
      $<HTMLDialogElement>("m-sheet").close();
  });
  onTick(showCardPlayheads);
}
