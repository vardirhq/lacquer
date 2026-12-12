/**
 * MIDI keyboards, through Web MIDI (Chrome, Edge, Firefox and Opera; not
 * Safari): notes and the sustain pedal from every connected input, on any
 * channel. The browser asks once before a page can use MIDI devices.
 */

export interface MidiHandlers {
  noteOn: (pitch: number, velocity: number, age: number) => void;
  noteOff: (pitch: number, age: number) => void;
  pedal: (down: boolean) => void;
}

const SUSTAIN_CC = 64;

let access: MIDIAccess | undefined;
const listening = new WeakSet<MIDIInput>();
let handlers: MidiHandlers | undefined;

export const midiSupported = () => typeof navigator.requestMIDIAccess === "function";

/** The names of the connected MIDI inputs. */
export const midiInputs = () => (access ? [...access.inputs.values()].map((i) => i.name ?? "MIDI input") : []);

function handle(e: MIDIMessageEvent, h: MidiHandlers): void {
  const d = e.data;
  if (!d || d.length < 2) return;
  const kind = d[0] & 0xf0;
  // How long ago the key was pressed: the message's time is on the page's clock.
  const age = Math.max(0, (performance.now() - e.timeStamp) / 1000);
  if (kind === 0x90 && d[2] > 0) h.noteOn(d[1], d[2], age);
  else if (kind === 0x80 || kind === 0x90) h.noteOff(d[1], age);
  else if (kind === 0xb0 && d[1] === SUSTAIN_CC) h.pedal(d[2] >= 64);
}

/** Whether the page may already use MIDI devices, without asking. */
export async function midiAllowed(): Promise<boolean> {
  try {
    return (await navigator.permissions.query({ name: "midi" as PermissionName })).state === "granted";
  } catch {
    return false;
  }
}

/** Listens to inputs not yet listened to; each input is listened to once, however often this runs. */
function attach(changed: (names: string[]) => void): void {
  for (const input of access!.inputs.values()) {
    if (listening.has(input)) continue;
    listening.add(input);
    input.addEventListener("midimessage", (e) => handlers && handle(e, handlers));
  }
  changed(midiInputs());
}

/** Listens to every MIDI input, and to ones plugged in later. Calls `changed` with the inputs' names. */
export async function connectMidi(h: MidiHandlers, changed: (names: string[]) => void): Promise<string[]> {
  handlers = h;
  if (!access) {
    access = await navigator.requestMIDIAccess();
    access.addEventListener("statechange", () => attach(changed));
  }
  attach(changed);
  return midiInputs();
}
