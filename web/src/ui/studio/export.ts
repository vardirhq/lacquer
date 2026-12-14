/**
 * Export: renders the mix, faster than real time, to a WAV file to
 * download, or to master in Studio (master-panel.ts).
 */

import { $ } from "../../lib/dom";
import { encodeWav, type BitDepth, type Stereo } from "../../lib/audio";
import { saveBlob } from "../../lib/save";
import { projectEnd } from "../../studio/model";
import { missingAudio, peakDb, renderMix, songRange, type RenderRange } from "../../studio/render";
import { studio } from "../../studio/state";
import { openMastering } from "./master-panel";
import { status } from "./status";
import { ask } from "../../lib/ask";

const dialog = () => $<HTMLDialogElement>("export-dialog");
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;

function range(): RenderRange {
  const { cycle } = studio.project;
  const useCycle = $<HTMLSelectElement>("export-range").value === "cycle";
  return useCycle ? { from: cycle.start, to: cycle.end } : songRange(studio.project);
}

function showNote(): void {
  const r = range();
  const extra = r.to - projectEnd(studio.project);
  const tail = extra > 0.01 ? `, with ${extra.toFixed(1)} s more for the reverb, echoes and notes to fade out` : "";
  $("export-note").textContent = `${clock(r.to - r.from)} of audio, from ${clock(r.from)}${tail}.`;
}

function setBusy(on: boolean): void {
  for (const id of ["export-download", "export-master"]) $<HTMLButtonElement>(id).disabled = on;
  $("export-download").textContent = on ? "Rendering…" : "Download WAV";
}

/** Renders the chosen range at the chosen rate. */
async function render(): Promise<{ mix: Stereo; peak: number } | undefined> {
  const selected = range();
  const missing = missingAudio(studio.project, selected);
  if (missing.length) {
    const names = missing.map((name) => `“${name}”`).join(", ");
    const text = `Some audio couldn't be loaded: ${names}. Those clips will be silent. Continue without them?`;
    if (!(await ask({ text, yes: "Continue" }))) return;
  }
  const rate = Number($<HTMLSelectElement>("export-rate").value);
  setBusy(true);
  status("Rendering the mix…");
  try {
    const buffer = await renderMix(studio.project, selected, rate);
    const mix = { left: buffer.getChannelData(0), right: buffer.getChannelData(1), sampleRate: rate };
    return { mix, peak: peakDb(buffer) };
  } catch {
    status("Couldn't render the mix. The browser may have run out of memory: try a shorter range.");
    return undefined;
  } finally {
    setBusy(false);
  }
}

function peakNote(peak: number): string {
  if (peak > 0) {
    return ` It peaks at +${peak.toFixed(1)} dBFS, so it clips: lower the master fader by ${peak.toFixed(1)} dB or more and export again.`;
  }
  return Number.isFinite(peak) ? ` It peaks at ${peak.toFixed(1)} dBFS.` : " It's silent.";
}

async function download(): Promise<void> {
  const bits = Number($<HTMLSelectElement>("export-bits").value) as BitDepth;
  const out = await render();
  if (!out) return;
  const name = `${studio.project.name}.wav`;
  saveBlob(encodeWav(out.mix, bits), name);
  dialog().close();
  const r = range();
  const rate = Number($<HTMLSelectElement>("export-rate").value) / 1000;
  status(`Exported “${name}”: ${clock(r.to - r.from)}, ${bits}-bit, ${rate} kHz.${peakNote(out.peak)}`);
}

/** Renders the mix and masters it here, in Studio. */
async function masterIt(): Promise<void> {
  const out = await render();
  if (!out) return;
  dialog().close();
  status("");
  openMastering(out.mix);
}

function open(): void {
  if (projectEnd(studio.project) === 0) {
    status("There's nothing to export yet: add or record some audio first.");
    return;
  }
  showNote();
  dialog().showModal();
}

export function initExport(): void {
  $("export").addEventListener("click", open);
  $("export-range").addEventListener("change", showNote);
  $("export-download").addEventListener("click", () => void download());
  $("export-master").addEventListener("click", () => void masterIt());
  $("export-cancel").addEventListener("click", () => dialog().close());
}
