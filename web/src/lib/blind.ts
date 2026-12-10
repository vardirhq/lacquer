/**
 * The bookkeeping of a blind listening test, with no knowledge of the page:
 * grouping files into trials, hiding their names behind shuffled letters,
 * and summarising the scores.
 */

/** One file: the mix it belongs to and which version of it it is. */
export interface Named {
  mix: string;
  version: string;
}

/**
 * Splits "Song - eMastered.wav" into mix "Song" and version "eMastered", at
 * the last " - " (or, failing that, the last "_"). A name with neither is a
 * version of a mix called "Untitled".
 */
export function parseName(fileName: string): Named {
  const base = fileName.replace(/\.[^.]+$/, "").trim();
  for (const sep of [" - ", "_"]) {
    const i = base.lastIndexOf(sep);
    if (i > 0 && i + sep.length < base.length)
      return { mix: base.slice(0, i).trim(), version: base.slice(i + sep.length).trim() };
  }
  return { mix: "Untitled", version: base };
}

/** Groups items by mix, keeping only mixes with at least two versions. */
export function groupByMix<T extends Named>(items: T[]): { trials: Map<string, T[]>; alone: T[] } {
  const all = new Map<string, T[]>();
  for (const item of items) all.set(item.mix, [...(all.get(item.mix) ?? []), item]);
  const trials = new Map([...all].filter(([, v]) => v.length >= 2));
  const alone = [...all].filter(([, v]) => v.length < 2).flatMap(([, v]) => v);
  return { trials, alone };
}

/** A uniform shuffle (Fisher–Yates) using the browser's cryptographic random numbers. */
export function shuffle<T>(items: T[]): T[] {
  const out = [...items];
  const r = new Uint32Array(Math.max(1, out.length));
  crypto.getRandomValues(r);
  for (let i = out.length - 1; i > 0; i--) {
    const j = r[i] % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** "A", "B", … for the blind labels. */
export const letter = (i: number) => String.fromCharCode(65 + i);

/** The MUSHRA scale's five bands, from the top. */
export const SCALE = ["Excellent", "Good", "Fair", "Poor", "Bad"] as const;

/** The band a 0–100 score falls in. */
export const band = (score: number) => SCALE[Math.min(4, Math.floor((100 - score) / 20))];

export interface Summary {
  version: string;
  mean: number;
  /** Half-width of the 95% confidence interval (0 with a single score). */
  ci95: number;
  n: number;
}

/** Two-sided 95% t values for 1–30 degrees of freedom; 1.96 beyond. */
const T95 = [
  12.71, 4.3, 3.18, 2.78, 2.57, 2.45, 2.36, 2.31, 2.26, 2.23, 2.2, 2.18, 2.16, 2.14, 2.13, 2.12, 2.11, 2.1, 2.09, 2.09,
  2.08, 2.07, 2.07, 2.06, 2.06, 2.06, 2.05, 2.05, 2.05, 2.04,
];

/** Mean score and 95% interval per version, best first. */
export function summarise(scores: { version: string; score: number }[]): Summary[] {
  const by = new Map<string, number[]>();
  for (const { version, score } of scores) by.set(version, [...(by.get(version) ?? []), score]);
  const out = [...by].map(([version, xs]): Summary => {
    const n = xs.length;
    const mean = xs.reduce((a, b) => a + b, 0) / n;
    if (n < 2) return { version, mean, ci95: 0, n };
    const sd = Math.sqrt(xs.reduce((a, x) => a + (x - mean) ** 2, 0) / (n - 1));
    return { version, mean, ci95: (T95[n - 2] ?? 1.96) * (sd / Math.sqrt(n)), n };
  });
  out.sort((a, b) => b.mean - a.mean);
  return out;
}
