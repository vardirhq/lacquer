# Roadmap

See the [feature audit and delivery plan](FEATURE_AUDIT.md) for priorities and acceptance criteria across tools.

The goal is to come close to eMastered's quality. Progress is measured with blind, loudness-matched listening tests, not by feature count.

## Stage 1: rule-based engine

- [x] Loudness and peak measurement (BS.1770 / EBU R128)
- [x] Gain to loudness target
- [x] Offline look-ahead limiter
- [x] Web app: load, master, loudness-matched A/B, 24-bit WAV export
- [x] True-peak limiting: 4× oversampled peak detection, verified with a BS.1770 meter after rendering
- [x] Spectral analysis: long-term average spectrum, smoothed to 1/3 octave, mid and side separately
- [x] Corrective EQ toward a target curve (linear-phase, capped at ±6 dB, no sub-bass boosts)
- [x] Auto mode: listen to the mix (dynamics, tonal tilt, sub bass, beat strength, width), pick one of four broad styles (acoustic, pop, rock, beat-driven) and that style's settings; adjust everything afterwards with live re-mastering
- [x] Auto tone: tilt the mix back toward its style's usual range only when it falls outside it (ranges measured on 54 freely licensed releases); replaced by the genre target curves below
- [x] Finer genre detection: YAMNet (Apache-2.0), cut down to its 60 music genres and run in the browser, decides the style when it is clear (above half of the genre evidence in one family); the measured features decide otherwise. On 58 tagged Creative Commons tracks, the right family rose from 41% to 60%
- [ ] Genre target curves built from statistics of commercial masters (statistics only, no audio stored)
  - [x] Survey tool and a first run on 7,962 Creative Commons clips (FMA small): loudness, dynamics, width and the 1/3-octave curve per genre, in [docs/survey](survey/README.md)
  - [x] Aim the automatic EQ at the genre curve: 40% of the way, broad shapes only, at most ±3 dB, moving less where releases disagree
  - [x] Loudness from the survey: acoustic at −14 LUFS (releases: −14.3), with adaptive peak protection replacing upward loudness steps
