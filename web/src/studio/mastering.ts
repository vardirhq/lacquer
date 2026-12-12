/**
 * Masters Studio's rendered mix with the engine, in a Web Worker, as the
 * Master page does: auto mode listens first and picks the settings, or the
 * settings are given (another style). One job at a time.
 */

import type { FromWorker, Listening, Report, Settings, ToWorker } from "../engine/protocol";
import type { Stereo } from "../lib/audio";

export interface Mastered {
  left: Float32Array;
  right: Float32Array;
  report: Report;
  settings: Settings;
}

let worker: Worker | undefined;

export function stopMastering(): void {
  worker?.terminate();
  worker = undefined;
}

/**
 * Masters `mix`. Without `settings`, listens first and reports what it heard
 * through `onListened`. `onProgress` gets a line to show while it works.
 */
export function masterMix(
  mix: Stereo,
  settings: Settings | undefined,
  onProgress: (text: string) => void,
  onListened: (l: Listening) => void = () => {},
): Promise<Mastered> {
  stopMastering();
  const w = new Worker(new URL("../engine/worker.ts", import.meta.url), { type: "module" });
  worker = w;
  const job: ToWorker = {
    left: mix.left.slice(),
    right: mix.right.slice(),
    sampleRate: mix.sampleRate,
    auto: !settings,
    settings: settings!,
  };
  let passes = 1;
  return new Promise((resolve, reject) => {
    w.addEventListener("message", (e: MessageEvent<FromWorker>) => {
      const m = e.data;
      if (m.type === "error") reject(new Error(m.message));
      if (m.type === "measured") passes = m.maxPasses;
      if (m.type === "listened") onListened(m.listening);
      if (m.type === "measured") onProgress("Listening to the mix…");
      if (m.type === "pass") onProgress(`Mastering: pass ${m.pass} of up to ${passes}…`);
      if (m.type === "done") resolve({ left: m.left, right: m.right, report: m.report, settings: m.settings });
      if (m.type === "done" || m.type === "error") stopMastering();
    });
    w.addEventListener("error", (e) => {
      stopMastering();
      reject(new Error(e.message || "the engine stopped unexpectedly"));
    });
    w.postMessage(job, [job.left.buffer, job.right.buffer]);
  });
}
