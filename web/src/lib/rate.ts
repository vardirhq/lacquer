/**
 * Reads a file's sample rate from its header, so it can be decoded at that
 * rate. Browsers otherwise resample every file to the audio device's rate
 * (often 48 kHz), which changes a 44.1 kHz mix before Lacquer hears it.
 * Covers the formats the page offers: WAV, FLAC and MP3.
 */

/** Rates outside this range are treated as a misread header. */
const PLAUSIBLE_HZ = [8_000, 384_000] as const;
/** How far into an MP3 (after any ID3 tag) to look for the first frame. */
const MP3_SEARCH_BYTES = 64 * 1024;
/** Frames that must follow on from each other before an MP3 rate is trusted. */
const MP3_FRAMES_IN_A_ROW = 4;

const tag = (v: DataView, o: number, n = 4) =>
  String.fromCharCode(...Array.from({ length: n }, (_, i) => v.getUint8(o + i)));

function wavRate(v: DataView): number | undefined {
  if (v.byteLength < 28 || tag(v, 0) !== "RIFF" || tag(v, 8) !== "WAVE") return undefined;
  let o = 12;
  while (o + 8 <= v.byteLength) {
    const size = v.getUint32(o + 4, true);
    if (tag(v, o) === "fmt ") return o + 16 <= v.byteLength ? v.getUint32(o + 12, true) : undefined;
    o += 8 + size + (size % 2);
  }
  return undefined;
}

/** Size of an ID3v2 tag at `o` (some files carry one before FLAC or MP3 data), or 0. */
function id3Size(v: DataView, o: number): number {
  if (o + 10 > v.byteLength || tag(v, o, 3) !== "ID3") return 0;
  const syncsafe = (v.getUint8(o + 6) << 21) | (v.getUint8(o + 7) << 14) | (v.getUint8(o + 8) << 7) | v.getUint8(o + 9);
  const footer = v.getUint8(o + 5) & 0x10 ? 10 : 0;
  return 10 + syncsafe + footer;
}

/** FLAC: the sample rate is 20 bits into STREAMINFO, the first metadata block. */
function flacRate(v: DataView, start: number): number | undefined {
  const o = start + 8; // "fLaC" and the block header
  if (o + 13 > v.byteLength || tag(v, start) !== "fLaC" || (v.getUint8(start + 4) & 0x7f) !== 0) return undefined;
  const rate = (v.getUint8(o + 10) << 12) | (v.getUint8(o + 11) << 4) | (v.getUint8(o + 12) >> 4);
  return rate > 0 ? rate : undefined;
}

/** Bitrates in kbit/s by index, for MPEG-1 and MPEG-2/2.5 Layer III. */
const MP3_KBPS = [
  [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
];
/** Sample rates for MPEG-1; MPEG-2 halves them and MPEG-2.5 quarters them. */
const MP3_RATES = [44_100, 48_000, 32_000];

interface Frame {
  rate: number;
  length: number;
}

/** A Layer III frame header at `o`, or undefined if the bytes there aren't one. */
function mp3Frame(v: DataView, o: number): Frame | undefined {
  if (o + 4 > v.byteLength || v.getUint8(o) !== 0xff) return undefined;
  const b1 = v.getUint8(o + 1);
  const b2 = v.getUint8(o + 2);
  const version = (b1 >> 3) & 3; // 3 = MPEG-1, 2 = MPEG-2, 0 = MPEG-2.5
  const bitrateIndex = b2 >> 4;
  const rateIndex = (b2 >> 2) & 3;
  if ((b1 & 0xe0) !== 0xe0 || version === 1 || ((b1 >> 1) & 3) !== 1) return undefined;
  if (bitrateIndex === 0 || bitrateIndex === 15 || rateIndex === 3) return undefined;
  const mpeg1 = version === 3;
  const rate = MP3_RATES[rateIndex] / (mpeg1 ? 1 : version === 2 ? 2 : 4);
  const bitrate = MP3_KBPS[mpeg1 ? 0 : 1][bitrateIndex] * 1000;
  const length = Math.floor(((mpeg1 ? 144 : 72) * bitrate) / rate) + ((b2 >> 1) & 1);
  return { rate, length };
}

/**
 * MP3: the rate is in each frame header. A frame is only trusted when the
 * frames after it follow on exactly, at the same rate, so stray 0xFF bytes
 * in a tag or in cover art can't pass for one.
 */
function mp3Rate(v: DataView, start: number): number | undefined {
  const end = Math.min(v.byteLength, start + MP3_SEARCH_BYTES);
  const chained = (o: number, rate: number) => {
    for (let k = 0; k < MP3_FRAMES_IN_A_ROW; k++) {
      const frame = mp3Frame(v, o);
      if (frame?.rate !== rate) return false;
      o += frame.length;
    }
    return true;
  };
  for (let o = start; o < end; o++) {
    const frame = mp3Frame(v, o);
    if (frame && chained(o, frame.rate)) return frame.rate;
  }
  return undefined;
}

/** The sample rate in a WAV, FLAC or MP3 file's header, if it can be read. */
export function fileSampleRate(bytes: ArrayBuffer): number | undefined {
  const v = new DataView(bytes);
  const start = id3Size(v, 0);
  const rate = wavRate(v) ?? flacRate(v, start) ?? mp3Rate(v, start);
  return rate !== undefined && rate >= PLAUSIBLE_HZ[0] && rate <= PLAUSIBLE_HZ[1] ? rate : undefined;
}
