/** A trial: play the versions blind, switch between them, and rate each. */

import { band, letter } from "../../lib/blind";
import { $, all } from "../../lib/dom";
import { time } from "../../lib/format";
import { type Stimulus, switcher, test } from "../../listen-state";
import { prepare, release } from "./prepare";
import { el, show } from "./views";

/** Seconds that ← and → move by. */
const SKIP_S = 5;

let onDone: () => void = () => {};
let ticking = false;

const current = () => test.trials[test.at];

function setPlaying(on: boolean): void {
  $("trial-play").classList.toggle("playing", on);
  $("trial-play").setAttribute("aria-label", on ? "Pause" : "Play");
}

function tick(): void {
  const d = switcher.duration || 0;
  const p = switcher.position;
  $<HTMLInputElement>("seek").value = String(d ? Math.round((p / d) * 1000) : 0);
  $("trial-time").textContent = `${time(p)} / ${time(d)}`;
  if (ticking) requestAnimationFrame(tick);
}

function startTicker(): void {
  if (ticking) return;
  ticking = true;
  requestAnimationFrame(tick);
}

/** Marks version `i` as the one playing. */
function select(i: number): void {
  switcher.select(i);
  all<HTMLButtonElement>(".stim-key").forEach((b, j) => b.setAttribute("aria-pressed", String(j === i)));
}

function updateNext(stimuli: Stimulus[]): void {
  const left = stimuli.filter((s) => s.score === undefined).length;
  $<HTMLButtonElement>("next").disabled = left > 0;
  $("trial-hint").textContent = left
    ? `${left} version${left === 1 ? "" : "s"} still to rate. Move each slider, even if you leave it where it is.`
    : "All rated. You can still change any score.";
}

/** One row per version: its letter (to listen to it) and a 0–100 slider. */
function stimulusRow(s: Stimulus, i: number, stimuli: Stimulus[]): HTMLElement {
  const li = el("li", "stimulus");
  const key = el("button", "stim-key", letter(i));
  key.type = "button";
  key.setAttribute("aria-label", `Listen to version ${letter(i)} (key ${i + 1})`);
  key.addEventListener("click", () => {
    select(i);
    if (!switcher.playing) {
      switcher.play();
      setPlaying(true);
    }
  });
  const slider = el("input", "score-slider");
  Object.assign(slider, { type: "range", min: "0", max: "100", step: "1", value: "50" });
  slider.setAttribute("aria-label", `Score for version ${letter(i)}`);
  const value = el("output", "stim-value mono", "–");
  const rate = () => {
    s.score = Number(slider.value);
    value.textContent = `${s.score} · ${band(s.score)}`;
    slider.setAttribute("aria-valuetext", `${s.score}, ${band(s.score)}`);
    li.classList.add("rated");
    updateNext(stimuli);
  };
  slider.addEventListener("input", rate);
  slider.addEventListener("change", rate);
  slider.addEventListener("focus", () => select(i));
  li.append(key, slider, value);
  return li;
}

async function load(): Promise<void> {
  const n = test.trials.length;
  const trial = current();
  $("trial-title").textContent = `Trial ${test.at + 1} of ${n}`;
  $("trial-status").textContent = "Decoding, matching loudness and lining up the versions…";
  $("stimuli").replaceChildren();
  $<HTMLButtonElement>("next").disabled = true;
  $<HTMLButtonElement>("trial-play").disabled = true;
  $("next").textContent = test.at + 1 < n ? "Next trial" : "See the results";
  const stimuli = await prepare(trial);
  const next = test.trials[test.at + 1];
  // Get the next trial ready while this one is rated; errors show when it's reached.
  if (next) prepare(next).catch(() => {});
  switcher.load(stimuli.map((s) => ({ audio: s.audio, gain: 10 ** (s.gainDb / 20), offset: s.offset })));
  $("stimuli").replaceChildren(...stimuli.map((s, i) => stimulusRow(s, i, stimuli)));
  select(0);
  $("trial-status").textContent = `${stimuli.length} versions, in random order, at matched loudness.`;
  $<HTMLButtonElement>("trial-play").disabled = false;
  updateNext(stimuli);
  setPlaying(false);
  startTicker();
}

/** Shows the current trial, or reports a file that couldn't be used. */
export function showTrial(): void {
  show("trial");
  load().catch((err: unknown) => {
    $("trial-status").textContent = `Couldn't prepare this trial: ${err instanceof Error ? err.message : String(err)}`;
  });
}

function onKey(e: KeyboardEvent): void {
  if ($("view-trial").hidden || e.metaKey || e.ctrlKey || e.altKey) return;
  const target = e.target as HTMLElement;
  const onSlider = target instanceof HTMLInputElement && target.type === "range";
  const n = current()?.stimuli?.length ?? 0;
  const digit = Number(e.key);
  if (Number.isInteger(digit) && digit >= 1 && digit <= n) {
    select(digit - 1);
  } else if (e.key === " " && !(target instanceof HTMLButtonElement)) {
    $("trial-play").click();
  } else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && !onSlider) {
    switcher.seek(switcher.position + (e.key === "ArrowLeft" ? -SKIP_S : SKIP_S));
  } else {
    return;
  }
  e.preventDefault();
}

export function initTrial(done: () => void): void {
  onDone = done;
  switcher.onEnded = () => setPlaying(false);
  $("trial-play").addEventListener("click", () => {
    if (switcher.playing) switcher.stop();
    else switcher.play();
    setPlaying(switcher.playing);
  });
  $<HTMLInputElement>("seek").addEventListener("input", (e) => {
    switcher.seek((Number((e.target as HTMLInputElement).value) / 1000) * switcher.duration);
  });
  $("next").addEventListener("click", () => {
    switcher.stop();
    setPlaying(false);
    release(current());
    test.at++;
    if (test.at < test.trials.length) showTrial();
    else onDone();
  });
  document.addEventListener("keydown", onKey);
}
