/**
 * The metronome: short clicks on each beat, higher on the first beat of the
 * bar. Clicks are scheduled a little ahead of the playhead, so they follow
 * cycle jumps and can run for as long as recording does.
 */

import { secondsPerBeat, type Project } from "./model";

/** Click pitch in Hz on the first beat and the others, and its length in seconds. */
const ACCENT_HZ = 1760;
const BEAT_HZ = 1320;
const CLICK_S = 0.03;
const LEVEL = 0.35;

/** A stretch of the timeline, `from`–`to` seconds, playing from context time `at`. */
export interface Segment {
  at: number;
  from: number;
  to: number;
}

/** Which beats click: all of them while `on`, otherwise only those before `until` (a count-in). */
export interface ClickRule {
  on: boolean;
  until: number;
}

function click(ctx: AudioContext, out: AudioNode, when: number, accent: boolean): OscillatorNode {
  const osc = ctx.createOscillator();
  osc.frequency.value = accent ? ACCENT_HZ : BEAT_HZ;
  const env = ctx.createGain();
  env.gain.setValueAtTime(LEVEL, when);
  env.gain.exponentialRampToValueAtTime(0.001, when + CLICK_S);
  osc.connect(env).connect(out);
  osc.start(when);
  osc.stop(when + CLICK_S);
  return osc;
}

/**
 * Schedules clicks into `out` that fall after context time `after` and
 * before `horizon`. Returns the clicks made and the time of the last one.
 */
export function scheduleClicks(
  out: AudioNode,
  p: Project,
  segments: Segment[],
  rule: ClickRule,
  window: { after: number; horizon: number },
): { nodes: OscillatorNode[]; last: number } {
  const ctx = out.context as AudioContext;
  const spb = secondsPerBeat(p);
  const nodes: OscillatorNode[] = [];
  let last = window.after;
  for (const seg of segments) {
    const t0 = Math.max(seg.at, window.after + 1e-4);
    const t1 = Math.min(seg.at + seg.to - seg.from, window.horizon);
    if (t1 <= t0) continue;
    const a = seg.from + t0 - seg.at;
    const b = seg.from + t1 - seg.at;
    for (let k = Math.ceil(a / spb - 1e-9); k * spb < b; k++) {
      if (!rule.on && k * spb >= rule.until) continue;
      const when = seg.at + k * spb - seg.from;
      const bar = ((k % p.beatsPerBar) + p.beatsPerBar) % p.beatsPerBar;
      nodes.push(click(ctx, out, when, bar === 0));
      last = Math.max(last, when);
    }
  }
  return { nodes, last };
}
