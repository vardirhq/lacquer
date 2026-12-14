/**
 * Splits a song into stems (drums, bass, other, vocals; or six, with guitar
 * and piano) in a Web Worker, with the Demucs models in stems/. The worker brings the song to the model's
 * 44.1 kHz, and the stems back to the song's own rate, and finds the song's
 * beat grid for Studio. One job at a time: a new one stops the last. The
 * screen is kept on while it runs, and finished segments are kept so a
 * stopped split can carry on (stems/resume.ts).
 */

import type { Stereo } from "../lib/audio";
import { keepAwake } from "../lib/awake";
import type { Backend, StemMode } from "../stems/model";

/** The model's sample rate. */
export const STEMS_RATE = 44_100;

export interface StemsRequest {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  mode: StemMode;
  /** Absolute URL of the folder holding the model. */
  base: string;
  /** The song, to list the split as unfinished if it stops. */
  song?: SongFile;
}

/** The song being split: its name, and its file when the page can open it again to carry on. */
export interface SongFile {
  name: string;
  file?: File;
}

export type StemsProgress =
  /** Downloading model `part` of `parts`. */
  | { kind: "download"; loaded: number; total: number; part: number; parts: number }
  /** `resumed` of the `done` steps came from segments kept by an earlier, unfinished split. */
  | { kind: "separating"; done: number; total: number; resumed: number; backend: Backend; threads: number }
  /** Bringing the stems back to the song's rate. */
  | { kind: "finishing" };

/** A steady tempo and where the first whole bar starts. */
export interface BeatGrid {
  bpm: number;
  /** Seconds from the start of the song, under one bar. */
  downbeat: number;
  /** How steady the beat is: the share of onsets on it, 0–1. */
  steadiness: number;
}

export interface Stems {
  sources: string[];
  /** `stems[source][channel]` at the song's rate, the song's length. */
  stems: Float32Array[][];
  sampleRate: number;
  /** The song's beat grid, if it has a steady beat. */
  grid?: BeatGrid;
  backend: Backend;
  /** CPU threads used; 0 on the graphics card. */
  threads: number;
  /** How long separating took, after the model loaded. */
  seconds: number;
}

export type StemsReply = StemsProgress | ({ kind: "done" } & Stems) | { kind: "error"; message: string };

let worker: Worker | undefined;
let release: (() => void) | undefined;

/** Said when the browser stops the worker without saying why: nearly always memory. */
export const STOPPED =
  "The browser stopped the split, most likely because it ran out of memory. Try a shorter song, or close other tabs.";

/** Stops the job that is running, if any. */
export function stopStems(): void {
  worker?.terminate();
  worker = undefined;
  release?.();
  release = undefined;
}

/** Splits `audio` into stems. The audio is copied, not moved. */
export async function splitStems(
  audio: Stereo,
  mode: StemMode,
  onProgress?: (p: StemsProgress) => void,
  song?: SongFile,
): Promise<Stems> {
  stopStems();
  const w = new Worker(new URL("./stems-worker.ts", import.meta.url), { type: "module" });
  worker = w;
  const awake = keepAwake();
  release = awake;
  const request: StemsRequest = {
    left: audio.left.slice(),
    right: audio.right.slice(),
    sampleRate: audio.sampleRate,
    mode,
    base: new URL(`${import.meta.env.BASE_URL}stems/`, location.href).href,
    song,
  };
  return new Promise((resolve, reject) => {
    w.addEventListener("message", (e: MessageEvent<StemsReply>) => {
      const msg = e.data;
      if (msg.kind === "download" || msg.kind === "separating" || msg.kind === "finishing") return onProgress?.(msg);
      w.terminate();
      awake();
      if (worker === w) worker = undefined;
      if (msg.kind === "error") reject(new Error(msg.message));
      else
        resolve({
          sources: msg.sources,
          stems: msg.stems,
          sampleRate: msg.sampleRate,
          grid: msg.grid,
          backend: msg.backend,
          threads: msg.threads,
          seconds: msg.seconds,
        });
    });
    // A worker the browser stops for lack of memory ends with an error and no message.
    w.addEventListener("error", (e) => (awake(), reject(new Error(e.message || STOPPED))));
    w.postMessage(request, [request.left.buffer, request.right.buffer]);
  });
}
