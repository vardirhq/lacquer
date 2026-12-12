/**
 * Choke groups, as on a drum kit: a closed or pedal hi-hat cuts an open
 * hi-hat that is still ringing. Notes are scheduled ahead and not always in
 * order, so both sides are remembered: ringing notes that can be cut, and
 * the times of the notes that cut them. One record per audio context, so a
 * render keeps its own.
 */

/** How fast a cut note dies away: the time constant, in seconds. */
const CUT_S = 0.015;

interface Ringing {
  env: GainNode;
  pitch: number;
  /** When it starts and stops sounding, in context time. */
  from: number;
  until: number;
}

interface ChokeState {
  ringing: Ringing[];
  /** Context times notes were cut at, by the note cut. */
  cuts: Map<number, number[]>;
}

const records = new WeakMap<BaseAudioContext, ChokeState>();

function cut(r: Ringing, at: number): void {
  if (at <= r.from || at >= r.until) return;
  r.env.gain.cancelScheduledValues(at);
  r.env.gain.setTargetAtTime(0, at, CUT_S);
  r.until = at;
}

/** Notes a pack's `chokes` say `pitch` cuts. */
function victims(chokes: { [note: string]: number[] }, pitch: number): number[] {
  return Object.entries(chokes)
    .filter(([, by]) => by.includes(pitch))
    .map(([note]) => Number(note));
}

/** Records a note that was just scheduled: it cuts the notes it chokes, and is cut if it is choked. */
export function choke(chokes: { [note: string]: number[] }, note: Ringing): void {
  const ctx = note.env.context;
  let rec = records.get(ctx);
  if (!rec) records.set(ctx, (rec = { ringing: [], cuts: new Map() }));
  const now = ctx.currentTime;
  rec.ringing = rec.ringing.filter((r) => r.until > now);
  for (const v of victims(chokes, note.pitch)) {
    const times = (rec.cuts.get(v) ?? []).filter((t) => t > now);
    rec.cuts.set(v, [...times, note.from]);
    for (const r of rec.ringing) if (r.pitch === v) cut(r, note.from);
  }
  if (!chokes[note.pitch]) return;
  for (const t of rec.cuts.get(note.pitch) ?? []) cut(note, t);
  rec.ringing.push(note);
}
