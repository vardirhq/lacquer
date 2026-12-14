/** The optional tone reference: choosing, showing and removing it. */

import { decode } from "../lib/audio";
import { $ } from "../lib/dom";
import { app } from "../state";

type OnError = (message: string) => void;

let pending: { done: () => void; onError: OnError } | undefined;

/** Opens the file picker for a reference; calls `done` once one is loaded. */
export function pickReference(done: () => void, onError: OnError): void {
  pending = { done, onError };
  $<HTMLInputElement>("ref-file").click();
}

export function showReference(): void {
  const ref = app.reference;
  $("ref-add").hidden = !!ref;
  $("ref-loaded").hidden = !ref;
  $("ref-name").textContent = ref?.name ?? "";
  $("ref-name").title = ref?.name ?? "";
  $("tone-ref-chip").textContent = ref ? "Reference" : "Reference…";
  $("tone-ref-chip").title = ref ? ref.name : "Choose a reference track";
}

async function loadReference(file: File): Promise<void> {
  const job = pending;
  pending = undefined;
  try {
    app.reference = { ...(await decode(file, true)), name: file.name };
  } catch {
    job?.onError(`Couldn't read the reference “${file.name}”. Try a WAV, FLAC or MP3 file.`);
    return;
  }
  showReference();
  job?.done();
}

/** Wires up the reference field on the empty screen. */
export function initReference(onError: OnError): void {
  $("ref-add").addEventListener("click", () => pickReference(() => $("ref-remove").focus(), onError));
  $<HTMLInputElement>("ref-file").addEventListener("change", (e) => {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (file) void loadReference(file);
  });
  $("ref-remove").addEventListener("click", () => {
    app.reference = undefined;
    showReference();
    $("ref-add").focus();
  });
  showReference();
}
