/** Getting a mix in: the file button, dropping a file anywhere, or a file handed over from the home page. */

import { decode } from "../lib/audio";
import { $, bind } from "../lib/dom";
import { initFileInput } from "../lib/drop";
import { takeHandedOff } from "../lib/handoff";
import { khz, time } from "../lib/format";
import { app, player } from "../state";
import { resetVersions } from "./versions";
import { cancelAdjust } from "./adjust";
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

  warmGenreModel();
  try {
    app.original = await decode(file, true);
  } catch {
    showEmptyError(`Couldn't read “${file.name}”. Try a WAV, FLAC or MP3 file.`);
    return;
  }
  player.reset();
  setPlaying(false);
  cancelAdjust();
  resetVersions();
  app.fileName = file.name;
  const { left, sampleRate, channels } = app.original;
  bind("file-name", file.name);
  bind("file-meta", `${time(left.length / sampleRate)} · ${khz(sampleRate)} · ${channels > 1 ? "stereo" : "mono"}`);
  masterAutomatically();
}

export function initLoad(): void {
  initFileInput({ choose: "choose", input: "file", overlay: "drag-overlay" }, (file) => void loadFile(file));
  void takeHandedOff().then((file) => file && loadFile(file));
}
