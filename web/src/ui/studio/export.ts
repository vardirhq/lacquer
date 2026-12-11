/**
 * Export: renders the mix, faster than real time, to a WAV file to
 * download, or hands it to Master to finish.
 */

import { $ } from "../../lib/dom";
import { encodeWav, type BitDepth } from "../../lib/audio";
import { HANDOFF_PARAM, handOff } from "../../lib/handoff";
import { saveBlob } from "../../lib/save";
import { projectEnd } from "../../studio/model";
import { peakDb, renderMix, songRange, type RenderRange } from "../../studio/render";
import { saveNow, studio } from "../../studio/state";
import { status } from "./status";

/** What a mix handed to Master peaks at, at most, in dBFS: mastering sets the level anyway. */
const HANDOFF_PEAK_DB = -1;

const dialog = () => $<HTMLDialogElement>("export-dialog");
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, "0")}`;

function range(): RenderRange {
  const { cycle } = studio.project;
  const useCycle = $<HTMLSelectElement>("export-range").value === "cycle";
  return useCycle ? { from: cycle.start, to: cycle.end } : songRange(studio.project);
}

function showNote(): void {
  const r = range();
  const tail = r.to > projectEnd(studio.project) + 0.01 ? ", with the reverb's tail" : "";
  $("export-note").textContent = `${clock(r.to - r.from)} of audio, from ${clock(r.from)}${tail}.`;
}

function setBusy(on: boolean): void {
  for (const id of ["export-download", "export-master"]) $<HTMLButtonElement>(id).disabled = on;
  $("export-download").textContent = on ? "Rendering…" : "Download WAV";
}

/** Renders the chosen range. `limit` turns the whole mix down so it peaks no higher, in dBFS. */
async function render(bits: BitDepth, limit = Infinity): Promise<{ wav: Blob; peak: number } | undefined> {
  const rate = Number($<HTMLSelectElement>("export-rate").value);
  setBusy(true);
  status("Rendering the mix…");
  try {
    const buffer = await renderMix(studio.project, range(), rate);
    const [left, right] = [buffer.getChannelData(0), buffer.getChannelData(1)];
    const peak = peakDb(buffer);
    if (peak > limit) {
      const g = 10 ** ((limit - peak) / 20);
      for (const ch of [left, right]) for (let i = 0; i < ch.length; i++) ch[i] *= g;
    }
    return { wav: encodeWav({ left, right, sampleRate: rate }, bits), peak };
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
  const out = await render(bits);
  if (!out) return;
  const name = `${studio.project.name}.wav`;
  saveBlob(out.wav, name);
  dialog().close();
  const r = range();
  const rate = Number($<HTMLSelectElement>("export-rate").value) / 1000;
  status(`Exported “${name}”: ${clock(r.to - r.from)}, ${bits}-bit, ${rate} kHz.${peakNote(out.peak)}`);
}

/** Renders at 24 bits and opens Master with the mix. */
async function masterIt(): Promise<void> {
  const out = await render(24, HANDOFF_PEAK_DB);
  if (!out) return;
  status("Opening Master…");
  await saveNow().catch(() => undefined);
  await handOff(new File([out.wav], `${studio.project.name}.wav`, { type: "audio/wav" }));
  location.href = `./master.html?${HANDOFF_PARAM}=studio`;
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
