/** Converts tracks in a Web Worker, one shared worker for the page. */

import type { ConvertJob, ConvertReply } from "./convert-worker";

export type ConvertSettings = Pick<ConvertJob, "outRate" | "container" | "format">;

let worker: Worker | undefined;
let nextId = 0;
const waiting = new Map<number, (r: ConvertReply) => void>();

function start(): Worker {
  const w = new Worker(new URL("./convert-worker.ts", import.meta.url), { type: "module" });
  w.addEventListener("message", (e: MessageEvent<ConvertReply>) => {
    waiting.get(e.data.id)?.(e.data);
    waiting.delete(e.data.id);
  });
  return w;
}

/** The file's bytes. The channels are moved to the worker, so the caller can't use them after. */
export async function convertTrack(channels: Float32Array[], inRate: number, s: ConvertSettings): Promise<ArrayBuffer> {
  worker ??= start();
  const id = nextId++;
  const job: ConvertJob = { id, channels, inRate, ...s };
  const reply = await new Promise<ConvertReply>((resolve) => {
    waiting.set(id, resolve);
    worker!.postMessage(
      job,
      channels.map((c) => c.buffer),
    );
  });
  if ("error" in reply) throw new Error(reply.error);
  return reply.bytes;
}
