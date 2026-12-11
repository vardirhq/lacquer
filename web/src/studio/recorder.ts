/**
 * Recording from a microphone or audio interface. An AudioWorklet copies the
 * input, unprocessed (no echo cancellation, noise suppression or automatic
 * gain), on the same clock as playback, and notes the frame each block was
 * captured at, so a take can be lined up with what was playing.
 */

/** The worklet, as source: it collects blocks while on and posts them in batches with their first frame. */
const WORKLET = `
class Capture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.on = false;
    this.blocks = [];
    this.size = 0;
    this.first = -1;
    this.port.onmessage = (e) => {
      this.on = e.data;
      if (!this.on) { this.flush(); this.port.postMessage("done"); }
    };
  }
  process(inputs) {
    const input = inputs[0];
    if (this.on && input && input.length) {
      if (this.first < 0) this.first = currentFrame;
      this.blocks.push(input.map((c) => c.slice()));
      this.size += input[0].length;
      if (this.size >= 16384) this.flush();
    }
    return true;
  }
  flush() {
    if (!this.blocks.length) return;
    const channels = [];
    for (let c = 0; c < this.blocks[0].length; c++) {
      const a = new Float32Array(this.size);
      let o = 0;
      for (const b of this.blocks) { a.set(b[c] || b[0], o); o += b[0].length; }
      channels.push(a);
    }
    this.port.postMessage({ first: this.first, channels }, channels.map((a) => a.buffer));
    this.blocks = [];
    this.size = 0;
    this.first = -1;
  }
}
registerProcessor("lacquer-capture", Capture);
`;

/** A recorded take: its samples and the context frame its first sample was captured at. */
export interface Take {
  first: number;
  channels: Float32Array<ArrayBuffer>[];
  sampleRate: number;
}

interface Batch {
  first: number;
  channels: Float32Array<ArrayBuffer>[];
}

const loadedIn = new WeakSet<AudioContext>();

export class Recorder {
  private stream: MediaStream | undefined;
  private node: AudioWorkletNode | undefined;
  private meter: AnalyserNode | undefined;
  private batches: Batch[] = [];
  private done: (() => void) | undefined;
  private buf = new Float32Array(1024);
  /** The input delay the browser reports for the device, in seconds. */
  inputDelay = 0;

  constructor(private ctx: AudioContext) {}

  get open(): boolean {
    return this.stream !== undefined;
  }

  /** Asks for the input (the browser shows its permission prompt the first time). */
  async openInput(deviceId: string): Promise<void> {
    this.close();
    const raw = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
    const audio = deviceId ? { ...raw, deviceId: { exact: deviceId } } : raw;
    this.stream = await navigator.mediaDevices.getUserMedia({ audio });
    const settings = this.stream.getAudioTracks()[0]?.getSettings() as MediaTrackSettings & { latency?: number };
    this.inputDelay = settings?.latency ?? 0;
    if (!loadedIn.has(this.ctx)) {
      const url = URL.createObjectURL(new Blob([WORKLET], { type: "text/javascript" }));
      await this.ctx.audioWorklet.addModule(url);
      URL.revokeObjectURL(url);
      loadedIn.add(this.ctx);
    }
    const src = this.ctx.createMediaStreamSource(this.stream);
    this.node = new AudioWorkletNode(this.ctx, "lacquer-capture", { numberOfOutputs: 0 });
    this.node.port.addEventListener("message", (e) => (e.data === "done" ? this.done?.() : this.batches.push(e.data)));
    this.node.port.start();
    this.meter = this.ctx.createAnalyser();
    this.meter.fftSize = this.buf.length;
    src.connect(this.node);
    src.connect(this.meter);
  }

  /** The input's peak level over the last few ms, 0–1. */
  level(): number {
    if (!this.meter) return 0;
    this.meter.getFloatTimeDomainData(this.buf);
    let peak = 0;
    for (const x of this.buf) peak = Math.max(peak, Math.abs(x));
    return peak;
  }

  start(): void {
    this.batches = [];
    this.node?.port.postMessage(true, []);
  }

  /** Stops capturing and returns everything captured since `start()`. */
  async stop(): Promise<Take | undefined> {
    if (!this.node) return undefined;
    const finished = new Promise<void>((resolve) => (this.done = resolve));
    this.node.port.postMessage(false, []);
    await Promise.race([finished, new Promise((r) => setTimeout(r, 500))]);
    const batches = this.batches;
    this.batches = [];
    if (batches.length === 0) return undefined;
    const length = batches.reduce((n, b) => n + b.channels[0].length, 0);
    const count = batches[0].channels.length;
    const channels = Array.from({ length: count }, () => new Float32Array(length));
    let at = 0;
    for (const b of batches) {
      channels.forEach((c, i) => c.set(b.channels[i] ?? b.channels[0], at));
      at += b.channels[0].length;
    }
    return { first: batches[0].first, channels, sampleRate: this.ctx.sampleRate };
  }

  /** Lets go of the input, so the browser stops showing it in use. */
  close(): void {
    this.node?.disconnect();
    for (const t of this.stream?.getTracks() ?? []) t.stop();
    this.stream = undefined;
    this.node = undefined;
    this.meter = undefined;
  }
}
