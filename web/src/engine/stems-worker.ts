/// <reference lib="webworker" />
/** Splits a song into stems off the main thread: loads the model, then separates segment by segment. */

import init, { stems_inverse, stems_spectrogram } from "../wasm/engine.js";
import { loadStemModel, type Backend } from "../stems/model";
import { separate, type Spectral } from "../stems/separate";
import type { StemsReply, StemsRequest } from "./stems";

const ready = init();
/** The backend of the split running now. */
let using: Backend | undefined;
const reply = (msg: StemsReply, transfer: Transferable[] = []) => self.postMessage(msg, transfer);

const spectral: Spectral = {
  spectrogram: (left, right) => stems_spectrogram(left, right),
  inverse: (spec, wave, sources) => stems_inverse(spec, wave, sources),
};

async function split(request: StemsRequest, prefer?: Backend): Promise<void> {
  const model = await loadStemModel(
    request.base,
    (loaded, total) => reply({ kind: "download", loaded, total }),
    prefer,
  );
  const { backend, threads } = model;
  using = backend;
  reply({ kind: "separating", done: 0, total: 0, backend, threads });
  const started = performance.now();
  const result = await separate(model, spectral, request, (done, total) =>
    reply({ kind: "separating", done, total, backend, threads }),
  ).finally(() => void model.release());
  const seconds = (performance.now() - started) / 1000;
  const buffers = result.stems.flat().map((ch) => ch.buffer);
  reply({ kind: "done", ...result, backend, threads, seconds }, buffers);
}

/** Splits on the graphics card if there is one, and starts again on the CPU if the card fails part way. */
async function run(request: StemsRequest): Promise<void> {
  await ready;
  try {
    await split(request);
  } catch (err) {
    if (using !== "gpu") throw err;
    console.warn("The graphics card failed while splitting; starting again on the CPU.", err);
    await split(request, "cpu");
  }
}

self.addEventListener("message", (e: MessageEvent<StemsRequest>) => {
  run(e.data).catch((err: unknown) =>
    reply({ kind: "error", message: err instanceof Error ? err.message : String(err) }),
  );
});
