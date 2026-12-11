/** The effects' parameters as the effect windows show them: ranges, steps, units and how values read. */

import { num } from "../../lib/format";
import { MIN_LOW_CUT } from "../../studio/fx-model";

export type FxKind = "eq" | "comp" | "reverb";

export interface Param {
  key: string;
  label: string;
  min: number;
  max: number;
  /** Step for linear sliders; log sliders move in fine steps. */
  step?: number;
  unit: "Hz" | "dB" | "ms" | "ratio" | "s";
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
  reverb: [
    { key: "decay", label: "Decay", min: 0.3, max: 8, unit: "s", log: true },
    { key: "tone", label: "Tone", min: 1000, max: 16000, unit: "Hz", log: true },
  ],
};

export const TITLES: Record<FxKind, string> = { eq: "EQ", comp: "Compressor", reverb: "Reverb" };

/** Log sliders run from 0 to this. */
const LOG_STEPS = 1000;

export function toSlider(p: Param, v: number): number {
  return p.log ? (Math.log(v / p.min) / Math.log(p.max / p.min)) * LOG_STEPS : v;
}

export function fromSlider(p: Param, s: number): number {
  if (!p.log) return s;
  const v = p.min * (p.max / p.min) ** (s / LOG_STEPS);
  return v >= 100 ? Math.round(v) : Math.round(v * 10) / 10;
}

export function sliderRange(p: Param): [string, string, string] {
  return p.log ? ["0", String(LOG_STEPS), "1"] : [String(p.min), String(p.max), String(p.step ?? 1)];
}

export function valueText(p: Param, v: number): string {
  if (p.key === "lowCut" && v <= MIN_LOW_CUT) return "Off";
  if (p.unit === "Hz") return v >= 1000 ? `${num(v / 1000, 1)} kHz` : `${Math.round(v)} Hz`;
  if (p.unit === "dB") return `${num(v, 1, true)} dB`;
  if (p.unit === "ms") return `${Math.round(v)} ms`;
  if (p.unit === "ratio") return `${num(v, 1)}:1`;
  return `${num(v, 1)} s`;
}
