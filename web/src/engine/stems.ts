/**
 * Splits a song into stems (drums, bass, other, vocals) in a Web Worker, with
 * the Demucs model in stems/. The song is brought to the model's 44.1 kHz
 * first. One job at a time: a new one stops the last.
 */

import type { Stereo } from "../lib/audio";
import type { Backend } from "../stems/model";

/** The model's sample rate. */
export const STEMS_RATE = 44_100;

export interface StemsRequest {
  left: Float32Array;
  right: Float32Array;
  /** Absolute URL of the folder holding the model. */
  base: string;
}

export type StemsProgress =
  | { kind: "download"; loaded: number; total: number }
  | { kind: "separating"; done: number; total: number; backend: Backend; threads: number };

export interface Stems {
  sources: string[];
  /** `stems[source][channel]` at {@link STEMS_RATE}. */
  stems: Float32Array[][];
  backend: Backend;
  /** CPU threads used; 0 on the graphics card. */
  threads: number;
  /** How long separating took, after the model loaded. */
  seconds: number;
}

export type StemsReply = StemsProgress | ({ kind: "done" } & Stems) | { kind: "error"; message: string };

let worker: Worker | undefined;

/** Said when the browser stops the worker without saying why: nearly always memory. */
export const STOPPED =
  "The browser stopped the split, most likely because it ran out of memory. Try a shorter song, or close other tabs.";

/** `audio` at the model's rate: the same arrays when it already is, else resampled by the browser. */
export async function atStemsRate(audio: Stereo): Promise<Stereo> {
  if (audio.sampleRate === STEMS_RATE) return audio;
  const length = Math.ceil((audio.left.length * STEMS_RATE) / audio.sampleRate);
  const ctx = new OfflineAudioContext(2, length, STEMS_RATE);
  const buffer = ctx.createBuffer(2, audio.left.length, audio.sampleRate);
  buffer.getChannelData(0).set(audio.left);
  buffer.getChannelData(1).set(audio.right);
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.connect(ctx.destination);
  source.start();
  const out = await ctx.startRendering();
  return { left: out.getChannelData(0), right: out.getChannelData(1), sampleRate: STEMS_RATE };
}

/** Stops the job that is running, if any. */
export function stopStems(): void {
  worker?.terminate();
  worker = undefined;
}

/** Splits `audio` into stems. The audio is copied, not moved. */
export async function splitStems(audio: Stereo, onProgress?: (p: StemsProgress) => void): Promise<Stems> {
  stopStems();
  const at = await atStemsRate(audio);
  const w = new Worker(new URL("./stems-worker.ts", import.meta.url), { type: "module" });
  worker = w;
  const request: StemsRequest = {
    left: at.left.slice(),
    right: at.right.slice(),
    base: new URL(`${import.meta.env.BASE_URL}stems/`, location.href).href,
  };
  return new Promise((resolve, reject) => {
    w.addEventListener("message", (e: MessageEvent<StemsReply>) => {
      const msg = e.data;
      if (msg.kind === "download" || msg.kind === "separating") return onProgress?.(msg);
      w.terminate();
      if (worker === w) worker = undefined;
      if (msg.kind === "error") reject(new Error(msg.message));
      else
        resolve({
          sources: msg.sources,
          stems: msg.stems,
          backend: msg.backend,
          threads: msg.threads,
          seconds: msg.seconds,
        });
    });
    // A worker the browser stops for lack of memory ends with an error and no message.
    w.addEventListener("error", (e) => reject(new Error(e.message || STOPPED)));
    w.postMessage(request, [request.left.buffer, request.right.buffer]);
  });
}
