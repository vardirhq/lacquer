/**
 * Recording, as in most DAWs: arm a track (R on its header), press Record
 * (or the R key) and play along; Space or Record again stops. Without an
 * armed track, Record makes a new one; New track adds an empty one, armed. A bar of clicks counts in, the other
 * tracks play, and the take is moved earlier by the latency the browser
 * reports plus the offset in the recording settings, so it lands where it
 * was played. Each take is one step to undo, and is saved as a WAV file.
 */

import { encodeWav } from "../../lib/audio";
import { $ } from "../../lib/dom";
import { num } from "../../lib/format";
import { checkpoint } from "../../studio/history";
import { emptyTrack, newId, secondsPerBar, type Track } from "../../studio/model";
import { prefs } from "../../studio/prefs";
import { Recorder, type Take } from "../../studio/recorder";
import { addSource } from "../../studio/sources";
import { changed, studio } from "../../studio/state";
import { putSourceFile } from "../../studio/store";
import { setInputLevel } from "./mixer";
import { status } from "./status";
import { onTick, setPlayingUi } from "./transport";

/** The longest take, in seconds; recording stops by itself after this. */
const MAX_TAKE_S = 3600;
/** Takes shorter than this are dropped, in seconds. */
const MIN_TAKE_S = 0.05;

let recorder: Recorder | undefined;
let take: { track: Track; pos: number; el: HTMLElement } | undefined;

export const rec = () => (recorder ??= new Recorder(studio.player.audioContext()));

/** Opens the input, saying why if it can't be. */
export async function openInput(): Promise<boolean> {
  if (rec().open) return true;
  try {
    await rec().openInput(prefs.inputId);
    return true;
  } catch (e) {
    const denied = e instanceof DOMException && e.name === "NotAllowedError";
    status(
      denied
        ? "Recording needs the microphone. Allow it in the browser's address bar, then try again."
        : "Couldn't open the audio input. Check that it's connected, or choose another in the recording settings.",
    );
    return false;
  }
}

export async function toggleArm(t: Track): Promise<void> {
  if (studio.stopRecording || t.kind === "instrument") return;
  const arming = studio.armed !== t.id;
  studio.armed = arming ? t.id : "";
  if (!arming) rec().close();
  else if (!(await openInput())) studio.armed = "";
  changed(false);
}

/** "Audio 3": the first number no track's name uses yet. */
function newTrackName(): string {
  const names = new Set(studio.project.tracks.map((t) => t.name));
  let n = studio.project.tracks.length + 1;
  while (names.has(`Audio ${n}`)) n++;
  return `Audio ${n}`;
}

/** Adds an empty audio track and arms it, ready to record onto. One step to undo. */
export async function newTrack(): Promise<void> {
  if (studio.stopRecording) return;
  checkpoint();
  const t = emptyTrack(newTrackName());
  studio.project.tracks.push(t);
  studio.selected = t.id;
  changed();
  status(`Added “${t.name}”, armed for recording. Press Record to record onto it.`);
  if (studio.armed !== t.id) await toggleArm(t);
}

/** The growing red box on the armed track's lane while recording. */
function showTake(): void {
  if (!take) return;
  const lane = document.querySelector(`.track-row[data-track="${take.track.id}"] .lane`);
  if (lane && !take.el.isConnected) lane.append(take.el);
  const pps = studio.pxPerSecond;
  take.el.style.left = `${take.pos * pps}px`;
  take.el.style.width = `${Math.max(0, studio.player.position() - take.pos) * pps}px`;
}

function setRecordingUi(on: boolean): void {
  $("record").classList.toggle("recording", on);
  $("record").setAttribute("aria-pressed", String(on));
}

