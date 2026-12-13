/**
 * Writing audio files for Convert: float samples to integers (with TPDF dither
 * at 16 bits, see `tpdf` in audio.ts), and WAV files of 1 or 2 channels at
 * 16 or 24 bits, or 32-bit float.
 */

import { tpdf } from "./audio";

export type SampleFormat = "16" | "24" | "32f";

/** Seed for the dither noise, so the same file converts to the same bytes. */
const SEED = 0x5eed;

/**
 * How decoders turn 16-bit samples into floats: dividing by 32768, or (as
 * Chromium does) positive samples by 32767 and negative ones by 32768.
 */
const MAPPINGS = [(v: number) => v * 32768, (v: number) => (v > 0 ? v * 32767 : v * 32768)];
/** How far from a whole step a sample may sit and still count as 16-bit (float rounding). */
const ON_STEP = 1e-3;

const on = (m: (v: number) => number) => (v: number) => Math.abs(m(v) - Math.round(m(v))) < ON_STEP;

/** The mapping back to 16-bit steps, if every sample is on one (a 16-bit file, not resampled). */
function sixteenBit(channels: Float32Array[]): ((v: number) => number) | undefined {
  return MAPPINGS.find((m) => channels.every((c) => c.every(on(m))));
}

/**
 * Float samples (−1 to 1) as integers of `bits` bits, clamped to full scale.
 * A 16-bit source comes back as its own samples exactly (shifted up for 24
 * bits), with no dither, so converting it loses nothing. Anything else gets
 * TPDF dither at 16 bits.
 */
export function toInts(channels: Float32Array[], bits: 16 | 24): Int32Array[] {
  const exact = sixteenBit(channels);
  if (exact) return channels.map((c) => Int32Array.from(c, (v) => Math.round(exact(v)) * 2 ** (bits - 16)));
  const scale = 2 ** (bits - 1);
  const noise = bits === 16 ? tpdf(SEED) : () => 0;
  const out = channels.map((c) => new Int32Array(c.length));
  for (let i = 0; i < (channels[0]?.length ?? 0); i++) {
    for (let ch = 0; ch < channels.length; ch++) {
      out[ch][i] = Math.max(-scale, Math.min(scale - 1, Math.round(channels[ch][i] * scale + noise())));
    }
  }
  return out;
}

/** The RIFF header and format chunk. Float files carry the longer format chunk and a fact chunk, as the spec asks. */
function header(v: DataView, channels: number, rate: number, format: SampleFormat, dataSize: number): number {
  const float = format === "32f";
  const bytes = float ? 4 : Number(format) / 8;
  const frames = dataSize / (channels * bytes);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  const fmtSize = float ? 18 : 16;
  const head = 12 + 8 + fmtSize + (float ? 12 : 0) + 8;
  str(0, "RIFF");
  v.setUint32(4, head - 8 + dataSize, true);
  str(8, "WAVE");
  str(12, "fmt ");
  v.setUint32(16, fmtSize, true);
  v.setUint16(20, float ? 3 : 1, true);
  v.setUint16(22, channels, true);
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * channels * bytes, true);
  v.setUint16(32, channels * bytes, true);
  v.setUint16(34, bytes * 8, true);
  let o = 36;
  if (float) {
    v.setUint16(36, 0, true);
    str(38, "fact");
    v.setUint32(42, 4, true);
    v.setUint32(46, frames, true);
    o = 50;
  }
  str(o, "data");
  v.setUint32(o + 4, dataSize, true);
  return o + 8;
}

/** A WAV file of `channels` (1 or 2) at `rate`, in `format`. */
export function wavBytes(channels: Float32Array[], rate: number, format: SampleFormat): ArrayBuffer {
  const frames = channels[0]?.length ?? 0;
  const bytes = format === "32f" ? 4 : Number(format) / 8;
  const dataSize = frames * channels.length * bytes;
  const buf = new ArrayBuffer((format === "32f" ? 58 : 44) + dataSize);
  const v = new DataView(buf);
  let o = header(v, channels.length, rate, format, dataSize);
  if (format === "32f") {
    for (let i = 0; i < frames; i++) {
      for (const c of channels) {
        v.setFloat32(o, c[i], true);
        o += 4;
      }
    }
  } else {
    const ints = toInts(channels, Number(format) as 16 | 24);
    for (let i = 0; i < frames; i++) {
      for (const c of ints) for (let b = 0; b < bytes; b++) v.setUint8(o++, (c[i] >> (8 * b)) & 0xff);
    }
  }
  return buf;
}
