/**
 * Finds the notes in a recording (audio to MIDI) in a Web Worker, with
 * Basic Pitch (engine/notes-worker.ts). One job at a time: a new one stops the last.
 */

import type { FoundNote } from "../notes/basic-pitch";

export interface NotesRequest {
  /** Mono audio. */
  samples: Float32Array;
  sampleRate: number;
}

export type NotesReply =
  /** Windows of 2 s done, and the total. */
  | { kind: "progress"; done: number; total: number }
  | { kind: "done"; notes: FoundNote[] }
  | { kind: "error"; message: string };

let worker: Worker | undefined;

/** Stops the job that is running, if any. */
export function stopNotes(): void {
  worker?.terminate();
  worker = undefined;
}

/** The notes in `samples` (mono, at `sampleRate`), in seconds from its start. The audio is moved, not copied. */
export function findNotes(
  samples: Float32Array,
  sampleRate: number,
  onProgress?: (done: number, total: number) => void,
): Promise<FoundNote[]> {
  stopNotes();
  const w = new Worker(new URL("./notes-worker.ts", import.meta.url), { type: "module" });
  worker = w;
  return new Promise((resolve, reject) => {
    w.addEventListener("message", (e: MessageEvent<NotesReply>) => {
      const msg = e.data;
      if (msg.kind === "progress") return onProgress?.(msg.done, msg.total);
      w.terminate();
      if (worker === w) worker = undefined;
      if (msg.kind === "error") reject(new Error(msg.message));
      else resolve(msg.notes);
    });
    w.addEventListener("error", (e) => reject(new Error(e.message || "The browser stopped finding the notes.")));
    const request: NotesRequest = { samples, sampleRate };
    w.postMessage(request, [samples.buffer]);
  });
}
