/** Measures tracks and matches their loudness in a Web Worker, one shared worker for the page. */

import type { Stereo } from "../lib/audio";
import type { Leveled, LevelJob, LevelReply } from "./level-worker";
import type { Measured } from "./protocol";

export type { Leveled };

let worker: Worker | undefined;
let nextId = 0;
const waiting = new Map<number, { resolve: (r: LevelReply) => void }>();

function start(): Worker {
  const w = new Worker(new URL("./level-worker.ts", import.meta.url), { type: "module" });
  w.addEventListener("message", (e: MessageEvent<LevelReply>) => {
    waiting.get(e.data.id)?.resolve(e.data);
    waiting.delete(e.data.id);
  });
  return w;
}

/** Sends `audio` to the worker (moving its arrays, so the caller can't use it after). */
function send(audio: Stereo, target?: number, ceiling?: number): Promise<LevelReply> {
  worker ??= start();
  const id = nextId++;
  const job: LevelJob = { id, left: audio.left, right: audio.right, sampleRate: audio.sampleRate, target, ceiling };
  return new Promise((resolve) => {
    waiting.set(id, { resolve });
    worker!.postMessage(job, [job.left.buffer, job.right.buffer]);
  });
}

/** Integrated loudness and peaks of `audio`. The audio is moved to the worker. */
export async function measureLevel(audio: Stereo): Promise<Measured> {
  const r = await send(audio);
  if ("error" in r) throw new Error(r.error);
  if (!("measured" in r)) throw new Error("No measurement came back.");
  return r.measured;
}

/** `audio` brought to `target` LUFS with true peaks under `ceiling` dBTP. The audio is moved to the worker. */
export async function matchLevel(audio: Stereo, target: number, ceiling: number): Promise<Leveled> {
  const r = await send(audio, target, ceiling);
  if ("error" in r) throw new Error(r.error);
  if (!("leveled" in r)) throw new Error("No result came back.");
  return r.leveled;
}
