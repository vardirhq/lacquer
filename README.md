# Lacquer

**Drop a mix. Get a master. Your music never leaves your computer.**

Lacquer is free, open-source mastering that runs entirely in your browser, along with tools to check a track and
compare masters. There's no upload, no account and no subscription: a Rust engine compiled to WebAssembly does all the
work right in the tab.

### [Try it now → vardirhq.github.io/lacquer](https://vardirhq.github.io/lacquer/)

![Lacquer's results screen: a mastered track with its waveform, an Original/Master switch, and loudness and true-peak meters](docs/images/results.png)

## How it works

1. **Drop a WAV, FLAC or MP3.** It's decoded at its own sample rate, not resampled. Lacquer listens first: how loud and dynamic the mix is, its tonal balance, the sub bass,
   how steady the beat is, how wide the stereo is, and which genre it sounds like.
2. **It picks a style and masters to suit.** Acoustic, pop, rock or beat-driven, each with its own loudness target and
   processing. A genre classifier that runs in your browser decides which: heavy metal gets the rock settings, even
   though its steady pulse would make it look beat-driven to measurements alone. When it can't tell, Lacquer goes by the measurements. If you have a finished track you like, add it as a reference and Lacquer matches its tonal balance instead.
3. **Compare honestly, then make it yours.** Switch between original and master at the same spot, at the same loudness,
   because louder always sounds better and that shouldn't decide for you. Turn the intensity down for a lighter touch
   or up for more, or change any single setting, and the master updates in seconds. Download a 24-bit WAV when you're happy, or a dithered 16-bit one for CD.

## It tells you what it did

Lacquer doesn't hide behind a single "magic" button. Every master comes with a plain-language report, in numbers.
For example:

> **Sounds beat-driven:** a steady beat over solid sub bass.
>
> - Moved the tonal balance part of the way toward released beat-driven music: up to +2.6 dB from 5 kHz to 12.5 kHz,
>   and up to −1.8 dB around 315 Hz.
> - Tamed the loudest moments band by band: up to 1.3 dB in the lows (below 150 Hz), up to 0.2 dB in the mids.
> - Glued the mix with firm compression (3:1): about 1.7 dB on average, and up to 4.9 dB on the loudest passages.
> - Raised the level by 17.4 dB to reach −11 LUFS.
> - Held every peak, including those between samples, at or under −1.0 dBTP.

## What's in the chain

| Stage | What it does for your track |
| --- | --- |
| **Tone** | A gentle linear-phase EQ that moves the mix part of the way toward the average tonal balance of released music in its genre (measured on 7,962 releases), or toward your reference track. Broad strokes only, never more than ±3 dB in auto mode or ±6 dB toward a reference. |
| **Mono low end** | Keeps the bass below 80 or 120 Hz centred, so it stays solid on club systems and when played in mono. The mono sum is untouched. |
| **Stereo width** | Optional: Wider or Widest raises the sides above 300 Hz by 2 or 4 dB, and never so far that they come within 3 dB of the centre. The mono sum is untouched, so it can't hurt mono playback. |
| **Multiband compression** | Three bands that catch a boomy note or a harsh cymbal without squashing the rest. |
| **Glue compression** | Gentle 2:1 or firm 3:1, stereo-linked, with a detector that ignores the bass so the mix doesn't pump. |
| **Loudness** | Gain to the target you choose (−16 to −9 LUFS), measured with the same standard streaming services use (EBU R128 / BS.1770). Auto mode never turns a mix down: one already louder than its style's level goes to the next step up. |
| **Intensity** | One slider, 0–150%, for how hard the tone and compression work. 100% is Lacquer's pick. At 0% only the mono bass, level and peaks are set. Loudness doesn't change with it. |
| **True-peak limiting** | A look-ahead limiter that catches peaks *between* samples too, checked after rendering, which leaves headroom for conversion to MP3 or AAC. |

## Why another mastering tool?

- **Private by design.** Unreleased music stays on your machine. Nothing is uploaded, not even for analysis.
- **Free, and staying free.** GPL-3.0, with no tiers, no watermark and no "export for $9.99".
- **Judged by ears, not feature counts.** The goal is to come close to commercial services such as eMastered and LANDR,
  measured with blind, loudness-matched listening tests.

## Analyzer

The [Analyzer](https://vardirhq.github.io/lacquer/analyze.html) answers one question: is this track ready to release?
It measures loudness, true peak, clipping, dynamics, how the track holds up in mono, and its tonal balance, and checks
each against released music in the same genre (7,962 Creative Commons releases, see [the survey](docs/survey/README.md)).
The answer comes in plain words with numbers, for example:

> **Peaks +0.4 dBTP.** Above −1 dBTP, peaks can distort once the track is turned into MP3 or AAC for streaming.
> Mastering to a −1 dBTP ceiling avoids that.

It changes nothing. From the report, one click takes the track to mastering.

## Listening test

Lacquer also has a [blind listening test page](https://vardirhq.github.io/lacquer/listen.html) for comparing masters of
the same mix: yours, Lacquer's, a mastering service's, the unmastered mix. Name the files `Mix - Version`, choose them
all, and rate each version from 0 to 100 without knowing which is which. Every version is turned down to the loudness of
the quietest, so louder can't win, and lined up in time to the sample, so switching doesn't give anything away. Scores
are kept in a log in your browser and can be exported as CSV.

## Stems

[Stems](https://vardirhq.github.io/lacquer/stems.html) splits a mixed song into vocals, drums, bass and everything else,
with [Demucs v4](https://github.com/adefossez/demucs) (by Meta, MIT licence), a neural network that runs in your
browser with ONNX Runtime Web: on the graphics card where the browser has WebGPU, otherwise, much more slowly, on the
processor, using every core (on 4 cores, about 1.3× the song's length). By default it splits automatically (a 58 MB
six-stem model): guitar and piano get stems of their own only when the song has them, and otherwise stay in "other".
Or choose four stems (88 MB), or four at the best quality (four fine-tuned models, 351 MB, four times as long, a little
cleaner). The models are downloaded the first time and kept by the browser. It needs about 4 GB of memory, so it
suits a computer better than a phone. The stems come back at the song's own sample rate, and by default they add up
to the song exactly: "other" holds everything the rest don't, so nothing is lost (or choose the model's own "other").
Play the stems together, solo or mute any of them, download each as a 24-bit WAV, all of them as a zip, or an
instrumental or a cappella mix, or open them in Studio to rework the song: Lacquer finds the song's tempo and where its
bars start, sets Studio's grid to match with the stems following its tempo, and adds the original as a muted track to
compare against. The last four
splits are kept in the browser, listed on the page to open again in a moment. Nothing is uploaded.

## Match loudness

[Match loudness](https://vardirhq.github.io/lacquer/level.html) brings a batch of tracks to the same loudness for an
album, a playlist or a set. Drop the tracks in and pick a level: the quietest track's (nothing is turned up), −16,
−14, −11 or −9 LUFS. Each track is turned up or down by gain alone, so its tone and dynamics stay as they are; only a
track turned up so far that its peaks would pass −1 dBTP goes through the true-peak limiter, and the page says
beforehand which tracks that is and by how much. Download each track as a WAV (24-bit, or 16-bit with dither) or all of
them as a zip.

## Convert

[Convert](https://vardirhq.github.io/lacquer/convert.html) changes the format, bit depth and sample rate of one file or
a batch: WAV, FLAC or MP3 in; WAV (16-bit, 24-bit or 32-bit float) or FLAC (16 or 24-bit) out, at the file's own
rate or 44.1, 48, 88.2 or 96 kHz. A 16-bit file converted without resampling keeps its exact samples, so WAV to FLAC
and back loses nothing; anything finer brought down to 16 bits gets TPDF dither. Resampling uses the same filter as
Stems, which keeps up to 97% of the lower rate's highest frequency. FLAC is written by Lacquer's own encoder, about
half the size of WAV.

**[Studio](https://vardirhq.github.io/lacquer/studio.html)** is in preview: a multitrack editor that masters in one
click. It's laid out like a DAW: a control bar with the position in bars and beats, a ruler with a cycle range, an
inspector, and a mixer with faders, pan, level meters, an EQ, saturation and a compressor on every track and on the master, and a shared reverb and a shared tempo-synced delay
(ping-pong or each side) fed by each track's sends.
Import audio files as tracks, or add an empty track and record onto it from a microphone, with a metronome and count-in.
Open MIDI files too, or add an instrument track and draw notes in the piano roll, or play them in from a MIDI
keyboard, the computer keyboard or the on-screen keys and record them: they're played by a sampled grand
piano, strings, brass (trumpet, trombone, French horn, tuba), woodwinds (flute, oboe, clarinet, bassoon), a drum kit
(drum parts in MIDI files play on it) or a built-in synth. Then
move, trim, split and fade clips (overlap two and they crossfade), with undo for every edit, and play and mix them,
drawing each track's volume and pan over time in its automation lane. Change a clip's speed or its pitch
(in semitones) on its own, or let it follow the tempo: stems opened from Split do, so a new tempo plays the whole song
faster or slower in time, and Same pitch for all changes its key. Turn into notes finds the notes an audio clip
plays (a bass or vocal stem, say) with [Basic Pitch](https://github.com/spotify/basic-pitch) (by Spotify, Apache
licence), and adds them as a new instrument track below it, to replay on another sound or edit in the piano roll. It works with touch on a tablet, and phones get their own
views (tracks as cards, the timeline and the mixer, with the transport at the bottom) to play, edit, mix, record and
export. The project is saved in your browser, with its files, and
reopens where you left it. Export the mix as a WAV file, or press Master it to master it in one click without leaving Studio, and compare
it with the mix at the same loudness. Save a project
as one file, with its audio, to keep a copy or carry on on another computer. See the [roadmap](docs/ROADMAP.md#studio).

## Status

Lacquer is an **early beta**. Everything above works today. Next up: running the listening tests against commercial services, and settings tuned per genre.
See the [roadmap](docs/ROADMAP.md) for the full list, and the [architecture notes](docs/ARCHITECTURE.md)
for how the engine fits together.

Found a mix it handles badly? [Open an issue](https://github.com/vardirhq/lacquer/issues) and describe what you heard.
That's exactly the feedback that improves it.

## Project layout

```
engine/   Rust audio engine (analysis, processing chain), compiled to WebAssembly
web/      TypeScript + Vite front end
scripts/  Repository checks (file sizes), the genre model's converter, the stems model's export, the instrument packs, and the genre survey
docs/     Architecture, roadmap, code style, and the genre survey results
```

The genre classifier is YAMNet (Google, Apache-2.0), converted for Lacquer; see [web/src/models](web/src/models/README.md).

The stems model is Demucs v4 (Meta, MIT), exported for the browser when the site is built; see
[scripts/stems/export.py](scripts/stems/export.py).

Studio's grand piano is the [Salamander Grand Piano V3](https://github.com/sfzinstruments/SalamanderGrandPiano) by
Alexander Holm (CC-BY 3.0); its strings, brass and woodwinds are from
[VSCO 2 Community Edition](https://github.com/sgossner/VSCO-2-CE) and
its drum kit is [Virtuosity Drums](https://github.com/sfzinstruments/virtuosity_drums), both by Versilian Studios
(CC0). They're shortened for the web; see [web/public/instruments](web/public/instruments/README.md).

Contributions follow [docs/CODE_STYLE.md](docs/CODE_STYLE.md): small files and functions, a fixed folder layout, and formatting and lint checks that CI enforces.

## Development

Requirements: Rust (rustup installs the version pinned in `engine/rust-toolchain.toml`) with the `wasm32-unknown-unknown` target, [wasm-pack](https://rustwasm.github.io/wasm-pack/), and Node.js 20+.

```sh
rustup target add wasm32-unknown-unknown
cargo install wasm-pack

# Engine: format, lint, test
cd engine && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test

# Web app (builds the engine to WebAssembly first)
cd web
npm install
npm run dev      # http://localhost:5173
npm run build    # static site in web/dist
npm run lint     # types, oxlint, Prettier and file sizes
npm run format   # apply Prettier
```

## License

[GPL-3.0-or-later](LICENSE). GPL lets Lacquer reuse well-tested open-source audio code (for example from LSP Plugins and x42) and keeps every future version free.
