# Lacquer: notes for coding agents

Lacquer is free mastering in the browser. A Rust engine (`engine/`) is compiled to WebAssembly and runs in a Web Worker under a
TypeScript + Vite site (`web/`). Nothing is uploaded: all audio stays on the user's machine. The site deploys to GitHub
Pages from `main`.

Read before changing code:

- [docs/CODE_STYLE.md](docs/CODE_STYLE.md): the rules (300-line files, 60-line functions, folder layout). Most are checked in CI.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): the processing chain and what each module does.
- [docs/ROADMAP.md](docs/ROADMAP.md): what's done and what's next.

## Commands

```sh
# Engine (Rust; the version is pinned in engine/rust-toolchain.toml)
cd engine
cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test
cargo test --release            # same tests, much faster DSP

# Web (needs wasm-pack; `build` and `dev` rebuild the engine first)
cd web
npm ci
npm run dev                     # local site with the engine built in
npm run build && npm run lint   # tsc, oxlint, Prettier check, file sizes
npm run format                  # Prettier, TypeScript only
```

Run both check blocks before every commit. CI runs the same ones (`.github/workflows/ci.yml`) on every pull request and
on `main`. After pushing, confirm CI passes on your pull request.

## Traps

- **`web/src/wasm/` is generated** by `npm run wasm`. Don't edit or commit it. After changing `engine/src/wasm.rs`, rebuild it
  before trusting `tsc`.
- **Prettier is for TypeScript only.** CSS is written one rule per line on purpose. Running `prettier --write` on `src/`
  rewrites the CSS files past the 300-line limit.
- **`master()` in `wasm.rs` takes positional arguments,** and `web/src/engine/worker.ts` passes them in the same order. If you
  add or reorder a parameter, change both.
- **`Listening.plans()` is a flat array,** read in `worker.ts` with `PLAN_FIELDS` numbers per style. Keep the count and order
  in step with `wasm.rs`.
- **New clippy lints arrive with new Rust versions.** The toolchain is pinned so CI and local builds agree. Upgrade it on
  purpose, together with the lint fixes.
- **`web/public/coi-sw.js` makes `stems.html` and `master.html` cross-origin isolated** (for ONNX Runtime's threads), and the
  first visit reloads once. In Playwright, wait for `crossOriginIsolated` before setting a file, or block service workers
  to test the one-thread path. It is also the offline cache, registered on every page in a build (not in `npm run dev`),
  with its file list filled in by `web/precache.ts`: keep its `const BUILD = ...;` line on one line.
- **Test signals need fades.** Signals that start at full level or are hard-gated make filters and compressors ring at the
  edges, and tests fail for the wrong reason. Fade them in and out, or measure away from the edges.

## Adding a mastering setting

A user-facing setting passes through every layer. The multiband commit (`git log --grep multiband`) is a worked example.

1. **Engine stage:** its own module in `engine/src/`, with tests on synthetic signals and named constants at the top.
2. **Chain:** a field on `MasterSettings`, a call in `chain.rs` at the right point in the order, and its result on `Report`.
3. **Auto mode:** what each style gets, in `Plan` in `profile.rs` (`features.rs` measures; `profile.rs` decides).
4. **Bindings:** `wasm.rs`: a `master()` parameter, a `plans()` field, and a `MasterResult` getter.
5. **Protocol:** `Settings`, `Plan`, `autoSettings` and `Report` in `web/src/engine/protocol.ts`, then `worker.ts`.
6. **UI:**
   - A chip row in `master.html` with `data-setting="<key>"`. `ui/adjust.ts` wires these by itself.
   - A `data-stage` step in `ui/processing.ts`.
   - A plain-language line in `ui/summary.ts`.
7. **Docs:** README (the front page: what it does for the listener), GUIDE (the details), ARCHITECTURE and ROADMAP.

## Checking that it works

- The engine tests use synthetic signals. Real music stays out of the repository: use your own files locally to judge
  how a change sounds and to calibrate it.
- For UI changes, run `npm run build && npx vite preview`. Load a track at desktop and phone (390 px) widths and check the
  console for errors. Playwright works well for this: on `master.html`, set a file on `#file`, wait for `#view-results` to show, then read
  `#summary` (for Balance, click `#balance-split` and wait for `#balance-rows`); on `analyze.html`, wait for `#view-report`, then read `#checks`.
  On `studio.html`, set several files on `#file` and wait for one `.track-row` per file.
  On `stems.html`, set a file on `#file` and wait for `#view-stems` (a few times the song's length on a CPU; use a
  short synthetic song). For touch, use a context with
  `hasTouch: true` and send touches through a CDP session (`Input.dispatchTouchEvent`), which also allows a pinch.
- Write user-facing text plainly: say what Lacquer did and why, with numbers ("Raised the level by 7.8 dB to reach −11 LUFS").

## Commits and pull requests

- **Work on a branch and open a pull request. Don't push to `main`.** Every merge to `main` deploys the live site.
- One feature or fix per branch, with a short, descriptive branch name (`multiband-compression`, `fix-limiter-overshoot`).
- In commit messages and the pull request, say what changed for the listener and why. List the checks you ran, and for UI
  changes, what you looked at in the browser.
- Leave merging to a maintainer. Fix any CI failure on the branch before asking for review.

After building, run `npx playwright install chromium` once in `web/` and
`npm run test:browser` to exercise Master, Analyzer and Studio at desktop
and phone widths. CI attaches the resulting PNGs as `screenshots`.
The checks use synthetic audio and block service workers, so check offline
behavior and threaded separation separately when changing those paths.
