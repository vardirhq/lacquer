/**
 * The Analyzer's verdicts: whether a track is ready to release, one check at
 * a time, in plain words with numbers. Pure functions of the measurements.
 */

import type { Inspection, StyleRange } from "../../engine/inspect";
import { STYLE_NAMES, type StyleIndex } from "../../engine/protocol";
import { lower, num } from "../../lib/format";

/** good: nothing to do; note: worth knowing; fix: likely to cause trouble. */
export type Status = "good" | "note" | "fix";

export interface Check {
  status: Status;
  title: string;
  text: string;
}

/** Streaming services play tracks louder than this quieter (Spotify, YouTube, Tidal). */
const STREAMING_LUFS = -14;
/** True peak above this can distort once encoded to MP3 or AAC. */
const SAFE_PEAK_DBTP = -1;
/** A mono fold-down this much quieter means parts cancel. Unrelated channels lose about 3 dB. */
const MONO_LOSS_NOTE_DB = 4.5;
const MONO_LOSS_FIX_DB = 9;
/** Side level below 120 Hz relative to the mid above which the bass is wide (most releases sit below −6 dB). */
const WIDE_BASS_DB = -6;
/** How far beyond the middle half of releases a region must sit, on average, to be mentioned, in dB. */
const TONE_MARGIN_DB = 2;
/** Frequency regions the tone check names, in Hz. */
const REGIONS = [
  { name: "Low bass", lo: 30, hi: 90 },
  { name: "Bass", lo: 90, hi: 250 },
  { name: "Low mids", lo: 250, hi: 800 },
  { name: "Mids", lo: 800, hi: 3000 },
  { name: "Presence", lo: 3000, hi: 8000 },
  { name: "Air", lo: 8000, hi: 16_000 },
];

export const styleName = (i: StyleIndex) => lower(STYLE_NAMES[i]);
const range = (r: number[], unit: string) => `${num(r[0])} to ${num(r[2])} ${unit}`;

function loudness(m: Inspection, s: StyleRange, name: string): Check {
  const lufs = m.loudness.integratedLufs;
  const usual = `Most released ${name} music measures ${range(s.lufs, "LUFS")}.`;
  if (lufs > s.lufs[2]) {
    const down = num(lufs - STREAMING_LUFS);
    return {
      status: "note",
      title: `Loudness ${num(lufs)} LUFS`,
      text: `Louder than 90% of releases in this genre. Streaming services will turn it down by about ${down} dB, so the extra level buys nothing there and costs dynamics. ${usual}`,
    };
  }
  if (lufs > STREAMING_LUFS + 0.5) {
    const down = num(lufs - STREAMING_LUFS);
    return {
      status: "good",
      title: `Loudness ${num(lufs)} LUFS`,
      text: `Loud enough for any service. Spotify and YouTube will turn it down by about ${down} dB to −14 LUFS. ${usual}`,
    };
  }
  const quiet = lufs < s.lufs[0];
  return {
    status: quiet ? "note" : "good",
    title: `Loudness ${num(lufs)} LUFS`,
    text: `${quiet ? "Quieter than 90% of releases in this genre. " : ""}Streaming services won't turn it up, so it plays at this level. ${usual}`,
  };
}

function peaks(m: Inspection): Check {
  const tp = m.loudness.truePeakDbtp;
  const clips = m.clippedRuns;
  if (clips > 0) {
    const where = `${clips} place${clips === 1 ? "" : "s"} where the waveform is flat at full scale`;
    return {
      status: "fix",
      title: "Clipping",
      text: `Found ${where}. That's usually audible as crackle: lower the level before the final limiter.`,
    };
  }
  if (tp > SAFE_PEAK_DBTP) {
    const text = `True peak is ${num(tp, 1, true)} dBTP. Above −1 dBTP, peaks can distort once the track is turned into MP3 or AAC for streaming. Mastering to a −1 dBTP ceiling avoids that.`;
    return { status: tp > 0 ? "fix" : "note", title: `Peaks ${num(tp, 1, true)} dBTP`, text };
  }
  return {
    status: "good",
    title: `Peaks ${num(tp, 1, true)} dBTP`,
    text: "No clipping, and enough headroom to survive MP3 and AAC encoding.",
  };
}

