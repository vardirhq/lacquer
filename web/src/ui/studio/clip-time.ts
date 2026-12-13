/**
 * An audio clip's speed and pitch, in the inspector and the phone's clip
 * sheet: its speed in percent, whether it follows the project's tempo, and
 * its pitch in semitones, with a button to give every audio clip that pitch
 * (to change a whole song's key).
 */

import { findClip } from "../../studio/edit";
import { checkpoint } from "../../studio/history";
import { clipSpeed, type Clip } from "../../studio/model";
import { changed, studio } from "../../studio/state";
import { followTempo, setSpeed } from "../../studio/tempo";
import { el } from "./strip";
import { restart } from "./transport";

/** Speed limits in percent, and pitch limits in semitones. The engine allows up to 4× either way. */
const MIN_SPEED = 50;
const MAX_SPEED = 200;
const MAX_SEMITONES = 12;

function field(label: string, cls: string, value: number, limits: [number, number, number]): HTMLElement {
  const input = el("input", `insp-num ${cls}`);
  input.type = "number";
  [input.min, input.max, input.step] = limits.map(String);
  input.value = String(value);
  input.setAttribute("aria-label", label);
  const row = el("label", "insp-num-row");
  row.append(el("span", "", label), input);
  return row;
}

/** A number with at most `digits` decimals, without trailing zeros. */
const plain = (x: number, digits: number) => String(Number(x.toFixed(digits)));

/** A line saying what the speed and pitch do, in BPM where the clip follows the tempo. */
function note(c: Clip): string {
  const p = studio.project;
  const semis = c.semitones ?? 0;
  const pitch = semis
    ? `, ${plain(Math.abs(semis), 1)} semitone${Math.abs(semis) === 1 ? "" : "s"} ${semis > 0 ? "up" : "down"}`
    : "";
  if (c.tempo !== undefined) return `Made at ${plain(c.tempo, 2)} BPM, played at ${plain(p.tempo, 2)}${pitch}.`;
  const speed = clipSpeed(c);
  return speed === 1 && !semis ? "As recorded." : `${plain(speed * 100, 1)}% speed${pitch}.`;
}

/** The speed, tempo and pitch controls for an audio clip. */
export function timeParts(c: Clip): HTMLElement[] {
  const speed = field("Speed %", "insp-speed", Math.round(clipSpeed(c) * 1000) / 10, [MIN_SPEED, MAX_SPEED, 0.1]);
  const follows = c.tempo !== undefined;
  speed.querySelector("input")!.disabled = follows;
  const follow = el("input", "insp-follow");
  follow.type = "checkbox";
  follow.checked = follows;
  const check = el("label", "insp-check");
  check.append(follow, el("span", "", "Follow the tempo"));
  const pitch = field("Semitones", "insp-pitch", c.semitones ?? 0, [-MAX_SEMITONES, MAX_SEMITONES, 0.1]);
  const all = el("button", "btn btn-ghost btn-sm", "Same pitch for all");
  all.type = "button";
  all.dataset.clipAction = "pitch-all";
  const said = el("p", "strip-small insp-note", note(c));
  return [el("div", "label", "Speed and pitch"), speed, check, pitch, all, said];
}

/** Gives every audio clip the selected clip's pitch. */
export function pitchForAll(): void {
  const c = findClip(studio.project, studio.selectedClip)?.clip;
  if (!c) return;
  checkpoint();
  for (const t of studio.project.tracks) for (const x of t.clips) if (!x.notes) x.semitones = c.semitones;
  changed();
  restart();
}

/** Applies a change to one of the controls, as one undo step. */
function apply(c: Clip, target: HTMLInputElement): void {
  const value = Number(target.value);
  if (target.classList.contains("insp-follow")) followTempo(studio.project, c, target.checked);
  else if (!Number.isFinite(value)) return;
  else if (target.classList.contains("insp-speed")) {
    setSpeed(c, Math.min(MAX_SPEED, Math.max(MIN_SPEED, value)) / 100);
  } else if (target.classList.contains("insp-pitch")) {
    const semis = Math.round(Math.min(MAX_SEMITONES, Math.max(-MAX_SEMITONES, value)) * 10) / 10;
    if (semis) c.semitones = semis;
    else delete c.semitones;
  }
}

export function wireClipTime(box: HTMLElement): void {
  box.addEventListener("change", (e) => {
    const target = e.target as HTMLInputElement;
    const c = findClip(studio.project, studio.selectedClip)?.clip;
    if (!c || !target.matches(".insp-speed, .insp-pitch, .insp-follow")) return;
    checkpoint();
    apply(c, target);
    changed();
    restart();
    // The phone's sheet isn't redrawn with the page: bring its controls up to date.
    const speed = box.querySelector<HTMLInputElement>(".insp-speed");
    if (speed) [speed.value, speed.disabled] = [String(Math.round(clipSpeed(c) * 1000) / 10), c.tempo !== undefined];
    const said = box.querySelector(".insp-note");
    if (said) said.textContent = note(c);
  });
}
