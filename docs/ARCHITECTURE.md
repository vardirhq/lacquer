# Architecture

Lacquer is a static website. The browser decodes the audio file, a Rust engine compiled to WebAssembly renders the master offline, and the page plays both versions for comparison and exports a WAV.

```
file ──► decode (Web Audio) ──► engine.master() ──► A/B player ──► WAV export
                                   │
                                   ├─ analysis: BS.1770 loudness, true peak, LRA (ebur128)
                                   └─ chain: gain to target ─► [EQ] ─► [compression] ─► [stereo] ─► limiter
                                                                └──── planned ────┘
```

## Engine (`engine/`)

- `analysis.rs` measures integrated loudness, loudness range, true peak and sample peak.
- `limiter.rs` is an offline look-ahead limiter. Because whole files are rendered, it can look ahead freely without adding latency. Its gain curve is mathematically guaranteed not to exceed the ceiling at the sample level.
- `chain.rs` applies gain toward the loudness target, limits, re-measures and corrects the gain over up to three passes (limiting lowers loudness).
- `wasm.rs` holds the JavaScript bindings. Everything else is plain Rust and tested natively with `cargo test`.

## Web (`web/`)

- `audio.ts` handles decoding (at the WAV file's own sample rate when possible), 24-bit WAV export, and a player that switches between versions at the same position.
- `main.ts` holds the UI.

## Design rules

- Processing stays local. No feature may require uploading audio.
- Every processing stage must report what it did, so the UI can explain the result.
- New DSP stages come with tests on synthetic signals.
