# Lacquer

**Free, open-source mastering that runs in your browser. Your music never leaves your machine.**

Lacquer aims to be a free alternative to automatic mastering services such as eMastered and LANDR. All processing happens locally in WebAssembly: there is no upload, no account and no server.

> **Status: early prototype.** Drop a mix and Lacquer listens to it, picks a style (acoustic, pop, rock or beat-driven) and masters it to suit: tone correction (or matching to a reference track you choose), mono low end, multiband and glue compression, a loudness target and true-peak limiting, including the peaks between samples. Then you can change any setting and the master updates, and download it as a 24-bit WAV, or a dithered 16-bit one for CD. Finer genre detection and optional stereo width are next. See [docs/ROADMAP.md](docs/ROADMAP.md).

**Try it:** https://vardirhq.github.io/lacquer/

## Principles

- **Private:** audio is processed on your device and never uploaded.
- **Transparent:** Lacquer reports what it changed, in numbers.
- **Honest comparisons:** before/after playback is loudness-matched by default, because louder always sounds better.
- **Measured against the best:** quality is judged by blind, loudness-matched listening tests against commercial services.

## Project layout

```
engine/   Rust audio engine (analysis, processing chain), compiled to WebAssembly
web/      TypeScript + Vite front end
scripts/  Repository checks (file sizes)
docs/     Architecture, roadmap and code style
```

Contributions follow [docs/CODE_STYLE.md](docs/CODE_STYLE.md): small files and functions, a fixed folder layout, and formatting and lint checks that CI enforces.

## Development

Requirements: Rust (stable) with the `wasm32-unknown-unknown` target, [wasm-pack](https://rustwasm.github.io/wasm-pack/), and Node.js 20+.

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
