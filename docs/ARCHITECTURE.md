# Architecture

Lacquer is a static website. The browser decodes the audio file, a Rust engine compiled to WebAssembly renders the master offline, and the page plays both versions for comparison and exports a WAV.

```
file ──► decode (Web Audio) ──► engine.master() ──► A/B player ──► WAV export
                                   │
                                   ├─ analysis: BS.1770 loudness, true peak, LRA (ebur128)
                                   └─ chain: tone match (optional) ─► mono low end ─► glue compression ─► gain to target ─► limiter
                                                                                                                 └ planned ┘
```

## Engine (`engine/`)

- `analysis.rs` measures integrated loudness, loudness range, true peak and sample peak.
- `oversample.rs` finds true (inter-sample) peaks by evaluating a 4× windowed-sinc reconstruction between samples. Stretches that provably can't reach the ceiling are skipped, which keeps it fast.
- `limiter.rs` is an offline look-ahead limiter driven by those true peaks. Because whole files are rendered, it can look ahead freely without adding latency.
- `spectrum.rs` measures a track's long-term tonal balance: the average spectrum of its mid (L+R) and side (L−R) signals, in 31 one-third-octave bands.
- `eq.rs` turns the difference between a mix's and a reference's balance into a gentle EQ curve (levelled, smoothed, capped at ±6 dB, no boosts below 30 Hz) and applies it to mid and side as a linear-phase FIR filter.
- `stereo.rs` makes the low end mono: it low-passes the side signal with a Butterworth filter run forward and backward (zero phase, mirrored edges) and subtracts that from the side, so the mid, and with it the mono sum, is untouched. Bass that is already mono is left alone.
- `compressor.rs` is the glue compressor: a feed-forward, soft-knee design with a smooth attack/release detector, stereo-linked, listening through a 90 Hz high-pass so bass doesn't make the mix pump. Its threshold sits a few dB below the track's louder passages, so the same setting suits quiet and loud mixes.
- `chain.rs` optionally applies tone matching first, then mono low end, then glue compression, then applies gain toward the loudness target, limits, then measures loudness and true peak with the BS.1770 meter. It corrects the gain and, if true peaks slipped over, lowers the limiter's internal ceiling, for up to six passes. A result is only accepted if its measured true peak is at or under the ceiling.
- `wasm.rs` holds the JavaScript bindings. Everything else is plain Rust and tested natively with `cargo test`.

## Web (`web/`)

- `worker.ts` runs the engine in a Web Worker, so the page stays responsive. It reports the input measurement, each render pass, and the finished master. `protocol.ts` defines those messages.
- `audio.ts` handles decoding (at the WAV file's own sample rate when possible), waveform levels, 24-bit WAV export, and a player that switches between versions at the same position and supports seeking.
- `main.ts` drives the three screens: empty (drop a file, pick settings), mastering (live progress) and results (A/B with loudness matching, meters, summary, download).
- `style.css` holds the "studio hardware" look. Gold always means the original and orange the master. Fonts are bundled (Fontsource), so nothing is fetched from third parties.

## Design rules

- Processing stays local. No feature may require uploading audio.
- Every processing stage must report what it did, so the UI can explain the result.
- New DSP stages come with tests on synthetic signals.
