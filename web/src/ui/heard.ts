/** "What Lacquer heard": a sentence about the detected style, and traits. */

import type { Listening, Settings, StyleIndex } from "../engine/protocol";
import { $ } from "../lib/dom";
import { lower } from "../lib/format";
import { STYLE_NAMES } from "../state";

interface Trait {
  text: string;
  /** Notable traits are highlighted. */
  notable: boolean;
}

// Thresholds on the engine's features (see engine/src/features.rs).
const PULSE_STEADY = 0.6;
const PULSE_SOME = 0.45;
const SUB_HEAVY_DB = -12;
const SUB_LIGHT_DB = -25;
const PLR_DYNAMIC_DB = 14;
const PLR_DENSE_DB = 9;
const BASS_WIDE_DB = -12;
const WIDTH_MONO_DB = -30;
const WIDTH_WIDE_DB = -8;

const trait = (text: string, notable = true): Trait => ({ text, notable });

function traits(l: Listening, style: StyleIndex): Trait[] {
  const out: Trait[] = [];
  const p = l.plans[style];
  if (l.pulse >= PULSE_STEADY) out.push(trait("Steady beat"));
  else if (l.pulse >= PULSE_SOME) out.push(trait("Some pulse"));
  else out.push(trait("Free rhythm", false));
  if (l.subDb > SUB_HEAVY_DB) out.push(trait("Heavy sub"));
  else if (l.subDb < SUB_LIGHT_DB) out.push(trait("Light low end", false));
  else out.push(trait("Solid low end"));
  if (l.tiltDbPerOctave < p.tiltLow) out.push(trait("Darker than usual"));
  else if (l.tiltDbPerOctave > p.tiltHigh) out.push(trait("Brighter than usual"));
  else out.push(trait("Balanced tone", false));
  if (l.plrDb >= PLR_DYNAMIC_DB) out.push(trait("Very dynamic"));
  else if (l.plrDb <= PLR_DENSE_DB) out.push(trait("Already dense"));
  else out.push(trait("Moderate dynamics", false));
  if (l.bassWidthDb > BASS_WIDE_DB) out.push(trait("Wide bass"));
  if (l.widthDb < WIDTH_MONO_DB) out.push(trait("Nearly mono", false));
  else if (l.widthDb > WIDTH_WIDE_DB) out.push(trait("Wide stereo"));
  return out;
}

/** Fills `list` with trait pills, which pop in one after another. */
export function showTraits(list: HTMLElement, l: Listening, style: StyleIndex = l.style): void {
  list.replaceChildren(
    ...traits(l, style).map((t, i) => {
      const li = document.createElement("li");
      li.className = `trait ${t.notable ? "trait-on" : "trait-off"}`;
      li.textContent = t.text;
      li.style.setProperty("--i", String(i));
      return li;
    }),
  );
}

function sentence(l: Listening): string {
  if (l.genre) return `Sounds like ${l.genre}, so Lacquer uses its ${lower(STYLE_NAMES[l.style])} settings.`;
  switch (l.style) {
    case 3:
      return `Sounds beat-driven: a steady beat${l.subDb > -15 ? " over solid sub bass" : ""}.`;
    case 2:
      return "Sounds like rock: dense and bright, without a machine-steady beat.";
    case 0:
      return `Sounds acoustic: wide dynamics${l.pulse < 0.3 ? " and no steady beat" : ""}.`;
    default:
      return "Sounds closest to pop: it doesn't lean strongly toward acoustic, rock or beat-driven music.";
  }
}

export function showHeard(l: Listening, s: Settings): void {
  let text = sentence(l);
  if (s.style !== l.style) text += ` You're mastering it as ${lower(STYLE_NAMES[s.style])}.`;
  $("heard").textContent = text;
  // Only redraw (and re-animate) the traits when they would change.
  const list = $("traits");
  const key = `${l.style}-${s.style}`;
  if (list.dataset.key === key) return;
  list.dataset.key = key;
  showTraits(list, l, s.style);
}
