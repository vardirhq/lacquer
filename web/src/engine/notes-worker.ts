/// <reference lib="webworker" />
/**
 * Finds the notes in a recording off the main thread, with Basic Pitch:
 * brings the audio to the model's 22.05 kHz, runs the model over it window
 * by window on the CPU (the model is small: 230 KB), and turns its output
 * into notes (notes/basic-pitch.ts).
 */

import * as ort from "onnxruntime-web/webgpu";
import modelUrl from "../models/basic-pitch.onnx?url";
import init, { stems_resample } from "../wasm/engine.js";
import {
  KEYS,
  MODEL_RATE,
  notesFrom,
  unwrap,
  WINDOW,
  WINDOW_FRAMES,
  windowAt,
  windowCount,
} from "../notes/basic-pitch";
import type { NotesReply, NotesRequest } from "./notes";

const ready = init();
const reply = (msg: NotesReply, transfer: Transferable[] = []) => self.postMessage(msg, transfer);

/** Windows run together in one call to the model. */
const BATCH = 4;
/** The model's input, and its outputs for the notes sounding and starting. */
const INPUT = "serving_default_input_2:0";
const FRAMES = "StatefulPartitionedCall:1";
const ONSETS = "StatefulPartitionedCall:2";

let session: Promise<ort.InferenceSession> | undefined;

function model(): Promise<ort.InferenceSession> {
  ort.env.wasm.numThreads = 1;
  session ??= ort.InferenceSession.create(modelUrl, { executionProviders: ["wasm"], graphOptimizationLevel: "all" });
  return session;
}

/** Runs the model over every window of `audio`; each window's frames and onsets, `[frame][key]`. */
async function runWindows(audio: Float32Array): Promise<{ frames: Float32Array[]; onsets: Float32Array[] }> {
  const s = await model();
  const count = windowCount(audio.length);
  const out = { frames: [] as Float32Array[], onsets: [] as Float32Array[] };
  const size = WINDOW_FRAMES * KEYS;
  for (let first = 0; first < count; first += BATCH) {
    const n = Math.min(BATCH, count - first);
    const input = new Float32Array(n * WINDOW);
    for (let i = 0; i < n; i++) input.set(windowAt(audio, first + i), i * WINDOW);
    const result = await s.run({ [INPUT]: new ort.Tensor("float32", input, [n, WINDOW, 1]) }, [FRAMES, ONSETS]);
    const frames = (await result[FRAMES].getData()) as Float32Array;
    const onsets = (await result[ONSETS].getData()) as Float32Array;
    for (let i = 0; i < n; i++) {
      out.frames.push(frames.slice(i * size, (i + 1) * size));
      out.onsets.push(onsets.slice(i * size, (i + 1) * size));
    }
    reply({ kind: "progress", done: first + n, total: count });
  }
  return out;
}

async function run(request: NotesRequest): Promise<void> {
  await ready;
  const audio =
    request.sampleRate === MODEL_RATE
      ? request.samples
      : stems_resample(request.samples, request.sampleRate, MODEL_RATE);
  const { frames, onsets } = await runWindows(audio);
  const notes = notesFrom(unwrap(frames, KEYS, audio.length), unwrap(onsets, KEYS, audio.length));
  reply({ kind: "done", notes });
}

self.addEventListener("message", (e: MessageEvent<NotesRequest>) => {
  run(e.data).catch((err: unknown) =>
    reply({ kind: "error", message: err instanceof Error ? err.message : String(err) }),
  );
});
