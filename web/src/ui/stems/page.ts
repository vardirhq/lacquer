/** The Stems page's flow: load a song, split it with progress, show the stems, and hand them to Studio. */

import { splitStems, stopStems, type StemsProgress } from "../../engine/stems";
import { decode } from "../../lib/audio";
import { $, reducedMotion, replay } from "../../lib/dom";
import { initFileInput } from "../../lib/drop";
import { time } from "../../lib/format";
import { HANDOFF_PARAM, handOffFiles, takeHandedOff } from "../../lib/handoff";
import { remember } from "../../lib/recent";
import { initResults, showStems, stemFiles, stopStemsPlayback } from "./results";

type View = "empty" | "working" | "stems";

const state = { busy: false, run: 0 };
const MB = 1e6;

function show(view: View): void {
  for (const v of ["empty", "working", "stems"] as View[]) {
    const el = $(`view-${v}`);
    if (v === view && el.hidden) replay(el, "enter");
    el.hidden = v !== view;
  }
  window.scrollTo({ top: 0, behavior: reducedMotion() ? "auto" : "smooth" });
  const focus = { empty: "choose", working: "work-title", stems: "stems-title" }[view];
  $(focus).focus({ preventScroll: true });
}

function fail(text: string): void {
  state.busy = false;
  show("empty");
  const error = $("empty-error");
  error.textContent = text;
  error.hidden = false;
}

function setBar(fraction: number): void {
  const pct = Math.round(Math.max(0, Math.min(1, fraction)) * 100);
  $("work-fill").style.width = `${pct}%`;
  $("work-bar").setAttribute("aria-valuenow", String(pct));
}

/** Shows the download or the separating, with the time left once a part has been timed. */
function progress(started: { at?: number }): (p: StemsProgress) => void {
  return (p) => {
    if (p.kind === "download") {
      setBar(p.loaded / p.total);
      $("work-status").textContent =
        `Downloading the model: ${Math.round(p.loaded / MB)} of ${Math.round(p.total / MB)} MB.`;
      $("work-note").textContent = "Only the first time: your browser keeps it for next time.";
      return;
    }
    const where = p.backend === "gpu" ? "on the graphics card" : "on the processor";
    $("work-note").textContent =
      p.backend === "gpu"
        ? ""
        : "No graphics card is available to this browser, so this is slow: expect a few times the song's length.";
    if (!p.total) {
      started.at = performance.now();
      setBar(0);
      $("work-status").textContent = `Separating ${where}…`;
      return;
    }
    setBar(p.done / p.total);
    const per = (performance.now() - (started.at ?? performance.now())) / p.done / 1000;
    const left = p.done < p.total ? `, about ${time(Math.ceil(per * (p.total - p.done)))} left` : "";
    $("work-status").textContent = `Separating ${where}: ${p.done} of ${p.total} parts done${left}.`;
  };
}

const songName = (file: File) => file.name.replace(/\.[^.]+$/, "") || "Song";

async function splitFile(file: File): Promise<void> {
  if (state.busy) return;
  state.busy = true;
  const run = ++state.run;
  stopStemsPlayback();
  $("empty-error").hidden = true;
  setBar(0);
  $("work-note").textContent = "";
  $("work-status").textContent = `Reading “${file.name}”…`;
  show("working");
  let audio;
  try {
    audio = await decode(file);
  } catch {
    return fail(`Couldn't read “${file.name}”. Try a WAV, FLAC or MP3 file.`);
  }
  let stems;
  try {
    stems = await splitStems(audio, progress({}));
  } catch (err) {
    if (run !== state.run) return;
    return fail(`Couldn't split “${file.name}”: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (run !== state.run) return;
  state.busy = false;
  const where = stems.backend === "gpu" ? "the graphics card" : "the processor";
  $("file-name").textContent = file.name;
  $("file-meta").textContent =
    `${time(audio.left.length / audio.sampleRate)} · ${stems.sources.length} stems · ` +
    `split in ${time(Math.round(stems.seconds))} on ${where}`;
  show("stems");
  showStems(stems, songName(file));
  remember(file.name, `Split into ${stems.sources.length} stems`, "stems.html");
}

function cancel(): void {
  stopStems();
  state.run++;
  state.busy = false;
  show("empty");
}

async function toStudio(): Promise<void> {
  stopStemsPlayback();
  try {
    await handOffFiles(stemFiles());
    location.href = `./studio.html?${HANDOFF_PARAM}=stems`;
  } catch {
    $("stems-note").textContent = "This browser wouldn't keep the stems for Studio. Download them and add them there.";
  }
}

/** Wires the page: the file button and drop, the buttons, and a file handed over from the home page. */
export function initStemsPage(): void {
  initFileInput({ choose: "choose", input: "file", overlay: "drag-overlay" }, (file) => void splitFile(file));
  initResults();
  $("cancel").addEventListener("click", cancel);
  $("another").addEventListener("click", () => (stopStemsPlayback(), show("empty")));
  $("to-studio").addEventListener("click", () => void toStudio());
  void takeHandedOff().then((file) => file && splitFile(file));
}
