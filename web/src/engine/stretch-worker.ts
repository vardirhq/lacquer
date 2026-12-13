/// <reference lib="webworker" />
/** Stretches and pitch-shifts one clip's audio at a time with the engine, off the main thread. */

import init, { stretch_clip } from "../wasm/engine.js";
import type { StretchReply, StretchRequest } from "./stretch";

const ready = init();
const reply = (msg: StretchReply, transfer: Transferable[] = []) => self.postMessage(msg, transfer);

self.addEventListener("message", async (e: MessageEvent<StretchRequest>) => {
  const { id, sampleRate, speed, semitones } = e.data;
  try {
    await ready;
    const both = stretch_clip(e.data.left, e.data.right, sampleRate, speed, semitones);
    const half = both.length / 2;
    const [left, right] = [both.slice(0, half), both.slice(half)];
    reply({ id, left, right }, [left.buffer, right.buffer]);
  } catch (err) {
    reply({ id, error: err instanceof Error ? err.message : String(err) });
  }
});
