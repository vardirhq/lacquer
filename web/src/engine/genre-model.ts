/**
 * Fetches the genre classifier (3.3 MB, from this site like the rest of the
 * page; the browser caches it) into a worker's engine. If it can't be
 * loaded, styles come from the measured features alone.
 */

import { load_genre_model } from "../wasm/engine.js";
import genreModelUrl from "../models/yamnet-genres.bin?url";

let loaded = false;

export async function loadGenreModel(): Promise<void> {
  if (loaded) return;
  try {
    const response = await fetch(genreModelUrl);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    load_genre_model(new Uint8Array(await response.arrayBuffer()));
    loaded = true;
  } catch (err) {
    console.warn("Genre model not loaded; picking styles from the measured features alone.", err);
  }
}
