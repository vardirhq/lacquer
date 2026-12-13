/**
 * Makes stems add up to the song: the model's stems together come close to
 * the song but not exactly, so "other" can instead be the song less the rest,
 * which puts everything the other stems missed into it.
 */

import type { Stereo } from "../lib/audio";

/** `song` less every one of `parts` (each the song's length and rate). */
export function rest(song: Stereo, parts: Stereo[]): Stereo {
  const left = song.left.slice();
  const right = song.right.slice();
  for (const p of parts) {
    for (let i = 0; i < left.length; i++) {
      left[i] -= p.left[i] ?? 0;
      right[i] -= p.right[i] ?? 0;
    }
  }
  return { left, right, sampleRate: song.sampleRate };
}

/** How far the parts are from adding up to the song: the level of what's left over against the song's, in dB. */
export function shortfallDb(song: Stereo, parts: Stereo[]): number {
  let num = 0;
  let den = 0;
  for (let i = 0; i < song.left.length; i++) {
    let l = song.left[i];
    let r = song.right[i];
    for (const p of parts) {
      l -= p.left[i] ?? 0;
      r -= p.right[i] ?? 0;
    }
    num += l * l + r * r;
    den += song.left[i] ** 2 + song.right[i] ** 2;
  }
  return 10 * Math.log10(Math.max(num, 1e-20) / Math.max(den, 1e-20));
}
