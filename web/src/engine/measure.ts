/** Measures loudness in a Web Worker, one shared worker for the page. */

import type { Stereo } from "../lib/audio";
import type { MeasureJob, MeasureReply } from "./measure-worker";
import type { Measured } from "./protocol";

let worker: Worker | undefined;
let nextId = 0;
const waiting = new Map<number, { resolve: (m: Measured) => void; reject: (e: Error) => void }>();

function start(): Worker {
  const w = new Worker(new URL("./measure-worker.ts", import.meta.url), { type: "module" });
  w.addEventListener("message", (e: MessageEvent<MeasureReply>) => {
    const job = waiting.get(e.data.id);
    waiting.delete(e.data.id);
    if ("error" in e.data) job?.reject(new Error(e.data.error));
    else job?.resolve(e.data.measured);
  });
  return w;
}

/** Integrated loudness, loudness range and peaks of `audio`. The audio is copied, not moved. */
export function measure(audio: Stereo): Promise<Measured> {
  worker ??= start();
  const id = nextId++;
  const job: MeasureJob = { id, left: audio.left.slice(), right: audio.right.slice(), sampleRate: audio.sampleRate };
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    worker!.postMessage(job, [job.left.buffer, job.right.buffer]);
  });
}
