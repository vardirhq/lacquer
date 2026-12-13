/** Convert's tracks and settings, and the plain-language lines that describe them. */

import type { ConvertSettings } from "../../engine/convert";
import { khz, time } from "../../lib/format";

export interface Source {
  rate: number;
  channels: number;
  seconds: number;
  /** The rate was read from the file, not guessed. */
  nativeRate: boolean;
}

export interface Track {
  file: File;
  source?: Source;
  out?: Blob;
  error?: string;
  busy?: boolean;
}

/** A sample rate to convert to, or the file's own. */
export type RateChoice = number | "keep";

export interface Choices {
  container: ConvertSettings["container"];
  format: ConvertSettings["format"];
  rate: RateChoice;
}

export const outRate = (c: Choices, s: Source) => (c.rate === "keep" ? s.rate : c.rate);

const FORMAT_NAMES = { "16": "16-bit", "24": "24-bit", "32f": "32-bit float" };
const LOSSY = /\.(mp3|m4a|aac|ogg|opus)$/i;

export const mb = (bytes: number) => `${(bytes / 1e6).toFixed(1)} MB`;

/** The new file's name: the old one with the new extension. */
export const outName = (t: Track, c: Choices) => `${t.file.name.replace(/\.[^.]+$/, "")}.${c.container}`;

/** What the file is, in a few words. */
export function sourceText(t: Track): string {
  if (t.error) return t.error;
  if (!t.source) return t.busy ? "Reading…" : "Waiting";
  const s = t.source;
  const rate = s.nativeRate ? khz(s.rate) : `${khz(s.rate)} (couldn't read its rate)`;
  return `${rate} · ${s.channels === 1 ? "mono" : "stereo"} · ${time(s.seconds)} · ${mb(t.file.size)}`;
}

/** What it became. */
export function outText(t: Track, c: Choices): string {
  if (!t.out || !t.source) return t.busy && t.source ? "Converting…" : "";
  return `Now ${c.container.toUpperCase()}, ${FORMAT_NAMES[c.format]}, ${khz(outRate(c, t.source))} · ${mb(t.out.size)}`;
}

/** Notes on what the chosen settings will do to these tracks. */
export function notes(tracks: Track[], c: Choices): string {
  const ready = tracks.filter((t) => t.source);
  const parts: string[] = [];
  if (c.format === "16") {
    parts.push(
      "16-bit sources keep their exact samples. Anything finer gets TPDF dither: a steady hiss 96 dB down, so fades don't distort.",
    );
  }
  const changed = ready.filter((t) => outRate(c, t.source!) !== t.source!.rate).length;
  if (changed)
    parts.push(
      `${changed} of ${ready.length} will be resampled, with a filter that keeps up to 97% of the lower rate's highest frequency.`,
    );
  const up = ready.some((t) => outRate(c, t.source!) > t.source!.rate);
  if (up || c.format === "32f")
    parts.push("A higher rate or more bits holds the same sound in a bigger file; it adds no detail.");
  if (ready.some((t) => LOSSY.test(t.file.name)))
    parts.push("MP3 and AAC files stay as they sound: what they left out can't come back.");
  if (c.container === "flac") parts.push("FLAC is lossless, about half the size of WAV.");
  return parts.join(" ");
}
