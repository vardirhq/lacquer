/**
 * The listening-test results log: every finished session, kept in this
 * browser's local storage (never uploaded), and exported as CSV.
 */

export interface Rating {
  mix: string;
  version: string;
  /** 0–100 on the MUSHRA scale. */
  score: number;
  /** Integrated loudness before matching, in LUFS. */
  lufs: number;
  /** Gain applied to match loudness, in dB (0 or below). */
  gainDb: number;
  /** Time offset found when lining the versions up, in ms. */
  offsetMs: number;
}

export interface Session {
  /** ISO 8601 date and time the session finished. */
  date: string;
  ratings: Rating[];
}

const KEY = "lacquer.listening-log.v1";

export function loadLog(): Session[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(parsed) ? (parsed as Session[]) : [];
  } catch {
    return [];
  }
}

export function saveSession(session: Session): void {
  localStorage.setItem(KEY, JSON.stringify([...loadLog(), session]));
}

export function clearLog(): void {
  localStorage.removeItem(KEY);
}

/** Quotes a CSV field when it holds a comma, quote or line break. */
const field = (v: string | number) => {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};

/** One row per rating, with the session's date and number. */
export function toCsv(sessions: Session[]): string {
  const head = ["session", "date", "mix", "version", "score", "lufs", "gain_db", "offset_ms"];
  const rows = sessions.flatMap((s, i) =>
    s.ratings.map((r) => [
      i + 1,
      s.date,
      r.mix,
      r.version,
      r.score,
      r.lufs.toFixed(2),
      r.gainDb.toFixed(2),
      r.offsetMs,
    ]),
  );
  return [head, ...rows].map((row) => row.map(field).join(",")).join("\n") + "\n";
}
