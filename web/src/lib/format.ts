/** Number and time formatting for display. */

/** A number with a real minus sign, and optionally a plus sign. */
export function num(x: number, digits = 1, plus = false): string {
  if (!Number.isFinite(x)) return "–";
  const s = Math.abs(x).toFixed(digits);
  if (Number(s) === 0) return s;
  return x < 0 ? `−${s}` : plus ? `+${s}` : s;
}

/** Seconds as m:ss. */
export const time = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** A sample rate as kHz, e.g. "44.1 kHz". */
export const khz = (rate: number) => `${+(rate / 1000).toFixed(3)} kHz`;

/** "Pop" → "pop", for use mid-sentence. */
export const lower = (s: string) => s[0].toLowerCase() + s.slice(1);

/** "gentle" → "Gentle". */
export const capital = (s: string) => s[0].toUpperCase() + s.slice(1);
