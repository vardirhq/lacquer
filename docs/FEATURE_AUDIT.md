# Feature audit and delivery plan

December 2026, reviewed at [e27e669](https://github.com/vardirhq/lacquer/tree/e27e669).
See the [engineering roadmap](ROADMAP.md) for individual capabilities and the [guide](GUIDE.md) for current behavior.
This review covers source and workflows. Listening quality still needs controlled comparisons with music.

## Direction

Help someone turn a recording into a finished song, from the first import through editing, comparison and delivery.
Keep projects, models and audio local. Preserve the standalone tools and make it possible to move between them
without intermediate downloads. Keep the account-free, offline workflow usable on phones.

| Area | Already useful | Most important gap |
| --- | --- | --- |
| Master | Automatic styles, tone reference, Balance, report and matched A/B | Keep and audition revisions on a loop |
| Analyze | Loudness, peaks, clipping, dynamics, mono and tone | Jump to the passage behind a finding |
| Studio | Editing, recording, mixing, automation, sampled instruments and MIDI | Protect work, manage several projects and export aligned tracks |
| Stems | Local separation, resumable splits, playback and Studio handoff | Practice loops, drum transcription and more precise parts |
| Listen | Aligned blind tests, scores and CSV | Compare saved masters without exporting them first |
| Level and Convert | Batch loudness matching, WAV and FLAC delivery | Sequence an album without flattening intended contrasts |
| Offline | Installable app, cached models and local project files | Storage usage, recovery and control over downloads |
| Quality | Rust signal tests, build and lint checks | Browser workflows and a repeatable listening benchmark |

## 1. Reliability first

These are acceptance criteria, not claims that a change has shipped.

1. **Protect Studio projects.** Replacing a project currently deletes the old one before all new audio is saved.
   Stage and validate the replacement. Commit project and sources together. A failed write or unreadable import
   must preserve the previous arrangement and audio after reload. Cover new, imported and handed-over projects.
2. **Compare the actual recordings.** After Balance, the engine measures the adjusted mix while Original plays
   the untouched recording. Keep both measurements. Original meters and playback matching must use the untouched
   file, even after several adjustments. Changing files resets the baseline. Matching must never change the export.
3. **Catch missing sources.** A restored clip can be silent when decoding failed. Before downloading or mastering,
   name missing audible sources in the selected range. Let the listener cancel or deliberately continue. Ignore
   muted tracks, excluded solos, notes and nonoverlapping clips. Check the selected range again on every render.
4. **Exercise the built app.** Use synthetic, faded audio in Chromium at desktop and 390 px. Check real output,
   playback controls, Studio persistence and browser errors. Upload named screenshots from the same CI run.
   Extend coverage to failed imports, Balance, MIDI, interrupted splits, touch editing and offline reloads.

## 2. Your music

* Replace single-project cleanup with a local project library. List, search, rename, duplicate, favorite, back up,
  import and remove projects. Reference-count shared audio across versions. Deleting a copy must leave the original playable.
* Keep named mastering versions and presets, with undo, a settings snapshot, source identity and engine version.
  Save small settings records before considering large cached renders. Make missing media relinkable.
* Show project, split and model storage separately. Explain first-use downloads, available space and what clearing
  each category removes. Offer offline preparation and safe cleanup. Avoid keeping every decoded version in memory.

## 3. Hear the difference

* Loop a selection and switch between original, rebalanced mix, master revisions and a level-matched reference.
  Offer a blind choice using Listen's alignment and scoring. Preserve playback position. Compare spectra and reports.
* Add timeline findings for clipped samples, short-term loudness, mono loss and problematic peaks. Jump, loop and
  open the range in Studio. Separate measurable faults from taste. Add a spectrogram only if it helps diagnosis.
* Audition mono, mid, sides, small-speaker bandwidth, quiet listening and normalization. Label approximations.
  Preview codec artifacts only with a real encode/decode path. Keep monitoring changes out of the downloaded file.
* Offer report download, direct FLAC delivery, reusable fades and batch mastering with per-song overrides.

## 4. Restore and rework

* Export aligned dry or processed tracks, grouped stems and separate effects returns as a ZIP. Keep a common start
  and end. Explain why nonlinear master processing prevents separately rendered files summing to the final master.
* Add multiselection, grouped moves, markers and named sections before whole-section rearrangement. Move automation
  with edits. Then add bounce, freeze, reverse, clip normalization, beat slicing and optional ripple editing.
* Add simple one-parent buses, effect automation, dynamic EQ, gates, de-essing and sidechain compression. Test live
  playback against offline rendering. Prioritize latency calibration, monitoring, punch-in and loop takes on phones.
* Start Restore with DC correction, mains hum, isolated clicks and noise profiling. Provide matched bypass and
  audition of removed material. Research de-clipping, de-crackle and dereverberation separately.
* Combine stem mute, tempo, pitch, metronome, chords and section loops for practice. Explore drum hits to MIDI,
  vocal formant preservation and finer separation only against measured quality, download and memory costs.
* Build an Album workspace on Level. Sequence songs, preserve deliberate offsets, preview gaps and transitions,
  edit metadata and artwork, and export numbered files or a continuous render.

## Evidence before more models

The [survey](survey/README.md) uses 7,962 eligible 30-second FMA clips. The confident family groups differ in size
(274 pop and 2,705 acoustic). Treat their ranges as guidance. The [Balance evaluation](../scripts/balance/README.md)
measures deliberate part-level changes, not listener preference. Collect a separate set of licensed full mixes,
compare against unprocessed sources and alternative masters blind at matched levels, and report results by family.
Keep music out of the repository. Investigate losses before training a replacement decision model.

References for interaction design include [BandLab reference mastering](https://help.bandlab.com/hc/en-us/articles/60815174563737-Reference-Mastering),
[Moises sections](https://help.moises.ai/hc/en-us/articles/10138829000988-How-do-I-use-Sections) and
[Ozone codec preview](https://downloads.izotope.com/docs/ozone8/codec-preview/index.html).
Defer native plugins, mandatory cloud services, generative music and a universal quality score.