export async function startRecording(): Promise<void> {
  const { player, project: p } = studio;
  if (player.playing) player.pause();
  checkpoint();
  let track = p.tracks.find((t) => t.id === studio.armed);
  if (!track) {
    track = emptyTrack(newTrackName());
    p.tracks.push(track);
    studio.armed = studio.selected = track.id;
    changed();
  }
  if (!(await openInput())) return;
  const pos = Math.max(0, player.position());
  const countIn = prefs.countIn ? secondsPerBar(p) : 0;
  player.clicks = { on: prefs.metronome, until: pos };
  rec().start();
  await player.play(p, pos - countIn, pos + MAX_TAKE_S, false);
  const el = document.createElement("div");
  el.className = "clip recording";
  take = { track, pos, el };
  studio.stopRecording = stopRecording;
  setRecordingUi(true);
  setPlayingUi(true);
  status(countIn ? `Recording on “${track.name}” after one bar…` : `Recording on “${track.name}”…`);
}

/** Puts a take on its track: dropping what came before the record position, after moving it back by the latency. */
function keep(t: Take, track: Track, pos: number, latency: number): number {
  const seg = studio.player.started()!;
  const rate = t.sampleRate;
  const firstAt = seg.from + (t.first / rate - seg.at) - latency;
  const skip = Math.max(0, Math.round((pos - firstAt) * rate));
  const length = t.channels[0].length - skip;
  if (length < rate * MIN_TAKE_S) return 0;
  const buffer = studio.player.audioContext().createBuffer(t.channels.length, length, rate);
  t.channels.forEach((c, i) => buffer.copyToChannel(c.subarray(skip), i));
  const id = newId();
  addSource(id, buffer);
  const n = studio.project.sources.filter((s) => s.name.startsWith(`${track.name} take`)).length + 1;
  const name = `${track.name} take ${n}.wav`;
  studio.project.sources.push({ id, name, duration: buffer.duration, sampleRate: rate, channels: t.channels.length });
  const clip = { id: newId(), sourceId: id, start: firstAt + skip / rate, offset: 0, duration: buffer.duration };
  track.clips.push({ ...clip, gain: 1, fadeIn: 0, fadeOut: 0 });
  const [left, right] = [t.channels[0].subarray(skip), (t.channels[1] ?? t.channels[0]).subarray(skip)];
  putSourceFile(id, encodeWav({ left, right, sampleRate: rate })).catch(() =>
    status("Couldn't save the take in this browser. Its storage may be full."),
  );
  return buffer.duration;
}

export async function stopRecording(): Promise<void> {
  if (!take) return;
  const { track, pos, el } = take;
  studio.stopRecording = undefined;
  studio.player.pause();
  const captured = await rec().stop();
  take = undefined;
  el.remove();
  setRecordingUi(false);
  setPlayingUi(false);
  studio.player.clicks = { on: prefs.metronome, until: -Infinity };
  const latency = studio.player.outputDelay() + rec().inputDelay + prefs.latencyMs / 1000;
  const seconds = captured ? keep(captured, track, pos, latency) : 0;
  changed();
  status(
    seconds
      ? `Recorded ${num(seconds, 1)} s on “${track.name}”, moved ${Math.round(latency * 1000)} ms earlier for latency.`
      : "Nothing was recorded. Check the input in the recording settings.",
  );
}

export function toggleRecord(): void {
  void (studio.stopRecording ? studio.stopRecording() : startRecording());
}

export function initRecord(): void {
  $("record").addEventListener("click", toggleRecord);
  for (const id of ["new-track", "new-track-empty", "m-new-track"])
    $(id).addEventListener("click", () => void newTrack());
  $("studio-app").addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-action=arm]");
    const id = b?.closest<HTMLElement>("[data-track]")?.dataset.track;
    const t = studio.project.tracks.find((x) => x.id === id);
    if (t) void toggleArm(t);
  });
  onTick(showTake);
  // A take that reaches the longest length stops like a press of Stop.
  const ended = studio.player.onEnded;
  studio.player.onEnded = () => (studio.stopRecording ? void studio.stopRecording() : ended());
  setInputLevel((id) => (id === studio.armed && take ? rec().level() : undefined));
}
