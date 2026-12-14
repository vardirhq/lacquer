# Lacquer

**A mastering studio in a browser tab. Free, open source, and your music never leaves your computer.**

Drop a mix and get a release-ready master in seconds. Split a finished song into stems, rework it in a multitrack
studio, and bring a whole album to one loudness. No upload, no account, no subscription, no watermark.

### [Open Lacquer → vardirhq.github.io/lacquer](https://vardirhq.github.io/lacquer/)

![Lacquer's results screen: a mastered track with its waveform, an Original/Master switch, and loudness and true-peak meters](docs/images/results.png)

## Everything you need to finish a song

**🎚️ [Master](https://vardirhq.github.io/lacquer/master.html).** Lacquer listens to your mix, works out whether it's
acoustic, pop, rock or beat-driven, and masters it to suit: tone, compression, loudness and true-peak limiting. Switch
between the original and the master at the same loudness, so louder can't fool you.
Choose Natural, Balanced, Punchy or Loud independently of genre. Auto loudness backs off to protect peaks.
Dynamic EQ responds to changes in the center and sides, and optional Warm saturation adds harmonics. Turn it up, down, or change any
setting, and hear the change in seconds. Save named versions, compare two masters at the same loudness,
or reuse your settings as a preset on another song. Vocals buried, or the drums too loud? Balance splits the song into its parts
so you can turn each up or down before it's mastered, and suggests a fix when one is clearly off.

**🎛️ [Studio](https://vardirhq.github.io/lacquer/studio.html).** A multitrack editor that masters in one click. Arrange
and edit audio, record from a microphone, play a grand piano, strings, brass, drums or a synth, change a clip's speed
and key on their own, and mix with EQ, drive, compression, reverb and a tempo-synced delay. It works on a tablet, and
phones get their own views. Keep several projects in your browser, star favorites and duplicate a mix to try a new direction.

![Studio: drums, bass, keys and vocals on four tracks, with the inspector open beside them](docs/images/studio.png)

**✂️ [Stems](https://vardirhq.github.io/lacquer/stems.html).** Split any song into vocals, drums, bass and the rest,
with guitar and piano when the song has them. Best mode adds a dedicated vocals model for the cleanest vocals
and instrumentals, with a lighter version for phones. A long split keeps the screen on, and if it stops part way it
carries on from where it got to. The stems add back up to the song exactly. Download them, make an
instrumental or an a cappella, or open them in Studio already lined up to the song's tempo.

**🎹 Turn into notes.** In Studio, turn a bass line or a melody into notes, then play them on another instrument or
edit them in the piano roll.

**🔍 [Analyze](https://vardirhq.github.io/lacquer/analyze.html).** Is it ready to release? Loudness, peaks, clipping,
dynamics, mono and tone, each checked against 7,962 released tracks in the same genre, with a verdict in plain words.

**📀 [Match loudness](https://vardirhq.github.io/lacquer/level.html).** Bring an album, a playlist or a set to one
loudness without touching the tone. You're told beforehand which tracks would need limiting, and by how much.

**🔁 [Convert](https://vardirhq.github.io/lacquer/convert.html).** WAV and FLAC, any common sample rate and bit depth,
with proper dither. A 16-bit file keeps its exact samples, so nothing is lost.

**🎧 [Listening test](https://vardirhq.github.io/lacquer/listen.html).** Compare masters blind, at matched loudness and
lined up to the sample, and keep a log of which one you preferred.

## Give an old song a new life

Have a song you never finished, or one that deserved a better mix? Here's one way to rework it, all in one tab:

1. **Split it** into stems in Stems.
2. **Open them in Studio.** The grid already follows the song's tempo, and the original sits on a muted track to
   compare against.
3. **Rework it.** Play the whole song faster or slower, move it to a new key, replace the bass with a synth playing
   the same notes, add a new part on the piano, and give the vocal some delay.
4. **Master it** in one click, and compare with the mix at the same loudness.
5. **Line up the album** with Match loudness, and export it in the format you need with Convert.

## Why Lacquer

- **Private by design.** Unreleased music stays on your machine. Everything runs in your browser, even the neural
  networks, and nothing is uploaded, not even for analysis.
- **Install it as an app.** On a phone, add it to your home screen; on a computer, choose Install in Chrome or Edge.
  It opens in its own window and keeps working with no connection.
- **Free, and staying free.** GPL-3.0, with no tiers, no watermark and no "export for $9.99".
- **It tells you what it did.** Every master comes with a plain-language report, in numbers:

  > - Moved the tonal balance part of the way toward released beat-driven music: up to +2.6 dB from 5 kHz to 12.5 kHz.
  > - Glued the mix with firm compression (3:1): about 1.7 dB on average, and up to 4.9 dB on the loudest passages.
  > - Raised the level by 17.4 dB to reach −11 LUFS.
  > - Held every peak, including those between samples, at or under −1.0 dBTP.

- **Measured against real music.** Tone and loudness targets come from a
  [survey of 7,962 Creative Commons releases](docs/survey/README.md), not guesswork.
- **Judged by ears.** The goal is to come close to commercial services such as eMastered and LANDR, measured with
  blind, loudness-matched listening tests.

## Learn more

- **[How Lacquer works](docs/GUIDE.md):** each tool in detail, what's in the mastering chain, and the numbers behind
  it.
- **[Roadmap](docs/ROADMAP.md):** what's done and what's next.
- **[Architecture](docs/ARCHITECTURE.md):** how the Rust engine and the web app fit together.

Lacquer is an **early beta**. Found a mix it handles badly? [Open an issue](https://github.com/vardirhq/lacquer/issues)
and describe what you heard. That's exactly the feedback that improves it.

## Built with

A Rust audio engine compiled to WebAssembly, a TypeScript + Vite front end, and open models that run in the browser:
[YAMNet](https://github.com/tensorflow/models/tree/master/research/audioset/yamnet) (Google) to hear the genre,
[Demucs v4](https://github.com/adefossez/demucs) (Meta) to split stems, and
[Basic Pitch](https://github.com/spotify/basic-pitch) (Spotify) to find notes. Studio's instruments are the
[Salamander Grand Piano](https://github.com/sfzinstruments/SalamanderGrandPiano) by Alexander Holm (CC-BY 3.0),
[VSCO 2 Community Edition](https://github.com/sgossner/VSCO-2-CE) and
[Virtuosity Drums](https://github.com/sfzinstruments/virtuosity_drums) by Versilian Studios (CC0). See
[how Lacquer works](docs/GUIDE.md#models-and-instruments) for the details.

## Development

Requirements: Rust (rustup installs the version pinned in `engine/rust-toolchain.toml`) with the
`wasm32-unknown-unknown` target, [wasm-pack](https://rustwasm.github.io/wasm-pack/), and Node.js 20+.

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

```
engine/   Rust audio engine (analysis, processing, stems, notes, FLAC), compiled to WebAssembly
web/      TypeScript + Vite front end, one page per tool
scripts/  Repository checks, model exports, the instrument packs, and the genre survey
docs/     How it works, architecture, roadmap, code style, and the survey results
```

Contributions follow [docs/CODE_STYLE.md](docs/CODE_STYLE.md): small files and functions, a fixed folder layout, and
formatting and lint checks that CI enforces.

## License

[GPL-3.0-or-later](LICENSE). GPL lets Lacquer reuse well-tested open-source audio code (for example from LSP Plugins
and x42) and keeps every future version free.