- [x] Natural, Balanced, Punchy and Loud characters, adaptive compressor timing and limiter release, passage-aware mid/side dynamic EQ and optional saturation
- [x] Named local mastering versions, reusable presets, undo and loudness-matched A/B playback between revisions
- [x] Reference-track mode (match a track you upload), with an EQ chart in the results
- [x] Glue compression: stereo-linked, soft knee, bass-filtered detector, threshold set from the track's own levels (off / gentle 2:1 / firm 3:1)
- [x] Multiband compression: three bands (150 Hz and 4 kHz crossovers that sum back exactly), each with its own threshold from the track's levels, catching brief outliers such as a boomy note or a harsh hit; on for every style but acoustic
- [x] Mono low end: side signal below 80 or 120 Hz removed with a zero-phase filter, so the mono sum is untouched (off / 80 Hz / 120 Hz)
- [x] Optional stereo width: sides raised 2 or 4 dB above 300 Hz, mid and mono sum untouched, capped 3 dB below the mid (auto mode leaves it as mixed)
- [x] 16-bit WAV export with TPDF dither (24-bit stays the default)
- [x] Run the engine in a Web Worker, with per-pass progress, so the page never freezes
- [x] Studio-hardware design: empty, mastering and results screens, waveform with seeking, level meters, plain-language summary
- [x] Plain-language report of what Lacquer heard and every change it made
- [x] Motion: staged reveals, spinning record, meters that count up, waveform that morphs on re-master, EQ curve that draws in (all off with reduced motion)
- [x] Intensity slider: 0–150%, scaling the EQ and both compressors (ratios up to 5:1) while manual loudness targets, ceiling and mono bass stay as set
- [x] Decode WAV, FLAC and MP3 at their own sample rate, read from the file header (other formats fall back to the browser's rate)
- [x] Balance: split the song into its parts (the six-stem model) and turn each up or down by up to 4 dB before
  mastering; the parts add up to the song exactly, so at 0 dB nothing changes
- [x] Balance suggestions: a part outside the usual range of 144 professional mixes (MUSDB18) moved back by up to
  2 dB, with the reason; catches about half of parts that are 4 dB off
- [ ] Better balance suggestions: ranges by genre, and a measure that pro mixes agree on more closely

## Stage 2: comparison setup (runs alongside stage 1)

- [ ] A set of about 30 unmastered mixes across genres (e.g. from the Cambridge Music Technology multitrack library)
- [ ] The same mixes mastered by eMastered, BandLab and Matchering
- [x] A blind, loudness-matched listening test page (MUSHRA-style) and a results log

## Stage 3: learned decisions

- [ ] Train a model to predict EQ and compression settings (in the style of DeepAFx-ST), using "un-mastered" commercial-style tracks as training pairs
- [ ] Run the model in the browser (ONNX Runtime Web)

## Audio tools beside mastering

The same engine, the same privacy: everything runs in the browser and nothing is uploaded.

- [x] A home page that lists the tools, takes a file and hands it to the tool you pick (kept in the browser's IndexedDB, never uploaded), and remembers recent files on this device
- [x] Analyzer: is a track ready to release? Loudness, true peak, clipping, dynamics, mono compatibility and tonal balance, each checked against released music in its genre from the survey, with a plain-language verdict
- [x] Install as an app (Android, iPhone, Chrome and Edge on computers), working offline: the site is kept on the device
  on the first visit, and the larger files the first time they're used
- [ ] Studio: a simple multitrack editor (record, arrange, trim, mix), then master in one click. See below.
- [x] Convert: format, sample rate and bit depth, with dither: WAV and FLAC out (Lacquer's own FLAC encoder), lossless for 16-bit sources
- [x] Match loudness: bring a batch of tracks to one loudness for an album or a set, by gain, limiting only peaks that would pass −1 dBTP
- [x] Stems: split a mix into vocals, drums, bass and the rest
  - [x] The model: Demucs v4 exported to ONNX (88 MB, 16-bit weights, the same stems as PyTorch), built by the deploy,
    and run in the browser with ONNX Runtime Web on the graphics card or the CPU
  - [x] Splitting a whole song: the spectrogram and its inverse in the engine, overlapping segments cross-faded as
    Demucs does, in a worker (the same stems as Demucs to 65 dB; on a CPU without a GPU, about 2.7× the song's length)
  - [x] The page: play the stems together, solo or mute each, download each as WAV or all as a zip, or open them in
    Studio as tracks; the home page offers Split it
  - [x] Slower machines: every CPU core through a service worker (2.8× faster on 4 cores), the CPU taking over when
    the graphics card fails, the memory it needs said up front and a warning on small devices, and the speed shown
    after each split
  - [x] For reworking songs: stems at the song's own rate that add up to it exactly, and Open in Studio setting the
    grid to the song's tempo and bars (found by the engine), with the original as a muted reference track
  - [x] Splits kept in the browser (the last four), listed to open again in a moment
  - [x] Six stems (guitar and piano), and instrumental and a cappella mixes to download
  - [x] Best: a vocals-only model (Mel-Band RoFormer) first, then six stems from the rest: vocals 3.0 dB cleaner on
    MUSDB18 test clips, replacing the four fine-tuned Demucs models
  - [x] Best without a graphics card: an 8-bit vocals model with less overlap, about twice as fast on phones and
    processors and half the download, 0.06 dB less clean
  - [x] Long splits on phones: the screen kept on while splitting, and every finished segment kept, so a split that
    stops (the page paused or closed) carries on from there with the same result
  - [ ] Next, for splitting: finer parts within a stem (kick, snare and cymbals; lead and backing vocals), and Best's
    speed on graphics cards (not measured yet)
  - [x] Automatic: the six-stem model by default, keeping a guitar or piano stem only when it holds the instrument for
    at least 4 s (otherwise it goes into "other", so the stems still add up)
  - [x] Turn a stem into notes (audio to MIDI): Turn into notes on any audio clip in Studio, with Basic Pitch, at the
    clip's speed and pitch, as a new instrument track under it
  - [ ] Next, for notes: pitch bends, and drums (Basic Pitch finds pitched notes only)
  - [ ] Later: the speed on real graphics cards (not measured yet), and less memory, so phones can split (one segment
    needs about 2.4 GB)

## Studio

Decided: mixing audio came first; MIDI follows, with instrument tracks (every track has a `kind`, so they were added
without changing saved projects). Instruments are recorded samples where it matters (the piano) and small built-in
synths otherwise, loaded only when a track uses them. Desktop first; phones can play a project back, and editing on a small screen comes
last. Projects are saved in the browser's IndexedDB, with the original files, so nothing is uploaded.

- [x] Local project library with search, favorites, rename, duplication, project backups and confirmed deletion.
  Copies share audio. New projects and imports keep existing arrangements.

- [x] Step 1, preview: import audio files as tracks, see them on a timeline, play, pause and seek, set each track's
  volume, mute and solo, and reopen the project after a reload
- [x] A DAW-style layout: control bar with a bar/beat display, tempo and time signature; inspector; ruler in bars and
  beats with a beat grid; cycle (loop) range; mixer with pan, faders, level meters and a master fader; the usual keys
- [x] Step 2, editing: move clips (to other tracks too), trim, split at the playhead, duplicate and delete them, fade
  in and out, clip gain, snap to the beat grid (Alt places freely), and undo and redo for every edit
- [x] Speed and pitch: each audio clip's speed (50 to 200%) and pitch (±12 semitones), stretched by the engine (a
  phase vocoder in two bands, the hits kept in time to the millisecond); clips that follow the tempo (stems from Split
  do) move and stretch with it, as clips of notes do; Same pitch for all changes a song's key
- [x] Crossfades: where clips on a track overlap, they cross over the overlap with equal-power curves (drawn on the
  clips), so the level holds steady; move or trim a clip to change one, pull them apart to remove it
- [ ] Editing, next: a pointer tool for selecting several clips, and formants kept when a voice is shifted
- [x] Step 3, effects: an EQ (low cut, low and high shelves, a mid bell, with its curve) and a compressor (with gain
  reduction shown) on every track, and a reverb send on every track to one shared reverb with its own return strip
- [x] Automation: each track's A button opens a lane under it to draw its volume (on top of its fader, so the fader
  still trims the whole track) or its pan over time: click to add a point, drag to move it (snapped to the grid),
  double-click to remove it; on touch screens, tap to add. Lines move with the bars when the tempo changes, and play,
  export and master as heard
- [x] More effects: saturation (a tanh drive, oversampled, with a tone filter) between the EQ and the compressor on every
  track; a shared delay timed in beats (1/16 to 1/2, dotted), with feedback through a tone filter, ping-pong or each
  side, fed by a second send on every track; and the EQ, saturation and compressor on the master
- [ ] Effects, next: automation of effects and of the master, and writing automation by moving a fader while playing
- [x] Step 4, recording: arm a track (or let Record make one), record from a microphone or audio interface with the
  input unprocessed, a metronome and a one-bar count-in, the other tracks playing, and takes moved earlier by the
  latency the browser reports plus an offset you can set; each take is saved as a WAV file and can be undone
- [x] New track: an empty track, armed and ready to record onto, from the control bar, the empty page or the phone's
  Tracks view
- [ ] Recording, next: input monitoring, punch in and out, takes stacked while cycling, and a guided latency check
- [x] Step 5, out: export the mix (the whole song with the tails of the reverb and the echoes, or the cycle range) as a 24-bit or dithered
  16-bit WAV at 48 or 44.1 kHz, rendered faster than real time; Master it opens the mix in Master; save a project, with
  its audio, as one `.lacquer` file, open it again, or start a new one
- [x] Mastering in Studio: Master it masters the mix with the same engine as Master, says what it did, compares the
  mix and the master at the same loudness, offers the other styles, and downloads the master; More settings opens
  the mix in Master
- [ ] Out, next: export each track as its own file (stems)
- [x] Step 6, smaller screens: on touch screens, tap a clip to select it, then drag it, its edges or its fade
  handles; pinch to zoom; bigger buttons; split, duplicate and delete in the inspector. Phones play, mix, record and
  export, with the transport in a bar at the bottom, upright or on their side
- [x] Phone views: Studio on a phone has its own layout rather than the desktop window squeezed: an app bar (the
  project and Export), a Tracks view of cards (the whole song's waveform, tap to move the playhead; record arm, mute,
  solo, volume and a meter; tap the name for a sheet with effects, pan, reverb and removal), the Timeline, and the
  Mixer, one at a time from a tab bar at the bottom, with the transport above it, and beside it on a phone held sideways
- [x] Clip editing on phones: in the Timeline, tap a clip to select it, then drag it, its edges or its fades, with an
  edit bar (undo, redo, split, duplicate, delete, snap) above the transport, or in the app bar on a phone held sideways
- [x] Clip gain on phones: the edit bar's clip button opens a sheet with the selected clip's start, length, fades and a
  gain slider, one undo step per drag
- [ ] Smaller screens, next: a Record view, and mastering as a full-screen view
- [x] MIDI, step 1, instrument tracks: open a `.mid` file and each part becomes a track of notes, played by a sampled
  grand piano (the Salamander Grand Piano, three loudness layers) or a built-in synth (electric piano, bass, pad,
  lead), chosen from the file's instruments and changed in the inspector; the sustain pedal is kept; clips of notes
  move, trim, split, duplicate, mix, export and master like audio
- [x] MIDI, step 2, piano roll: double-click a clip of notes (or press P, or Edit notes) to open it under the tracks;
  draw notes (drag to set their length), move, lengthen and delete them, Shift-click or ⌘A to select several, move them
  with the arrow keys, set their velocity, and quantize to a 1/4 to 1/32 grid, hearing each note as it is placed; undo
  for every edit. New track offers an instrument track, with an empty four-bar clip open in the roll, and a double-click
  on an empty place on an instrument track adds a clip there. On phones the roll fills the screen above the edit bar:
  tap to add a note, drag a note to move or lengthen it, swipe to scroll
- [x] MIDI, step 3, playing and recording notes: a keyboard panel (the keyboard button, or ⌘K) with on-screen keys to
  click or touch (slide along them for a glissando), the computer keyboard as in Musical Typing (A to ' play an octave
  and a half, Z and X change octave, C and V velocity), and MIDI keyboards (Web MIDI, in Chrome, Edge and Firefox),
  with the sustain pedal. Notes play on the armed instrument track, or the selected one. Record captures them, after
  the count-in, into a new clip rounded up to whole bars, timed by what was heard (the output latency is taken off).
  On phones the keys sit above the transport
- [x] MIDI, step 4, drums and strings: a drum kit (Virtuosity Drums, CC0) on the General MIDI drum notes, so drum
  parts in `.mid` files now open on it, with the piano roll naming each row ("Kick", "Snare") and a closed hi-hat
  cutting an open one; and strings (VSCO 2 CE, CC0) from double bass to violins, held as long as a note lasts. String
  parts in `.mid` files open on the strings
- [x] MIDI, step 5, brass and woodwinds (VSCO 2 CE, CC0): trumpet, trombone, French horn, tuba, flute, oboe, clarinet
  and bassoon, each held as long as a note lasts and evened out in level; their General MIDI programs (and the
  saxophones, on the clarinet) open on them. The instrument menus are grouped by family
- [ ] MIDI, step 6: more percussion and others from CC0 libraries (VCSL); notes that follow tempo changes
- [ ] Plugins: VST plugins can't run in a browser; Web Audio Modules (WAM 2), the web's plugin format, may come later

## Stage 4: close the gap

- [ ] Fix whatever loses the listening tests: specific genres, harsh vocals, muddy low end, very loud EDM
