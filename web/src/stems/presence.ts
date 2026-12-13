/**
 * Whether a stem really holds an instrument. The six-stem model always gives
 * guitar and piano stems; for a song without them they hold only faint spill
 * from the other instruments. A stem counts as there when, for long enough,
 * it carries a clear share of the song's level, second by second. A stem that
 * isn't there is folded back into "other", so the stems still add up.
 */

/** The stems that may be left out when they hold nothing. */
export const OPTIONAL = ["guitar", "piano"];
/** Seconds per measurement. */
const WINDOW_S = 1;
/** Seconds quieter than this (−50 dBFS RMS) are left out: there is nothing to share there. */
const SILENT = 10 ** (-50 / 20);
/**
 * A second counts when the stem holds at least this share of the song's level: −23 dB. On test songs, a guitar 19 dB
 * under the mix measured −17 to −21 dB; spill, in songs without the instrument, −26 to −32 dB.
 */
const CLEAR_SHARE = 10 ** (-23 / 20);
/** The stem is there when it is clear for at least this many seconds. */
const MIN_SECONDS = 4;

export interface Presence {
  /** Seconds where the stem holds a clear share of the song. */
  seconds: number;
  /** Its share of the whole song's level, in dB. */
  shareDb: number;
  /** Each counted second's share, in dB, for calibration. */
  windows: number[];
}

const energy = (x: Float32Array[], from: number, to: number) => {
  let sum = 0;
  for (const ch of x) for (let i = from; i < to; i++) sum += ch[i] * ch[i];
  return sum;
};

/** How much of `song` (stereo, at `rate`) `stem` holds, second by second. */
export function presence(song: Float32Array[], stem: Float32Array[], rate: number): Presence {
  const step = Math.round(WINDOW_S * rate);
  const windows: number[] = [];
  let all = 0;
  let mine = 0;
  for (let from = 0; from < song[0].length; from += step) {
    const to = Math.min(song[0].length, from + step);
    const s = energy(song, from, to);
    const m = energy(stem, from, to);
    all += s;
    mine += m;
    if (Math.sqrt(s / (2 * (to - from))) < SILENT) continue;
    windows.push(10 * Math.log10(Math.max(m, 1e-20) / s));
  }
  const clear = 20 * Math.log10(CLEAR_SHARE);
  return {
    seconds: windows.filter((w) => w >= clear).length * WINDOW_S,
    shareDb: 10 * Math.log10(Math.max(mine, 1e-20) / Math.max(all, 1e-20)),
    windows,
  };
}

export const isPresent = (p: Presence) => p.seconds >= MIN_SECONDS;

function addInto(to: Float32Array[], from: Float32Array[]): void {
  for (const [c, ch] of to.entries()) for (let j = 0; j < ch.length; j++) ch[j] += from[c][j];
}

/**
 * Keeps the optional stems that are there and adds the rest into "other".
 * `stems[source][channel]`; returns the kept sources and stems, and the ones left out.
 */
export function foldAbsent(
  sources: string[],
  stems: Float32Array[][],
  song: Float32Array[],
  rate: number,
): { sources: string[]; stems: Float32Array[][]; absent: string[] } {
  const other = stems[sources.indexOf("other")];
  const absent: string[] = [];
  const kept = { sources: [] as string[], stems: [] as Float32Array[][] };
  for (const [i, name] of sources.entries()) {
    if (other && OPTIONAL.includes(name)) {
      const p = presence(song, stems[i], rate);
      if (!isPresent(p)) {
        absent.push(name);
        addInto(other, stems[i]);
        continue;
      }
    }
    kept.sources.push(name);
    kept.stems.push(stems[i]);
  }
  return { ...kept, absent };
}
