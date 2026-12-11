/** Recording preferences, kept on this device: they belong to the computer and its audio interface, not the project. */

export interface RecordPrefs {
  /** The input device's id; "" for the browser's default. */
  inputId: string;
  /** Play one bar of clicks before recording starts. */
  countIn: boolean;
  /** Click on every beat while playing and recording. */
  metronome: boolean;
  /** Added to the latency the browser reports, in ms, to line takes up exactly. */
  latencyMs: number;
}

const KEY = "lacquer.studio.record";

export const prefs: RecordPrefs = { inputId: "", countIn: true, metronome: false, latencyMs: 0 };

try {
  Object.assign(prefs, JSON.parse(localStorage.getItem(KEY) ?? "{}"));
} catch {
  // Use the defaults.
}

export function savePrefs(): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    // Not remembered; recording still works.
  }
}
