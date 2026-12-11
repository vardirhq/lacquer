/**
 * The metronome button and the recording settings: which input to record
 * from, the count-in, and a latency offset for lining takes up exactly, next
 * to the latency the browser reports.
 */

import { $ } from "../../lib/dom";
import { prefs, savePrefs } from "../../studio/prefs";
import { studio } from "../../studio/state";
import { openInput, rec } from "./record";

/** Latency offset limits, in ms. */
const MAX_OFFSET_MS = 250;

export function toggleMetronome(): void {
  prefs.metronome = !prefs.metronome;
  savePrefs();
  studio.player.clicks = { ...studio.player.clicks, on: prefs.metronome };
  $("metronome").setAttribute("aria-pressed", String(prefs.metronome));
}

async function listInputs(): Promise<void> {
  const select = $<HTMLSelectElement>("rec-input");
  const devices = await navigator.mediaDevices?.enumerateDevices().catch(() => []);
  const inputs = (devices ?? []).filter((d) => d.kind === "audioinput" && d.deviceId !== "default");
  const options = [new Option("Browser default", "")];
  inputs.forEach((d, i) => options.push(new Option(d.label || `Input ${i + 1}`, d.deviceId)));
  select.replaceChildren(...options);
  select.value = inputs.some((d) => d.deviceId === prefs.inputId) ? prefs.inputId : "";
}

function showLatency(): void {
  const out = Math.round(studio.player.outputDelay() * 1000);
  const input = Math.round(rec().inputDelay * 1000);
  const total = out + input + prefs.latencyMs;
  $("rec-latency-note").textContent = rec().open
    ? `The browser reports ${out} ms on the way out and ${input} ms on the way in. Takes are moved ${total} ms earlier.`
    : `The browser reports ${out} ms on the way out; the input's latency shows once it's open.`;
}

async function openSettings(): Promise<void> {
  $<HTMLInputElement>("rec-countin").checked = prefs.countIn;
  $<HTMLInputElement>("rec-latency").value = String(prefs.latencyMs);
  showLatency();
  $<HTMLDialogElement>("rec-settings").showModal();
  await listInputs();
}

export function initRecSettings(): void {
  $("metronome").setAttribute("aria-pressed", String(prefs.metronome));
  studio.player.clicks = { on: prefs.metronome, until: -Infinity };
  $("metronome").addEventListener("click", toggleMetronome);
  $("rec-open-settings").addEventListener("click", () => void openSettings());
  $("rec-done").addEventListener("click", () => $<HTMLDialogElement>("rec-settings").close());
  $("rec-input").addEventListener("change", async (e) => {
    prefs.inputId = (e.target as HTMLSelectElement).value;
    savePrefs();
    if (rec().open) {
      rec().close();
      await openInput();
    }
    showLatency();
  });
  $("rec-countin").addEventListener("change", (e) => {
    prefs.countIn = (e.target as HTMLInputElement).checked;
    savePrefs();
  });
  $("rec-latency").addEventListener("change", (e) => {
    const ms = Math.round(Number((e.target as HTMLInputElement).value)) || 0;
    prefs.latencyMs = Math.max(-MAX_OFFSET_MS, Math.min(MAX_OFFSET_MS, ms));
    (e.target as HTMLInputElement).value = String(prefs.latencyMs);
    savePrefs();
    showLatency();
  });
}
