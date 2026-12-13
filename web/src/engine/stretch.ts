/**
 * Time-stretching and pitch-shifting with the engine, in a few Web Workers so
 * several clips are made at once. Each job is one source's audio at one speed
 * and pitch.
 */

export interface StretchRequest {
  id: number;
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  /** Seconds of the source per second of output. */
  speed: number;
  semitones: number;
}

export type StretchReply =
  | { id: number; left: Float32Array<ArrayBuffer>; right: Float32Array<ArrayBuffer>; error?: undefined }
  | { id: number; error: string };

/** Workers kept: one per spare core, up to this many. Each holds its own copy of the engine. */
const MAX_WORKERS = 3;

interface Waiting {
  resolve: (r: { left: Float32Array<ArrayBuffer>; right: Float32Array<ArrayBuffer> }) => void;
  reject: (err: Error) => void;
}

const idle: Worker[] = [];
let made = 0;
let nextId = 1;
const waiting = new Map<number, Waiting>();
const queue: StretchRequest[] = [];

function newWorker(): Worker {
  const w = new Worker(new URL("./stretch-worker.ts", import.meta.url), { type: "module" });
  w.addEventListener("message", (e: MessageEvent<StretchReply>) => {
    const r = e.data;
    const job = waiting.get(r.id);
    waiting.delete(r.id);
    if (r.error === undefined) job?.resolve(r);
    else job?.reject(new Error(r.error));
    idle.push(w);
    pump();
  });
  return w;
}

function pump(): void {
  const most = Math.min(MAX_WORKERS, Math.max(1, (navigator.hardwareConcurrency || 2) - 1));
  while (queue.length > 0) {
    if (idle.length === 0 && made < most) {
      idle.push(newWorker());
      made++;
    }
    const w = idle.pop();
    if (!w) return;
    const job = queue.shift()!;
    w.postMessage(job, [job.left.buffer, job.right.buffer]);
  }
}

/** `left` and `right` (copies are sent) at `speed` and `semitones`, both channels the same length. */
export function stretchAudio(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number,
  speed: number,
  semitones: number,
): Promise<{ left: Float32Array<ArrayBuffer>; right: Float32Array<ArrayBuffer> }> {
  const id = nextId++;
  const job: StretchRequest = { id, left: left.slice(), right: right.slice(), sampleRate, speed, semitones };
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve, reject });
    queue.push(job);
    pump();
  });
}
