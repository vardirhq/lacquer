/**
 * Source audio in memory: decoded buffers for playback and peak envelopes for
 * drawing waveforms, kept per source id.
 */

import { fileSampleRate } from "../lib/rate";
import { newId, type Source } from "./model";

/** Waveform resolution: peaks per second of audio. */
export const PEAKS_PER_SECOND = 100;

export interface Loaded {
  buffer: AudioBuffer;
  /** The loudest sample (either channel) in each 1/PEAKS_PER_SECOND s, 0–1. */
  peaks: Float32Array;
}

const loaded = new Map<string, Loaded>();

export const sourceAudio = (id: string) => loaded.get(id);

export function forgetSource(id: string): void {
  loaded.delete(id);
}

function peaksOf(buffer: AudioBuffer): Float32Array {
  const per = Math.max(1, Math.round(buffer.sampleRate / PEAKS_PER_SECOND));
  const out = new Float32Array(Math.ceil(buffer.length / per));
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const x = buffer.getChannelData(c);
    for (let b = 0; b < out.length; b++) {
      let peak = out[b];
      const end = Math.min(x.length, (b + 1) * per);
      for (let i = b * per; i < end; i++) peak = Math.max(peak, Math.abs(x[i]));
      out[b] = Math.min(1, peak);
    }
  }
  return out;
}

/** Keeps audio made in the page (a recorded take) under `id`. */
export function addSource(id: string, buffer: AudioBuffer): void {
  loaded.set(id, { buffer, peaks: peaksOf(buffer) });
}

/** Decodes `file` and keeps it under `id` (a new id unless given). */
export async function loadSource(file: Blob, name: string, id: string = newId()): Promise<Source> {
  // Decoded at the file's own rate where the header gives it; the browser resamples on playback.
  const bytes = await file.arrayBuffer();
  const ctx = new OfflineAudioContext(1, 1, fileSampleRate(bytes) ?? 48_000);
  const buffer = await ctx.decodeAudioData(bytes);
  loaded.set(id, { buffer, peaks: peaksOf(buffer) });
  return { id, name, duration: buffer.duration, sampleRate: buffer.sampleRate, channels: buffer.numberOfChannels };
}

/** Release audio held for undo when switching projects, keeping any shared decoded files. */
export function retainSources(ids: Set<string>): void {
  for (const id of loaded.keys()) if (!ids.has(id)) forgetSource(id);
}

/** Megabytes of decoded audio held in memory. */
export function memoryMb(): number {
  let bytes = 0;
  for (const { buffer } of loaded.values()) bytes += buffer.length * buffer.numberOfChannels * 4;
  return bytes / 1_048_576;
}
