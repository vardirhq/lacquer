# Code style

Rules for Lacquer's code. CI enforces the ones marked **(checked)**; the rest are for reviewers. If a rule gets in the way of clear code, change the rule here first rather than working around it.

## Size

- **Files: at most 300 lines (checked).** Rust files are counted up to their `#[cfg(test)]` module, so tests don't count. The pages' HTML files (`index.html`, `master.html`, `analyze.html`, `listen.html`, `studio.html`) may have 400. When a file nears the limit, split it by concern, not by cutting it in half.
- **Functions: at most 60 lines (checked),** and aim for under 40. A long function usually hides named steps: pull them out and name them.
- **Lines: at most 120 characters (checked)** by `rustfmt` and Prettier.
- **At most 5 parameters per TypeScript function (checked).** Past that, pass an object. (The WebAssembly `master()` binding is the exception: wasm-bindgen can't take a struct from JavaScript cheaply.)

## Organisation

### Engine (`engine/src`)

- One processing stage or concern per module: `limiter.rs` limits, `stereo.rs` handles stereo, and so on.
- `chain.rs` only puts the stages in order and runs the gain and limiting passes. It doesn't do DSP itself.
- `features.rs` measures; `profile.rs` decides (style, settings, auto EQ). Keep measuring and deciding apart.
- `wasm.rs` only converts types for JavaScript. No DSP or decisions there.
- Tunable numbers are named constants at the top of their module, with a comment saying what they mean and where the value came from.

### Web (`web/src`)

| Folder | Holds | May touch the DOM? |
| --- | --- | --- |
| `engine/` | The worker, the messages it sends (`protocol.ts`) and starting or stopping jobs (`run.ts`). The only code that talks to WebAssembly. | No |
| `lib/` | Helpers with no knowledge of the page: audio decoding and playback, formatting, small DOM and motion utilities. | Only `dom.ts` |
| `ui/` | One module per screen or panel. Each exports `initX()` to wire its listeners, and `showX()` functions to draw. The listening test's modules are in `ui/listen/` and the Analyzer's in `ui/analyze/`, the Studio's in `ui/studio/`, the Stems page's in `ui/stems/` Match loudness's in `ui/level/` and Convert's in `ui/convert/`; `ui/home.ts` is the home page. | Yes |
| `studio/` | The Studio's project model, storage, decoded sources and player. | No |
| `stems/` | The stem separation model's loader and runner (ONNX Runtime Web), and the splitting of a song into its segments. The worker that runs them is `engine/stems-worker.ts`. | No |
| `notes/` | Audio to notes: Basic Pitch's steps around its model (windows, joining them, turning its output into notes). The worker that runs it is `engine/notes-worker.ts`. | No |
| `models/` | The genre classifier's weights (made by `scripts/yamnet/convert.py`, not by hand) and Basic Pitch's model (unchanged), with their licences. | — |
| `styles/` | `base.css` (tokens, type, frame), `components.css` (shared pieces), `views.css` (screen layouts), `motion.css` (all animation), and one file per page beyond mastering: `home.css`, `analyze.css`, `listen.css`, `studio.css`, `stems.css`. | — |

- The entry points (`home.ts`, `master.ts`, `analyze.ts`, `listen.ts`, `studio.ts`, `stems.ts`) only load styles and wire modules together.
- App state lives in `state.ts`, and the listening test's in `listen-state.ts`, the Studio's in `studio/state.ts`. Modules don't keep their own copies of it.
- Avoid import cycles: `ui/views.ts` and `ui/reference.ts` sit low and import no other screens.
- Text shown to users lives next to the code that shows it (`heard.ts`, `summary.ts`). Write it in plain language: say what Lacquer did and why, with numbers.

### CSS

- One rule per line, grouped under a comment per component. (Prettier isn't run on CSS for this reason.)
- Colours come from the tokens in `base.css`. Gold means the original, orange the master, everywhere.
- Every animation lives in `motion.css` and is switched off by `prefers-reduced-motion`.

## Writing code

- **Every file starts with a comment saying what it is for.** Comments explain why, not what.
- **No warnings (checked):** `cargo clippy -D warnings` (including `too_many_lines`), `oxlint --deny-warnings`, and `tsc` in strict mode.
- **Formatting is automatic (checked):** run `cargo fmt` and `npm run format` before committing.
- **Name things for what they mean** (`LOUDNESS_TOLERANCE`, `fractionAt`), not for their type or how they work.
- **Engine changes come with tests.** A new stage or decision needs a test that shows it working on a synthetic signal. Calibration against real music is welcome, but the music stays out of the repository.
- **UI changes are checked in a browser,** at desktop and phone widths, with no console errors.

## Toolchain

The Rust version is pinned in `engine/rust-toolchain.toml`, so local builds and CI run the same compiler and the same clippy lints. To upgrade, change the version there and fix any new lints in the same commit.

## Before you commit

```sh
cd engine && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test
cd ../web && npm run build && npm run lint
```

Update `README.md`, `docs/GUIDE.md`, `docs/ARCHITECTURE.md` and `docs/ROADMAP.md` when a feature changes what they say. The README sells: a line or two per tool, for the listener. How a tool works, with its numbers, goes in `docs/GUIDE.md`.
