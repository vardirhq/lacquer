/** The effects' parameters as the effect windows show them: ranges, steps, units and how values read. */

import { num } from "../../lib/format";
import { DELAY_BEATS, MAX_TONE, MIN_LOW_CUT } from "../../studio/fx-model";

export type FxKind = "eq" | "drive" | "comp" | "reverb" | "delay";

export interface Param {
  key: string;
  label: string;
  min: number;
  max: number;
  /** Step for linear sliders; log sliders move in fine steps. */
  step?: number;
  unit: "Hz" | "dB" | "ms" | "ratio" | "s" | "%" | "choice";
  /** For a choice: the values the slider steps through, with their names. */
  choices?: [number, string][];
  /** Spread the slider logarithmically, for frequencies and times. */
  log?: boolean;
}

const db = (key: string, label: string, min = -15, max = 15): Param => ({
  key,
  label,
  min,
  max,
  step: 0.5,
  unit: "dB",
});

/** The delay times by name, for DELAY_BEATS. */
const BEAT_NAMES = ["1/16", "1/8", "1/8 dotted", "1/4", "1/4 dotted", "1/2"];

const choice = (key: string, label: string, choices: [number, string][]): Param => ({
  key,
  label,
  min: 0,
  max: choices.length - 1,
  step: 1,
  unit: "choice",
  choices,
});

export const PARAMS: Record<FxKind, Param[]> = {
  eq: [
    { key: "lowCut", label: "Low cut", min: MIN_LOW_CUT, max: 500, unit: "Hz", log: true },
    db("low", "Low · 100 Hz"),
    { key: "midFreq", label: "Mid frequency", min: 200, max: 8000, unit: "Hz", log: true },
    db("mid", "Mid"),
    db("high", "High · 8 kHz"),
  ],
  comp: [
    db("threshold", "Threshold", -60, 0),
    { key: "ratio", label: "Ratio", min: 1, max: 20, step: 0.1, unit: "ratio" },
    { key: "attack", label: "Attack", min: 1, max: 200, unit: "ms", log: true },
    { key: "release", label: "Release", min: 20, max: 1000, unit: "ms", log: true },
    db("makeup", "Makeup gain", 0, 24),
  ],
  drive: [
    db("drive", "Drive", 0, 24),
    { key: "tone", label: "Tone", min: 1000, max: MAX_TONE, unit: "Hz", log: true },
    db("output", "Output", -12, 12),
  ],
  reverb: [
    { key: "decay", label: "Decay", min: 0.3, max: 8, unit: "s", log: true },
    { key: "tone", label: "Tone", min: 1000, max: 16000, unit: "Hz", log: true },
  ],
  delay: [
    choice(
      "beats",
      "Time",
      DELAY_BEATS.map((b, i) => [b, BEAT_NAMES[i]]),
    ),
    { key: "feedback", label: "Feedback", min: 0, max: 0.9, step: 0.01, unit: "%" },
    { key: "tone", label: "Tone", min: 500, max: 16000, unit: "Hz", log: true },
    choice("pingPong", "Repeats", [
      [0, "Each side"],
      [1, "Ping-pong"],
    ]),
  ],
};

export const TITLES: Record<FxKind, string> = {
  eq: "EQ",
  drive: "Saturation",
  comp: "Compressor",
  reverb: "Reverb",
  delay: "Delay",
};

/** Log sliders run from 0 to this. */
const LOG_STEPS = 1000;

export function toSlider(p: Param, v: number): number {
  if (p.choices)
    return Math.max(
      0,
      p.choices.findIndex(([c]) => c === v),
    );
  return p.log ? (Math.log(v / p.min) / Math.log(p.max / p.min)) * LOG_STEPS : v;
}

export function fromSlider(p: Param, s: number): number {
  if (p.choices) return p.choices[Math.round(s)][0];
  if (!p.log) return s;
  const v = p.min * (p.max / p.min) ** (s / LOG_STEPS);
  return v >= 100 ? Math.round(v) : Math.round(v * 10) / 10;
}

export function sliderRange(p: Param): [string, string, string] {
  return p.log ? ["0", String(LOG_STEPS), "1"] : [String(p.min), String(p.max), String(p.step ?? 1)];
}

export function valueText(p: Param, v: number): string {
  if (p.key === "lowCut" && v <= MIN_LOW_CUT) return "Off";
  if (p.choices) return p.choices.find(([c]) => c === v)?.[1] ?? "";
  if (p.unit === "%") return `${Math.round(v * 100)}%`;
  if (p.unit === "Hz" && v >= MAX_TONE) return "Open";
  if (p.unit === "Hz") return v >= 1000 ? `${num(v / 1000, 1)} kHz` : `${Math.round(v)} Hz`;
  if (p.unit === "dB") return `${num(v, 1, true)} dB`;
  if (p.unit === "ms") return `${Math.round(v)} ms`;
  if (p.unit === "ratio") return `${num(v, 1)}:1`;
  return `${num(v, 1)} s`;
}
