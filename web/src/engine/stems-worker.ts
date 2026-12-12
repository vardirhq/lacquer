/// <reference lib="webworker" />
/** Splits a song into stems off the main thread: loads the model, then separates segment by segment. */

import init, { stems_inverse, stems_spectrogram } from "../wasm/engine.js";
import { loadStemModel } from "../stems/model";
import { separate, type Spectral } from "../stems/separate";
import type { StemsReply, StemsRequest } from "./stems";

const ready = init();
const reply = (msg: StemsReply, transfer: Transferable[] = []) => self.postMessage(msg, transfer);

const spectral: Spectral = {
  spectrogram: (left, right) => stems_spectrogram(left, right),
  inverse: (spec, wave, sources) => stems_inverse(spec, wave, sources),
};

async function run({ left, right, base }: StemsRequest): Promise<void> {
  await ready;
  const model = await loadStemModel(base, (loaded, total) => reply({ kind: "download", loaded, total }));
  reply({ kind: "separating", done: 0, total: 0, backend: model.backend });
  const started = performance.now();
  const result = await separate(model, spectral, { left, right }, (done, total) =>
    reply({ kind: "separating", done, total, backend: model.backend }),
  );
  const seconds = (performance.now() - started) / 1000;
  const buffers = result.stems.flat().map((ch) => ch.buffer);
  reply({ kind: "done", ...result, backend: model.backend, seconds }, buffers);
}

self.addEventListener("message", (e: MessageEvent<StemsRequest>) => {
  run(e.data).catch((err: unknown) =>
    reply({ kind: "error", message: err instanceof Error ? err.message : String(err) }),
  );
});
