/** Decoding, WAV export and A/B playback. */

import { fileSampleRate } from "./rate";

export interface Stereo {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
}

export interface Decoded extends Stereo {
  channels: number;
  /** SHA-256 of the source file, when requested for Master. */
  sourceId?: string;
  /** False when the browser resampled the file to another rate. */
  nativeRate: boolean;
}

/** Read before decodeAudioData takes ownership of the bytes. */
async function fingerprint(bytes: ArrayBuffer): Promise<string | undefined> {
  try {
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest), (x) => x.toString(16).padStart(2, "0")).join("");
  } catch {
    // A missing digest only disables song-specific versions.
    return undefined;
  }
}

export async function decode(file: File, identify = false): Promise<Decoded> {
  const bytes = await file.arrayBuffer();
  const sourceId = identify && crypto.subtle ? await fingerprint(bytes) : undefined;
  const rate = fileSampleRate(bytes);
  const ctx = new OfflineAudioContext(2, 1, rate ?? 48_000);
  const buf = await ctx.decodeAudioData(bytes);
  const left = buf.getChannelData(0).slice();
  const right = buf.numberOfChannels > 1 ? buf.getChannelData(1).slice() : left.slice();
  return {
    left,
    right,
    sourceId,
    sampleRate: buf.sampleRate,
    channels: buf.numberOfChannels,
    nativeRate: rate !== undefined,
  };
}

/**
 * Level per bar, 0–1, for drawing a waveform. Uses RMS (average energy)
 * rather than the peak, so the shape of the music and the effect of
 * mastering stay visible even when every bar contains a drum hit.
 */
export function levels({ left, right }: Stereo, bars: number): number[] {
  const out: number[] = [];
  const per = Math.max(1, Math.floor(left.length / bars));
  for (let b = 0; b < bars; b++) {
    let sum = 0;
    const start = b * per;
    const end = Math.min(left.length, start + per);
    for (let i = start; i < end; i++) sum += left[i] * left[i] + right[i] * right[i];
    const rms = Math.sqrt(sum / (2 * Math.max(1, end - start)));
    // A full-scale sine has an RMS of 0.707; scale so loud masters nearly fill the height.
    out.push(Math.min(1, rms * 2));
  }
  return out;
}

export type BitDepth = 16 | 24;

/**
 * Dither for 16-bit export: TPDF (triangular) noise of ±1 step, the sum of
 * two uniform random values. It turns the rounding error into a steady,
 * very quiet hiss instead of distortion that follows the music, which is
 * audible on fades and quiet passages at 16 bits. 24-bit steps are already
 * far below hearing, so 24-bit export is rounded without it.
 */
export function tpdf(seed: number): () => number {
  let x = seed >>> 0 || 1;
  const uniform = () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0) / 4_294_967_296;
  };
  return () => uniform() - uniform();
}

/** PCM WAV at 24 bits, or 16 bits with TPDF dither. */
export function encodeWav({ left, right, sampleRate }: Stereo, bits: BitDepth = 24): Blob {
  const frames = left.length;
  const bytesPerSample = bits / 8;
  const dataSize = frames * 2 * bytesPerSample;
  const buf = new ArrayBuffer(44 + dataSize);
  const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF");
  v.setUint32(4, 36 + dataSize, true);
  str(8, "WAVE");
  str(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 2, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2 * bytesPerSample, true);
  v.setUint16(32, 2 * bytesPerSample, true);
  v.setUint16(34, bits, true);
  str(36, "data");
  v.setUint32(40, dataSize, true);
  const max = 2 ** (bits - 1) - 1;
  const noise = bits === 16 ? tpdf(0x5eed) : () => 0;
  let o = 44;
  for (let i = 0; i < frames; i++) {
    for (const ch of [left, right]) {
      const n = Math.max(-max - 1, Math.min(max, Math.round(ch[i] * max + noise())));
      for (let b = 0; b < bytesPerSample; b++) v.setUint8(o + b, (n >> (8 * b)) & 0xff);
      o += bytesPerSample;
    }
  }
  return new Blob([buf], { type: "audio/wav" });
}

export type Version = "original" | "master";

/** Plays one of two versions and switches between them at the same position. */
export class Player {
  private ctx: AudioContext | undefined;
  private buffers = new Map<Version, AudioBuffer>();
  private gains = new Map<Version, number>([
    ["original", 1],
    ["master", 1],
  ]);
  private source: AudioBufferSourceNode | undefined;
  private gainNode: GainNode | undefined;
  private startedAt = 0;
  private offset = 0;
  current: Version = "master";
  onEnded: () => void = () => {};

  get playing(): boolean {
    return this.source !== undefined;
  }

  get duration(): number {
    return this.buffers.get(this.current)?.duration ?? 0;
  }

  /** Current playback position in seconds. */
  get position(): number {
    if (this.source && this.ctx) return Math.min(this.duration, this.ctx.currentTime - this.startedAt);
    return this.offset;
  }

  seek(seconds: number): void {
    const wasPlaying = this.playing;
    this.pause();
    this.offset = Math.max(0, Math.min(seconds, this.duration));
    if (wasPlaying) this.play();
  }

  load(version: Version, audio: Stereo): void {
    this.ctx ??= new AudioContext();
    const b = this.ctx.createBuffer(2, audio.left.length, audio.sampleRate);
    b.copyToChannel(audio.left as Float32Array<ArrayBuffer>, 0);
    b.copyToChannel(audio.right as Float32Array<ArrayBuffer>, 1);
    this.buffers.set(version, b);
  }

  /** Swaps in new audio for a version, keeping the playback position. */
  replace(version: Version, audio: Stereo): void {
    const live = this.playing && this.current === version;
    if (live) this.pause();
    this.load(version, audio);
    if (live) this.play();
  }

  setGainDb(version: Version, db: number): void {
    this.gains.set(version, 10 ** (db / 20));
    if (this.gainNode && this.current === version) this.gainNode.gain.value = this.gains.get(version)!;
  }

  play(): void {
    const ctx = this.ctx;
    const buffer = this.buffers.get(this.current);
    if (!ctx || !buffer) return;
    void ctx.resume();
    if (this.offset >= buffer.duration) this.offset = 0;
    const src = ctx.createBufferSource();
    const gain = ctx.createGain();
    gain.gain.value = this.gains.get(this.current)!;
    src.buffer = buffer;
    src.connect(gain).connect(ctx.destination);
    src.addEventListener("ended", () => {
      if (this.source !== src) return;
      this.source = undefined;
      this.offset = 0;
      this.onEnded();
    });
    src.start(0, this.offset);
    this.startedAt = ctx.currentTime - this.offset;
    this.source = src;
    this.gainNode = gain;
  }

  pause(): void {
    if (!this.source || !this.ctx) return;
    this.offset = this.ctx.currentTime - this.startedAt;
    const src = this.source;
    this.source = undefined;
    src.stop();
  }

  switchTo(version: Version): void {
    if (version === this.current) return;
    const wasPlaying = this.playing;
    this.pause();
    this.current = version;
    if (wasPlaying) this.play();
  }

  reset(): void {
    this.pause();
    this.buffers.clear();
    this.offset = 0;
  }
}
