/**
 * Changing the tempo. Clips of notes, and audio clips that follow the tempo,
 * keep their place in the bars: they move and change length with the grid,
 * and the audio is played faster or slower to fit (see stretched.ts). Other
 * audio clips stay where they are in seconds, as recorded. Automation keeps
 * its place in the bars too.
 */

import { rescaleAutomation } from "./automation";
import { clipSpeed, type Clip, type Project } from "./model";

/** Fits a clip that keeps its place in the bars to a tempo `scale` times as slow. */
function rescale(c: Clip, scale: number): void {
  c.start *= scale;
  c.duration *= scale;
  c.fadeIn *= scale;
  c.fadeOut *= scale;
  if (!c.notes) return;
  c.offset *= scale;
  for (const n of c.notes) {
    n.start *= scale;
    n.length *= scale;
  }
}

/** Sets the project's tempo, in BPM. */
export function setTempo(p: Project, bpm: number): void {
  const scale = p.tempo / bpm;
  if (scale === 1) return;
  for (const t of p.tracks) {
    for (const c of t.clips) {
      if (!c.notes && c.tempo === undefined) continue;
      rescale(c, scale);
      if (c.tempo !== undefined) c.speed = bpm / c.tempo;
    }
  }
  for (const t of p.tracks) rescaleAutomation(t, scale);
  p.cycle.start *= scale;
  p.cycle.end *= scale;
  p.tempo = bpm;
}

/** Makes an audio clip follow the tempo from now on, at the speed it plays at now; or stop following. */
export function followTempo(p: Project, c: Clip, on: boolean): void {
  if (on) c.tempo = p.tempo / clipSpeed(c);
  else delete c.tempo;
}

/** Sets an audio clip's speed, keeping its start; it gets longer or shorter. */
export function setSpeed(c: Clip, speed: number): void {
  const scale = clipSpeed(c) / speed;
  c.duration *= scale;
  c.fadeIn *= scale;
  c.fadeOut *= scale;
  c.speed = speed;
}
