/** The Analyzer's measurements, made in a Web Worker. One job at a time. */

import type { Stereo } from "../lib/audio";
import type { Measured, StyleIndex } from "./protocol";

/** What released music in one style measures like (see engine/src/targets.rs). */
export interface StyleRange {
  /** Releases measured. */
  tracks: number;
  /** 10th, 50th and 90th percentiles. */
  lufs: number[];
  plr: number[];
  width: number[];
  /** Tonal balance per band, levelled like `Inspection.mid`. */
  median: number[];
  p25: number[];
  p75: number[];
}

export interface Inspection {
  loudness: Measured;
  plrDb: number;
  crestDb: number;
  widthDb: number;
  bassWidthDb: number;
  /** How much quieter the track is in mono, in LU. */
  monoLossDb: number;
  correlation: number;
  clippedRuns: number;
  tempoBpm: number;
  pulse: number;
  style: StyleIndex;
  genre?: string;
  /** Levelled mid level per band, and side minus mid per band, in dB. */
  mid: number[];
  side: number[];
  bandCenters: number[];
  /** By style index. */
  styles: StyleRange[];
}

export type InspectReply = { inspection: Inspection } | { error: string };

let worker: Worker | undefined;

/** Measures `audio`, stopping any measurement still running. The audio is copied, not moved. */
export function inspectAudio(audio: Stereo): Promise<Inspection> {
  worker?.terminate();
  const w = new Worker(new URL("./inspect-worker.ts", import.meta.url), { type: "module" });
  worker = w;
  const left = audio.left.slice();
  const right = audio.right.slice();
  return new Promise((resolve, reject) => {
    w.addEventListener("message", (e: MessageEvent<InspectReply>) => {
      w.terminate();
      if (worker === w) worker = undefined;
      if ("error" in e.data) reject(new Error(e.data.error));
      else resolve(e.data.inspection);
    });
    w.addEventListener("error", (e) => reject(new Error(e.message || "The engine stopped.")));
    w.postMessage({ left, right, sampleRate: audio.sampleRate }, [left.buffer, right.buffer]);
  });
}
