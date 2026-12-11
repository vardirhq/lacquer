# Architecture

Lacquer is a static website with one page per tool: the home page (`index.html`), mastering (`master.html`), the Analyzer (`analyze.html`) and the listening test (`listen.html`). On the mastering page the browser decodes the audio file, a Rust engine compiled to WebAssembly renders the master offline, and the page plays both versions for comparison and exports a WAV.

```
file ──► decode (Web Audio) ──► engine.listen() ──► engine.master() ──► A/B player ──► WAV export
                                   │                      │                  ▲
                                   │                      │                  └─ Adjust panel re-masters with new settings
                                   ├─ profile: features + genre ─► style ─► plan (settings)
                                   └─ chain: tone (auto EQ or reference) ─► mono low end ─► width ─► multiband ─► glue ─► gain to target ─► limiter
```

## Engine (`engine/`)

- `analysis.rs` measures integrated loudness, loudness range, true peak and sample peak.
- `oversample.rs` finds true (inter-sample) peaks by evaluating a 4× windowed-sinc reconstruction between samples. Stretches that provably can't reach the ceiling are skipped, which keeps it fast.
- `limiter.rs` is an offline look-ahead limiter driven by those true peaks. Because whole files are rendered, it can look ahead freely without adding latency.
- `spectrum.rs` measures a track's long-term tonal balance: the average spectrum of its mid (L+R) and side (L−R) signals, in 31 one-third-octave bands.
- `eq.rs` turns the difference between a mix's and a reference's balance into a gentle EQ curve (levelled, smoothed, capped at ±6 dB, no boosts below 30 Hz) and applies it to mid and side as a linear-phase FIR filter.
- `stereo.rs` makes the low end mono: it low-passes the side signal with a Butterworth filter run forward and backward (zero phase, mirrored edges) and subtracts that from the side, so the mid, and with it the mono sum, is untouched. Bass that is already mono is left alone.
- `width.rs` widens the stereo image on request: it raises the side signal above 300 Hz (split with the same zero-phase filter) by 2 or 4 dB, so the mid and the mono sum are untouched. It stops when the side would come within 3 dB of the mid, so an already wide mix is widened less or not at all. Auto mode leaves the width as mixed.
- `filters.rs` holds the Butterworth filters the other stages share: a causal high-pass and a zero-phase low-pass. `dynamics.rs` holds what the compressors share: the soft-knee gain curve, the smooth attack/release detector, and the 50 ms window levels a threshold is taken from.
- `multiband.rs` splits the mix at 150 Hz and 4 kHz (the bands add back up to the input exactly), and compresses each band stereo-linked, with a threshold just above that band's louder moments and at most 6 dB of reduction. It catches what stands out in one band, such as a boomy bass note or a harsh cymbal, without touching the rest.
- `compressor.rs` is the glue compressor: a feed-forward, soft-knee design with a smooth attack/release detector, stereo-linked, listening through a 90 Hz high-pass so bass doesn't make the mix pump. Its threshold sits a few dB below the track's louder passages, so the same setting suits quiet and loud mixes.
- `profile.rs` listens to a mix: loudness and peak-to-loudness ratio, tonal tilt (dB per octave, 100 Hz–10 kHz), sub-bass and air shares, beat strength and tempo (autocorrelation of spectral flux), and stereo and bass width. From these, and from `genre.rs` when it is clear, it picks one of four broad styles and the settings that suit it. Its loudness is the style's level (−14 LUFS for acoustic and pop, −11 for rock and beat-driven), or the next step up for a mix that is already louder: auto mode never turns a mix down. Rules and ranges were calibrated on 54 freely licensed releases; `examples/features.rs` prints the features of a track for that kind of work, and `examples/survey.rs` measures released music for the genre survey (`scripts/survey/`, results in `docs/survey/`).
- `genre.rs` hears which genres a mix sounds like. It takes 32 passages of 0.96 s spread across the track, brought to −14 LUFS (the classifier's answers shift with level), converts them to 16 kHz mono (`resample.rs`, a polyphase windowed-sinc filter) and to YAMNet's log-mel input (`melspec.rs`: 25 ms frames every 10 ms, 64 mel bands from 125 Hz to 7.5 kHz), and averages the genre scores of `yamnet.rs`. That is YAMNet, a MobileNet v1 trained by Google on AudioSet (Apache-2.0), cut down to its 60 music genre classes with 8-bit weights; `scripts/yamnet/convert.py` makes the weights file and `web/src/models/` holds it. Each genre counts toward one of the four styles, or none (regional, seasonal and mood classes). `profile::detect` follows the genres when one family has more than half of the evidence and the features otherwise; `examples/genre.rs` prints both for a track. Classifying takes about half a second in the browser.
- `auto_tone.rs` is the automatic EQ. It compares the mix's mid spectrum with the median of released music in its style's family (`targets.rs`, generated by `scripts/survey/targets.py` from the genre survey in `docs/survey/`), both levelled from 100 Hz to 10 kHz, smooths the difference so only shapes about two octaves wide remain, and covers 40% of it, at most ±3 dB. Each band moves less where releases disagree (the interquartile range is above 6 dB, as in the low end of acoustic music), a low band more than 18 dB short counts as missing and isn't boosted, and nothing above 16 kHz changes. On the survey's clips it moves a typical band by 1 to 1.5 dB.
- `chain.rs` scales the EQ curve and both compressors by the intensity setting (0–1.5, 1 as designed): the EQ's gains in dB are multiplied, within its caps, and each compressor's slope above threshold is multiplied, never steeper than 5:1 (`dynamics::scaled_ratio`). It optionally applies tone matching or auto tone first, then mono low end, then stereo width, then multiband compression, then glue compression, then applies gain toward the loudness target, limits, then measures loudness and true peak with the BS.1770 meter. It corrects the gain and, if true peaks slipped over, lowers the limiter's internal ceiling, for up to six passes. A result is only accepted if its measured true peak is at or under the ceiling.
- `inspect.rs` adds what the Analyzer needs beyond `features.rs`: how much quieter the mono fold-down is (about 0 dB for a mono-safe mix, 3 dB for unrelated channels, far more when left and right cancel), left-right correlation, runs of three or more samples at full scale (single full-scale samples are common in clean masters and aren't counted), crest factor, the side level per band, and each style's tonal range from `targets.rs`, levelled like a mix so the two can be drawn together.
- `wasm.rs` holds the JavaScript bindings (`wasm_inspect.rs` those of the Analyzer: `inspect()` and `style_ranges()`), and the genre model once the page has loaded it (`load_genre_model`). The engine is built with WebAssembly SIMD (`engine/.cargo/config.toml`). Everything else is plain Rust and tested natively with `cargo test`.

## Web (`web/`)

- `engine/worker.ts` runs the engine in a Web Worker, so the page stays responsive. For a new file it fetches the genre model (cached by the browser; `ui/load.ts` starts the download while the file decodes), listens first, reports what it heard and the settings it picked, then masters; for an adjustment it masters with the settings given. `engine/protocol.ts` defines the messages and the settings model; `engine/run.ts` starts and replaces jobs.
- `lib/audio.ts` decodes at the file's own sample rate when `lib/rate.ts` can read it from the header (WAV, FLAC, or MP3, where four frames in a row must agree so stray bytes in cover art can't pass for one), and otherwise lets the browser pick. It also computes waveform levels, writes WAV at 24 bits, or at 16 bits with TPDF dither (so rounding to 16 bits adds a steady, very quiet hiss rather than distortion on fades), and plays both versions at the same position, swapping in a new master without stopping.
- `state.ts` holds the app's state: the file, the reference, what Lacquer heard, the settings and the current master.
- `ui/` has one module per screen or panel: `load` and `reference` (getting audio in), `processing` (the first master, with live stages), `results` (meters and download), `heard` and `summary` (the plain-language report), `tone` and `chart` (the EQ panel), `adjust` (changing settings re-masters in place, debounced), `playback` (A/B, loudness matching, transport) and `wave` (waveforms).
- `styles/` holds the "studio hardware" look, split into base, components, views and motion. Gold always means the original and orange the master. Fonts are bundled (Fontsource), so nothing is fetched from third parties. The logo (`public/logo.svg`) is a disc with its groove being cut, beside the wordmark drawn from Space Grotesk's outlines (SIL Open Font License), with the q's tail cut at the needle's angle; `public/favicon.svg` uses a simpler one-turn groove that stays clear at 16 px.

### The home page (`index.html`)

`ui/home.ts` lists the tools and takes a file. `lib/handoff.ts` keeps that file in the browser's IndexedDB until the chosen tool's page takes it (the address carries `?from=`), so nothing is uploaded and the file doesn't have to be chosen again. `lib/recent.ts` keeps the names of recent files and what was done to them in `localStorage`; the mastering page and the Analyzer add to it. `lib/drop.ts` is the file button and whole-page drop that every page shares.

### The Analyzer (`analyze.html`)

- `engine/inspect.ts` and `engine/inspect-worker.ts` run `inspect()` in a worker, with the genre model (`engine/genre-model.ts`, shared with the mastering worker), and copy out every style's ranges.
- `ui/analyze/checks.ts` turns the measurements into checks (loudness, peaks and clipping, dynamics, mono, tone), each good, worth a look, or to fix, with the thresholds named at the top of the file. `ui/analyze/report.ts` draws them, the tone chart (the track minus the genre's median, over the middle half of releases) and every measurement. The genre to compare with can be changed. `ui/analyze/page.ts` runs the page.

### The listening test (`listen.html`)

A second page, built from the same styles, for blind comparisons of finished masters. It doesn't run the mastering engine.

- `lib/blind.ts` groups files named `Mix - Version` into trials, shuffles them with a cryptographic random source, and summarises scores (mean and 95% interval) on the MUSHRA-style 0–100 scale.
- `engine/measure.ts` and `engine/measure-worker.ts` measure each version's loudness (BS.1770) with the engine's analysis in a worker. `ui/listen/prepare.ts` turns every version down to the quietest one.
- `lib/align.ts` lines the versions up: first by matching onset curves (2 ms steps, up to ±1 s), then, when the sample rates agree, by comparing the waveforms sample by sample around that estimate.
- `lib/switcher.ts` plays every version in sync and crossfades between them in 15 ms, so a switch doesn't click.
- `lib/results-log.ts` keeps finished sessions in `localStorage` and writes them out as CSV.
- `ui/listen/` has one module per view: `setup`, `trial`, `done` and the results `log`. `listen-state.ts` holds the test's state, and `styles/listen.css` its layout.

### Studio (`studio.html`, preview)

A multitrack editor, built for mixing audio first; MIDI may come later. It plays with Web Audio directly and doesn't run the engine yet. The layout follows the usual DAW conventions, so it feels familiar: a control bar with the transport and a display (bar and beat, time, tempo, time signature), an inspector for the selected track on the left, tracks in the middle with a ruler in bars and beats and a cycle range above it, and a mixer below. The keys are the common ones (Space, R, K, Return, C, I, X, M, S, and ⌘ or Ctrl with Z, T and D).

- `studio/model.ts` is the project: sources (imported files), tracks (`kind: "audio"`, volume, pan, mute, solo) and clips (where a stretch of a source sits on the timeline). Edits never change the audio itself.
- `studio/store.ts` saves the project and the original files in IndexedDB (`lib/idb.ts`, shared with the home page's hand-off), so a reload reopens it. `studio/sources.ts` decodes each file once and keeps the audio and its waveform levels in memory.
- `studio/edit.ts` holds the clip edits (move, trim, split, fade, duplicate, delete) as plain changes to the project. `studio/history.ts` keeps undo and redo: before each edit the project is copied as JSON (the audio never changes, so copies are small). A removed track's audio stays stored until the project is next opened, so the removal can be undone.
- `studio/fx-model.ts` holds the effect settings (each track's EQ, compressor and reverb send, and the shared reverb); `studio/fx.ts` makes them Web Audio nodes. An effect that is off is set flat (0 dB EQ, a 1:1 compressor) rather than unplugged, so switching it never clicks. The reverb is a convolver; its impulse response is made from decaying noise that darkens as it fades, set by decay and tone.
- `studio/recorder.ts` records: an AudioWorklet copies the input (with echo cancellation, noise suppression and automatic gain off) on the playback clock, noting the frame each block was captured at. `ui/studio/record.ts` turns a take into a clip: its timeline position is where playback stood when the first block arrived, moved earlier by the output and input latency the browser reports plus the offset in the recording settings (`studio/prefs.ts`, kept per device), and anything before the record position (the count-in) is dropped. `studio/metronome.ts` schedules clicks a quarter second ahead of the playhead, so they follow cycle jumps and last as long as recording does.
- `studio/player.ts` plays the project: every clip is scheduled to the sample on one clock, with its fades as gain ramps, through each track's effects, fader, pan, level meter and reverb send into the master fader; the reverb returns through a strip of its own. Playback is a run of segments, so in cycle mode the next pass is queued 0.3 s before the current one ends and loops without a gap. `studio/state.ts` holds the project and saves it shortly after each change.
- `ui/studio/` draws it: `timeline` (track rows, clips and their waveforms, the playhead), `ruler` (bars, beats, the grid and the cycle range), `cycle`, `clips` (dragging to move, trim and fade), `commands` (split, duplicate, delete, undo, redo, snap), `tracks` (the headers), `strip` (a channel strip with its effect slots and send, drawn by `mixer` and `inspector`), `fx-window`, `fx-params` and `fx-curve` (the effect window, its sliders and the EQ curve), `controls` (one set of listeners for every fader and button, so a fader moved in one place moves everywhere), `transport` (play, seek, zoom, the display), `record` and `rec-settings`, `panels`, `keys` and `page`, which adds files and reopens the last project.

See [CODE_STYLE.md](CODE_STYLE.md) for the rules that keep this tidy.

## Design rules

- Processing stays local. No feature may require uploading audio.
- Every processing stage must report what it did, so the UI can explain the result.
- New DSP stages come with tests on synthetic signals.
