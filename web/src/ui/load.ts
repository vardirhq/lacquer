/** Getting a mix in: the file button, and dropping a file anywhere. */

import { decode } from "../lib/audio";
import { $, bind } from "../lib/dom";
import { khz, time } from "../lib/format";
import { app, player } from "../state";
import { setPlaying } from "./playback";
import { masterAutomatically } from "./processing";
import { clearEmptyError, showEmptyError } from "./views";
import genreModelUrl from "../models/yamnet-genres.bin?url";

let modelRequested = false;

/**
 * Starts downloading the genre classifier while the file decodes, so the
 * worker finds it in the browser's cache. Only once, and only for visitors
 * who load a mix.
 */
function warmGenreModel(): void {
  if (modelRequested) return;
  modelRequested = true;
  fetch(genreModelUrl).catch(() => (modelRequested = false));
}

async function loadFile(file: File): Promise<void> {
  if (!$("view-processing").hidden) return;
  clearEmptyError();
  player.reset();
  setPlaying(false);
  warmGenreModel();
  try {
    app.original = await decode(file);
  } catch {
    showEmptyError(`Couldn't read “${file.name}”. Try a WAV, FLAC or MP3 file.`);
    return;
  }
  app.fileName = file.name;
  const { left, sampleRate, channels } = app.original;
  bind("file-name", file.name);
  bind("file-meta", `${time(left.length / sampleRate)} · ${khz(sampleRate)} · ${channels > 1 ? "stereo" : "mono"}`);
  masterAutomatically();
}

const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes("Files") ?? false;

/** Shows a drop target over the page while a file is dragged over it. */
function initDragAndDrop(): void {
  const overlay = $("drag-overlay");
  let depth = 0;
  const setDragging = (on: boolean) => {
    overlay.hidden = !on;
    document.body.classList.toggle("dragging", on);
  };
  document.addEventListener("dragenter", (e) => {
    if (!hasFiles(e)) return;
    depth++;
    setDragging(true);
  });
  document.addEventListener("dragleave", () => {
    if (--depth > 0) return;
    depth = 0;
    setDragging(false);
  });
  document.addEventListener("dragover", (e) => hasFiles(e) && e.preventDefault());
  document.addEventListener("drop", (e) => {
    e.preventDefault();
    depth = 0;
    setDragging(false);
    const file = e.dataTransfer?.files[0];
    if (file) void loadFile(file);
  });
}

export function initLoad(): void {
  $("choose").addEventListener("click", () => $<HTMLInputElement>("file").click());
  $<HTMLInputElement>("file").addEventListener("change", (e) => {
    const input = e.target as HTMLInputElement;
    if (input.files?.[0]) void loadFile(input.files[0]);
    input.value = "";
  });
  initDragAndDrop();
}
