/**
 * The effect window: opened from a strip's effect slot (EQ, saturation,
 * compressor, or the shared reverb or delay on their returns). It
 * shows the effect's settings as sliders, an on/off switch, the EQ's curve and
 * the compressor's gain reduction. Moving a setting turns the effect on, and
 * each drag is one step to undo. Drag the title bar to move the window.
 */

import { $ } from "../../lib/dom";
import { num } from "../../lib/format";
import type { Eq } from "../../studio/fx-model";
import { checkpoint } from "../../studio/history";
import { changed, changedQuietly, studio } from "../../studio/state";
import { drawEqCurve } from "./fx-curve";
import { fromSlider, PARAMS, sliderRange, TITLES, toSlider, valueText, type FxKind } from "./fx-params";
import { el } from "./strip";

type Settings = Record<string, number | boolean>;

let open: { owner: string; kind: FxKind } | undefined;
let built = "";
let dragging = false;

/** The shared effects, which are always on: their windows have no on switch. */
const isBus = (kind: FxKind) => kind === "reverb" || kind === "delay";

function settings(): Settings | undefined {
  if (!open) return undefined;
  const p = studio.project;
  const kind = open.kind;
  if (kind === "reverb" || kind === "delay") return p[kind] as unknown as Settings;
  if (open.owner === "master") return p.master[kind] as unknown as Settings;
  const t = p.tracks.find((x) => x.id === open!.owner);
  return t ? (t.fx[kind] as unknown as Settings) : undefined;
}

function ownerName(): string {
  if (open?.kind === "reverb") return "Shared reverb";
  if (open?.kind === "delay") return "Shared delay";
  if (open?.owner === "master") return "Master";
  return studio.project.tracks.find((t) => t.id === open?.owner)?.name ?? "";
}

function build(kind: FxKind): void {
  const rows = PARAMS[kind].map((p) => {
    const row = el("label", "fx-row");
    const input = el("input", "");
    input.type = "range";
    [input.min, input.max, input.step] = sliderRange(p);
    input.dataset.key = p.key;
    const value = el("output", "mono");
    value.dataset.value = p.key;
    row.append(el("span", "", p.label), input, value);
    return row;
  });
  $("fx-params").replaceChildren(...rows);
}

/** Shows the open effect's current settings, building the window if it shows a different effect. */
export function showFxWindow(): void {
  const win = $("fx-window");
  const s = settings();
  if (!open || !s) {
    open = undefined;
    win.hidden = true;
    return;
  }
  const key = `${open.owner}/${open.kind}`;
  if (key !== built) build(open.kind);
  built = key;
  win.hidden = false;
  $("fx-title").textContent = `${ownerName()} · ${TITLES[open.kind]}`;
  const power = $("fx-power");
  power.hidden = isBus(open.kind);
  power.setAttribute("aria-pressed", String(s.on === true));
  win.classList.toggle("off", !isBus(open.kind) && s.on !== true);
  for (const p of PARAMS[open.kind]) {
    const v = s[p.key] as number;
    const input = $("fx-params").querySelector<HTMLInputElement>(`[data-key="${p.key}"]`)!;
    if (document.activeElement !== input || !dragging) input.value = String(toSlider(p, v));
    $("fx-params").querySelector(`[data-value="${p.key}"]`)!.textContent = valueText(p, v);
  }
  const curve = $<HTMLCanvasElement>("fx-curve");
  curve.hidden = open.kind !== "eq";
  if (open.kind === "eq") drawEqCurve(curve, s as unknown as Eq);
  $("fx-gr").hidden = open.kind !== "comp";
  showReduction();
}

/** The compressor's gain reduction, while playing. */
export function showReduction(): void {
  if (open?.kind !== "comp") return;
  const r = studio.player.reduction(open.owner);
  $("fx-gr").textContent = `Gain reduction ${r < -0.05 ? num(r, 1) : "0.0"} dB`;
}

export function openFx(owner: string, kind: FxKind): void {
  const same = open?.owner === owner && open.kind === kind;
  open = same ? undefined : { owner, kind };
  showFxWindow();
}

function onInput(e: Event): void {
  const input = e.target as HTMLInputElement;
  const s = settings();
  const p = open && PARAMS[open.kind].find((x) => x.key === input.dataset.key);
  if (!s || !p) return;
  if (!dragging) checkpoint();
  dragging = true;
  s[p.key] = fromSlider(p, Number(input.value));
  if (!isBus(open!.kind)) s.on = true;
  changedQuietly();
  showFxWindow();
}

/** Lets the window be moved by its title bar. */
function initMove(): void {
  const win = $("fx-window");
  $("fx-head").addEventListener("pointerdown", (down) => {
    if ((down.target as HTMLElement).closest("button")) return;
    const r = win.getBoundingClientRect();
    const dx = down.clientX - r.left;
    const dy = down.clientY - r.top;
    const move = (e: PointerEvent) => {
      win.style.left = `${Math.max(0, Math.min(innerWidth - r.width, e.clientX - dx))}px`;
      win.style.top = `${Math.max(0, Math.min(innerHeight - 40, e.clientY - dy))}px`;
      win.style.right = "auto";
    };
    const up = () => document.removeEventListener("pointermove", move);
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", up, { once: true });
  });
}

export function initFxWindow(): void {
  $("studio-app").addEventListener("click", (e) => {
    const slot = (e.target as HTMLElement).closest<HTMLElement>(".fx-slot");
    const owner = slot?.closest<HTMLElement>("[data-track]")?.dataset.track;
    if (slot && owner) openFx(owner, slot.dataset.fx as FxKind);
  });
  $("fx-params").addEventListener("input", onInput);
  $("fx-params").addEventListener("change", () => {
    dragging = false;
    changed();
  });
  $("fx-power").addEventListener("click", () => {
    const s = settings();
    if (!s) return;
    checkpoint();
    s.on = !s.on;
    changed();
  });
  $("fx-close").addEventListener("click", () => openFx(open!.owner, open!.kind));
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && open) openFx(open.owner, open.kind);
  });
  initMove();
}
