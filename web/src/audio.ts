/** Decoding, WAV export and A/B playback. */

export interface Stereo {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
}

/**
 * Reads the sample rate from a WAV header, so the file can be decoded at its
 * own rate. Browsers otherwise resample to the audio device's rate.
 */
function wavSampleRate(bytes: ArrayBuffer): number | undefined {
  const v = new DataView(bytes);
  if (bytes.byteLength < 28) return undefined;
  const tag = (o: number) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
  if (tag(0) !== "RIFF" || tag(8) !== "WAVE") return undefined;
  let o = 12;
  while (o + 8 <= bytes.byteLength) {
    const size = v.getUint32(o + 4, true);
    if (tag(o) === "fmt ") return v.getUint32(o + 12, true);
    o += 8 + size + (size % 2);
  }
  return undefined;
}

export async function decode(file: File): Promise<Stereo> {
  const bytes = await file.arrayBuffer();
  const rate = wavSampleRate(bytes);
  const ctx = new OfflineAudioContext(2, 1, rate ?? 48_000);
  const buf = await ctx.decodeAudioData(bytes);
  const left = buf.getChannelData(0).slice();
  const right = buf.numberOfChannels > 1 ? buf.getChannelData(1).slice() : left.slice();
  return { left, right, sampleRate: buf.sampleRate };
}

/** 24-bit PCM WAV. */
export function encodeWav({ left, right, sampleRate }: Stereo): Blob {
  const frames = left.length;
  const bytesPerSample = 3;
  const dataSize = frames * 2 * bytesPerSample;
  const buf = new ArrayBuffer(44 + dataSize);
  const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF"); v.setUint32(4, 36 + dataSize, true); str(8, "WAVE");
  str(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2 * bytesPerSample, true);
  v.setUint16(32, 2 * bytesPerSample, true); v.setUint16(34, 24, true);
  str(36, "data"); v.setUint32(40, dataSize, true);
  let o = 44;
  for (let i = 0; i < frames; i++) {
    for (const ch of [left, right]) {
      const s = Math.max(-1, Math.min(1, ch[i]));
      const n = Math.round(s * 8_388_607);
      v.setUint8(o, n & 0xff); v.setUint8(o + 1, (n >> 8) & 0xff); v.setUint8(o + 2, (n >> 16) & 0xff);
      o += 3;
    }
  }
  return new Blob([buf], { type: "audio/wav" });
}

export type Version = "original" | "master";

/** Plays one of two versions and switches between them at the same position. */
export class Player {
  private ctx: AudioContext | undefined;
  private buffers = new Map<Version, AudioBuffer>();
  private gains = new Map<Version, number>([["original", 1], ["master", 1]]);
  private source: AudioBufferSourceNode | undefined;
  private gainNode: GainNode | undefined;
  private startedAt = 0;
  private offset = 0;
  current: Version = "master";
  onEnded: () => void = () => {};

  get playing(): boolean {
    return this.source !== undefined;
  }

  load(version: Version, audio: Stereo): void {
    this.ctx ??= new AudioContext();
    const b = this.ctx.createBuffer(2, audio.left.length, audio.sampleRate);
    b.copyToChannel(audio.left as Float32Array<ArrayBuffer>, 0);
    b.copyToChannel(audio.right as Float32Array<ArrayBuffer>, 1);
    this.buffers.set(version, b);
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
    src.onended = () => {
      if (this.source === src) {
        this.source = undefined;
        this.offset = 0;
        this.onEnded();
      }
    };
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
    this.offset = 0;
  }
}
