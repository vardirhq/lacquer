/**
 * Reads Standard MIDI Files (.mid): every track's notes in seconds, following
 * the file's tempo changes, with the sustain pedal folded into the notes'
 * lengths, and each part's channel and General MIDI program.
 */

import type { Note } from "./model";

export interface MidiPart {
  name: string;
  channel: number;
  /** General MIDI program, 0–127: which instrument the file asks for. */
  program: number;
  notes: Note[];
}

export interface MidiSong {
  /** The first tempo, in beats per minute, and beats per bar. */
  tempo: number;
  beatsPerBar: number;
  parts: MidiPart[];
}

interface Event {
  tick: number;
  /** Status byte, with the channel; 0xff for meta events. */
  status: number;
  a: number;
  b: number;
  meta?: { type: number; data: Uint8Array };
}

const DEFAULT_US_PER_BEAT = 500_000;
const SUSTAIN_CC = 64;

class Reader {
  pos = 0;
  constructor(private bytes: Uint8Array) {}
  u8 = () => this.bytes[this.pos++];
  u16 = () => (this.u8() << 8) | this.u8();
  u32 = () => ((this.u16() << 16) | this.u16()) >>> 0;
  text(n: number): string {
    return String.fromCharCode(...this.take(n));
  }
  take(n: number): Uint8Array {
    const out = this.bytes.subarray(this.pos, this.pos + n);
    this.pos += n;
    return out;
  }
  /** A variable-length number: seven bits a byte, high bit set on all but the last. */
  varLen(): number {
    let n = 0;
    for (let i = 0; i < 4; i++) {
      const b = this.u8();
      n = (n << 7) | (b & 0x7f);
      if (!(b & 0x80)) break;
    }
    return n;
  }
  get done(): boolean {
    return this.pos >= this.bytes.length;
  }
}

/** How many data bytes a channel message has, by its high nibble. */
const DATA_BYTES: Record<number, number> = { 0x8: 2, 0x9: 2, 0xa: 2, 0xb: 2, 0xc: 1, 0xd: 1, 0xe: 2 };

function readTrack(r: Reader, end: number): Event[] {
  const events: Event[] = [];
  let tick = 0;
  let running = 0;
  while (r.pos < end && !r.done) {
    tick += r.varLen();
    let status = r.u8();
    if (status < 0x80) {
      status = running;
      r.pos--;
    }
    if (status === 0xff) {
      const type = r.u8();
      events.push({ tick, status, a: 0, b: 0, meta: { type, data: r.take(r.varLen()) } });
    } else if (status === 0xf0 || status === 0xf7) {
      r.take(r.varLen());
    } else {
      const count = DATA_BYTES[status >> 4];
      if (!count) throw new Error("Not a MIDI file");
      running = status;
      events.push({ tick, status, a: r.u8(), b: count === 2 ? r.u8() : 0 });
    }
  }
  r.pos = end;
  return events;
}

/** Turns ticks into seconds, through every tempo change in the file. */
function clock(tracks: Event[][], division: number): (tick: number) => number {
  if (division & 0x8000) {
    const perSecond = (256 - (division >> 8)) * (division & 0xff);
    return (tick) => tick / perSecond;
  }
  const changes = tracks
    .flat()
    .filter((e) => e.meta?.type === 0x51)
    .map((e) => ({ tick: e.tick, us: (e.meta!.data[0] << 16) | (e.meta!.data[1] << 8) | e.meta!.data[2] }));
  changes.sort((x, y) => x.tick - y.tick);
  const marks = [{ tick: 0, seconds: 0, us: DEFAULT_US_PER_BEAT }];
  for (const c of changes) {
    const last = marks[marks.length - 1];
    marks.push({ tick: c.tick, seconds: last.seconds + ((c.tick - last.tick) * last.us) / 1e6 / division, us: c.us });
  }
  return (tick) => {
    let m = marks[0];
    for (const x of marks) if (x.tick <= tick) m = x;
    return m.seconds + ((tick - m.tick) * m.us) / 1e6 / division;
  };
}

/** The ticks a channel's sustain pedal is held down between. */
function pedalSpans(events: Event[], channel: number): [number, number][] {
  const spans: [number, number][] = [];
  let down = -1;
  for (const e of events) {
    if (e.status !== (0xb0 | channel) || e.a !== SUSTAIN_CC) continue;
    if (e.b >= 64 && down < 0) down = e.tick;
    else if (e.b < 64 && down >= 0) {
      spans.push([down, e.tick]);
      down = -1;
    }
  }
  if (down >= 0) spans.push([down, Infinity]);
  return spans;
}

/** One channel's notes from one track, as [pitch, velocity, on tick, off tick]. */
function channelNotes(events: Event[], channel: number): [number, number, number, number][] {
  const open = new Map<number, [number, number][]>();
  const notes: [number, number, number, number][] = [];
  const pedal = pedalSpans(events, channel);
  for (const e of events) {
    const kind = e.status >> 4;
    if ((e.status & 0xf) !== channel || (kind !== 0x8 && kind !== 0x9)) continue;
    if (kind === 0x9 && e.b > 0) {
      open.set(e.a, [...(open.get(e.a) ?? []), [e.tick, e.b]]);
      continue;
    }
    const on = open.get(e.a)?.shift();
    if (!on) continue;
    const held = pedal.find(([d, u]) => e.tick >= d && e.tick < u);
    notes.push([e.a, on[1], on[0], held ? held[1] : e.tick]);
  }
  return notes;
}

function partsOf(events: Event[], seconds: (t: number) => number, index: number): MidiPart[] {
  const name = new TextDecoder().decode(events.find((e) => e.meta?.type === 0x03)?.meta?.data) || `MIDI ${index + 1}`;
  const channels = [...new Set(events.filter((e) => e.status >> 4 === 0x9).map((e) => e.status & 0xf))];
  const end = events.reduce((last, e) => Math.max(last, e.tick), 0);
  return channels.map((channel) => {
    const program = events.find((e) => e.status === (0xc0 | channel))?.a ?? 0;
    const notes = channelNotes(events, channel).map(([pitch, velocity, on, off]) => {
      const start = seconds(on);
      return { pitch, velocity, start, length: Math.max(0.01, seconds(Math.min(off, end)) - start) };
    });
    return { name: channels.length > 1 ? `${name} ${channel + 1}` : name, channel, program, notes };
  });
}

/** Reads a .mid file. Throws if it isn't one. */
export function readMidi(data: ArrayBuffer): MidiSong {
  const r = new Reader(new Uint8Array(data));
  if (r.text(4) !== "MThd") throw new Error("Not a MIDI file");
  const headerEnd = r.u32() + r.pos;
  r.u16();
  const count = r.u16();
  const division = r.u16();
  r.pos = headerEnd;
  const tracks: Event[][] = [];
  while (!r.done && tracks.length < count) {
    const id = r.text(4);
    const end = r.u32() + r.pos;
    if (id === "MTrk") tracks.push(readTrack(r, end));
    else r.pos = end;
  }
  const seconds = clock(tracks, division);
  const all = tracks.flat();
  const tempo = all.find((e) => e.meta?.type === 0x51)?.meta?.data;
  const us = tempo ? (tempo[0] << 16) | (tempo[1] << 8) | tempo[2] : DEFAULT_US_PER_BEAT;
  const signature = all.find((e) => e.meta?.type === 0x58)?.meta?.data;
  const parts = tracks.flatMap((t, i) => partsOf(t, seconds, i)).filter((p) => p.notes.length > 0);
  return { tempo: Math.round(6e9 / us) / 100, beatsPerBar: signature?.[0] || 4, parts };
}
