/**
 * Clips played at another speed or pitch: the engine's stretched copy of
 * their source, kept while a clip in the project uses it. Until a copy is
 * ready the player plays the source faster or slower, like tape, so a change
 * is heard at once; renders wait for every copy.
 */

import { stretchAudio } from "../engine/stretch";
import { clipSpeed, isStretched, type Clip, type Project } from "./model";
import { sourceAudio } from "./sources";

const made = new Map<string, AudioBuffer>();
const making = new Map<string, Promise<void>>();
const failed = new Set<string>();

/** Which copy a clip plays: its source at its speed and pitch, rounded so a speed shown alike is made once. */
const key = (c: Clip) => `${c.sourceId}|${clipSpeed(c).toFixed(5)}|${(c.semitones ?? 0).toFixed(2)}`;

/** The clip's stretched copy, if it's ready. */
export const stretchedAudio = (c: Clip) => made.get(key(c));

async function make(c: Clip, k: string): Promise<void> {
  const b = sourceAudio(c.sourceId)?.buffer;
  if (!b) return;
  const left = b.getChannelData(0);
  const right = b.numberOfChannels > 1 ? b.getChannelData(1) : left;
  const out = await stretchAudio(left, right, b.sampleRate, clipSpeed(c), c.semitones ?? 0);
  const channels = Math.min(2, b.numberOfChannels);
  const copy = new AudioBuffer({
    length: Math.max(1, out.left.length),
    numberOfChannels: channels,
    sampleRate: b.sampleRate,
  });
  copy.copyToChannel(out.left, 0);
  if (channels > 1) copy.copyToChannel(out.right, 1);
  made.set(k, copy);
}

/**
 * Starts making each copy the project's clips need that isn't made, and
 * forgets copies nothing uses any more. `onReady` is called as each is done.
 * Returns how many are being made.
 */
export function prepareStretches(p: Project, onReady: () => void): number {
  const wanted = new Map<string, Clip>();
  for (const t of p.tracks) for (const c of t.clips) if (isStretched(c)) wanted.set(key(c), c);
  for (const k of made.keys()) if (!wanted.has(k)) made.delete(k);
  for (const [k, c] of wanted) {
    if (made.has(k) || making.has(k) || failed.has(k)) continue;
    const job = make(c, k)
      .catch(() => void failed.add(k))
      .finally(() => {
        making.delete(k);
        onReady();
      });
    making.set(k, job);
  }
  return making.size;
}

/** Whether any clip's copy could not be made (the browser ran out of memory). */
export const stretchFailed = () => failed.size > 0;

/** Waits until every stretched clip in the project has its copy, for rendering. */
export async function allStretched(p: Project): Promise<void> {
  prepareStretches(p, () => {});
  await Promise.all(making.values());
}