function dynamics(m: Inspection, s: StyleRange, name: string): Check {
  const plr = m.plrDb;
  const usual = `Released ${name} music sits at ${range(s.plr, "dB")}.`;
  const title = `Peak to loudness ${num(plr)} dB`;
  if (plr < s.plr[0]) {
    return {
      status: "note",
      title,
      text: `More squashed than 90% of releases in this genre: drums and transients may sound flat. ${usual}`,
    };
  }
  if (plr > s.plr[2]) {
    return {
      status: "note",
      title,
      text: `More dynamic than 90% of releases in this genre. Fine for a mix before mastering; as a master it may sound quiet next to others. ${usual}`,
    };
  }
  return { status: "good", title, text: `Within the usual range. ${usual}` };
}

function mono(m: Inspection): Check {
  const loss = m.monoLossDb;
  const title = loss < 0.05 ? "Mono: no loss" : `Mono: ${num(loss)} dB quieter`;
  if (m.correlation < 0 || loss >= MONO_LOSS_FIX_DB) {
    return {
      status: "fix",
      title,
      text: `Left and right partly cancel: in mono (phone speakers, club systems, smart speakers) the track loses ${num(loss)} dB and parts may vanish. Check for a channel with flipped polarity.`,
    };
  }
  if (loss >= MONO_LOSS_NOTE_DB) {
    return {
      status: "note",
      title,
      text: `The track is ${num(loss)} dB quieter in mono. Very wide parts may drop back on a phone speaker.`,
    };
  }
  if (m.bassWidthDb > WIDE_BASS_DB) {
    return {
      status: "note",
      title,
      text: `Mono-safe overall, but the bass is wide (side ${num(m.bassWidthDb)} dB below 120 Hz). Mono bass keeps it solid on any system.`,
    };
  }
  return { status: "good", title, text: `Holds up in mono: it loses ${num(loss)} dB with the bass centred.` };
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);

/** Regions where the track sits outside the middle half of releases, by more than the margin. */
function tone(m: Inspection, s: StyleRange, name: string): Check {
  const off: string[] = [];
  for (const r of REGIONS) {
    const idx = m.bandCenters.flatMap((f, i) => (f >= r.lo && f < r.hi ? [i] : []));
    const above = mean(idx.map((i) => m.mid[i] - s.p75[i]));
    const below = mean(idx.map((i) => s.p25[i] - m.mid[i]));
    if (above > TONE_MARGIN_DB) off.push(`${lower(r.name)} ${num(above)} dB above`);
    else if (below > TONE_MARGIN_DB) off.push(`${lower(r.name)} ${num(below)} dB below`);
  }
  if (off.length === 0) {
    return {
      status: "good",
      title: "Tonal balance",
      text: `Within the usual range for released ${name} music from bass to air.`,
    };
  }
  const list = off.join(", ");
  return {
    status: "note",
    title: "Tonal balance",
    text: `Compared with the middle half of released ${name} music: ${list}. Not wrong in itself, but worth a listen next to a reference.`,
  };
}

/** Every check, in the order the page shows them, for comparing with `style`. */
export function checks(m: Inspection, style: StyleIndex): Check[] {
  const s = m.styles[style];
  const name = styleName(style);
  return [loudness(m, s, name), peaks(m), dynamics(m, s, name), mono(m), tone(m, s, name)];
}

/** One line for the whole track: what most needs doing. */
export function verdict(list: Check[]): string {
  const fixes = list.filter((c) => c.status === "fix").length;
  const notes = list.filter((c) => c.status === "note").length;
  if (fixes) return `${fixes} thing${fixes === 1 ? "" : "s"} to fix before release`;
  if (notes) return `Ready to release, with ${notes} thing${notes === 1 ? "" : "s"} worth a look`;
  return "Ready to release";
}
