/** Starts and stops engine jobs in a Web Worker. One job runs at a time. */

import { app } from "../state";
import type { FromWorker, Settings, ToWorker } from "./protocol";

type Progress = Exclude<FromWorker, { type: "error" }>;

let worker: Worker | undefined;

/** Stops the running job, if any. Its messages are dropped. */
export function stopWorker(): void {
  worker?.terminate();
  worker = undefined;
}

/**
 * Masters the current file, replacing any job already running. With `auto`
 * the worker listens first and picks the settings; otherwise it uses `s`.
 */
export function runWorker(auto: boolean, s: Settings, on: (msg: Progress) => void, onFail: (message: string) => void) {
  stopWorker();
  const w = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  worker = w;
  const fail = (message: string) => {
    stopWorker();
    onFail(message);
  };
  w.addEventListener("message", (e: MessageEvent<FromWorker>) => {
    if (worker !== w) return;
    if (e.data.type === "error") return fail(e.data.message);
    if (e.data.type === "done") stopWorker();
    on(e.data);
  });
  w.addEventListener("error", (e) => worker === w && fail(e.message || "the engine stopped unexpectedly"));
  const { job, transfer } = makeJob(auto, s);
  w.postMessage(job, transfer);
}

/** Copies the audio into a job, so the originals stay available for playback. */
function makeJob(auto: boolean, s: Settings): { job: ToWorker; transfer: Transferable[] } {
  const { original, reference, balanced } = app;
  // Rebalanced parts of this song, when Balance has moved any.
  const source = balanced && balanced.of === original ? balanced.audio : original!;
  app.balanceUsed = source === original ? undefined : balanced!.text;
  const job: ToWorker = {
    left: source.left.slice(),
    right: source.right.slice(),
    sampleRate: source.sampleRate,
    auto,
    settings: s,
    reference: reference && {
      left: reference.left.slice(),
      right: reference.right.slice(),
      sampleRate: reference.sampleRate,
    },
  };
  const transfer: Transferable[] = [job.left.buffer, job.right.buffer];
  if (job.reference) transfer.push(job.reference.left.buffer, job.reference.right.buffer);
  return { job, transfer };
}
