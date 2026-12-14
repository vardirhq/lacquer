# How Lacquer works

A closer look at each tool: what it does, step by step, and the numbers behind it. For the code, see
[ARCHITECTURE.md](ARCHITECTURE.md); for what's next, the [roadmap](ROADMAP.md). Back to the [README](../README.md).

- [Mastering](#mastering)
- [Studio](#studio)
- [Stems](#stems)
- [Analyzer](#analyzer)
- [Match loudness](#match-loudness)
- [Convert](#convert)
- [Listening test](#listening-test)
- [Models and instruments](#models-and-instruments)
- [Installing it, and using it offline](#installing-it-and-using-it-offline)

## Mastering

1. **Drop a WAV, FLAC or MP3.** It's decoded at its own sample rate, not resampled. Lacquer listens first: how loud and dynamic the mix is, its tonal balance, the sub bass,
   how steady the beat is, how wide the stereo is, and which genre it sounds like.
2. **It picks a style and masters to suit.** Acoustic, pop, rock or beat-driven, each with its own loudness target and
   processing. A genre classifier that runs in your browser decides which: heavy metal gets the rock settings, even
   though its steady pulse would make it look beat-driven to measurements alone. When it can't tell, Lacquer goes by the measurements. If you have a finished track you like, add it as a reference and Lacquer matches its tonal balance instead.
3. **Compare honestly, then make it yours.** Switch between original and master at the same spot, at the same loudness,
   because louder always sounds better and that shouldn't decide for you. Turn the intensity down for a lighter touch
   or up for more, or change any single setting, and the master updates in seconds. Download a 24-bit WAV when you're happy, or a dithered 16-bit one for CD.
4. **Fix the balance, if it needs it.** A stereo master can't turn up a buried vocal on its own. Balance can: it splits
   the song into vocals, drums, bass, guitar and piano when the song has them, and everything else, with the same
   six-stem model as the Stems page's Automatic (58 MB the first time; about 2× the song's length on a computer without
   a graphics card, longer on a phone), and gives each part a level slider of ±4 dB. The master is redone from the
   rebalanced song, and the report starts with what changed ("Rebalanced the parts before mastering: vocals +1.5 dB").
   The parts always add up to the song exactly ("everything else" is the song less the other parts), so with every
   slider at 0 dB the master is identical to one without Balance, and a bit of sound the model put in the wrong part
   only gets that part's small change. That is also why it stops at ±4 dB: further, a stem's leftovers from the others
   start to show.

   The Original meters and loudness-matched playback always use the untouched recording. Balance changes
   the input to the mastering chain. Its intermediate loudness does not change the comparison level.

   After the split, Lacquer measures how loud the vocals, drums and bass sit against the whole song and compares that
   with 144 professionally mixed songs (MUSDB18). A part outside the usual range (the middle 70% of those songs) is
   moved back to its edge, by at most 2 dB, and Lacquer says why: "Vocals sit at −12.0 LU against the song, below the
   usual −7.4 to −3.3 LU for released music, so Lacquer raised them 2.0 dB." A dot on each slider marks the pick;
   Back to auto and Set all to 0 dB put them back. Professional mixes vary a lot (the middle 80% of vocals spans about
   4 dB), so this only catches clear outliers: on songs with one part moved 4 dB, it moved the right way about half
   the time and the wrong way 2% of the time. The details are in `scripts/balance/README.md`.

### Versions and presets

Open **Versions & presets** under the waveform. Choose **This song**, name the current master and save it.
Reopening the same file in the same browser brings back your versions, even if you renamed the file.
Editing or re-encoding the source creates a different file. A version stores settings, including any Balance
moves. Split the song again before recalling those moves. If you used reference tone, load the same reference
when opening the song.

Choose **All songs · Presets** to reuse Adjust settings on another song. Presets leave that song's Balance
alone and use its loaded reference for reference tone. **Apply** renders the selection. **Undo** returns to
the preceding settings. Saving under an existing name asks before overwriting it.

**Compare** keeps your current master as A and renders the selection as B. Switch at the same playback position.
Match loudness brings both to the original recording's loudness for listening. The level meters show the actual
levels of A and B. Further adjustments and WAV downloads use B, even while you listen to A. **End comparison**
returns to Original and Master with B as the master.

Saved settings live in this browser. Clearing site data erases them. Keep the source and reference files, and
download a WAV to preserve an exact render across engine updates.

### The report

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

### What's in the chain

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

## Studio

Before rendering a WAV or mastering the mix, Studio warns if any audio files in the selected range
could not be loaded. Cancel to fix the project, or continue with those clips silent. Muted tracks,
tracks excluded by Solo and clips outside the range do not trigger the warning.

[Studio](https://vardirhq.github.io/lacquer/studio.html) is in preview: a multitrack editor that masters in one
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
as one file, with its audio, to keep a copy or carry on on another computer. See the [roadmap](ROADMAP.md#studio).

### Keep several Studio projects

Open **Projects** from the menu beside the project name, or tap the name on a phone. Edit the name,
star a favorite, or choose **Duplicate** to try a different mix. The copy opens immediately. Its edits
are independent and it shares the original audio without storing another copy. **New project** starts
an empty arrangement and keeps the previous one. Search by name and select a project to reopen it.
Favorites appear first. To delete a project, open another one first, then choose **Delete** and confirm.

Projects live in this browser on this device. Clearing site data can erase them. Choose **Save project file**
to download a backup with the audio. **Open project file** imports it as a separate project, even if you
already have a project with that name. Avoid editing the same project in multiple tabs.

## Stems

[Stems](https://vardirhq.github.io/lacquer/stems.html) splits a mixed song into vocals, drums, bass and everything else,
with [Demucs v4](https://github.com/adefossez/demucs) (by Meta, MIT licence), a neural network that runs in your
browser with ONNX Runtime Web: on the graphics card where the browser has WebGPU, otherwise, much more slowly, on the
processor, using every core (on 4 cores, about 1.3× the song's length). By default it splits automatically (a 58 MB
six-stem model): guitar and piano get stems of their own only when the song has them, and otherwise stay in "other".
Or choose four stems (88 MB), or Best (518 MB): first a model made only for vocals,
[Mel-Band RoFormer](https://huggingface.co/KimberleyJSN/melbandroformer) (by Kimberley Jensen, MIT licence), takes the
vocals out, then the six-stem model splits what's left. On six clips of the MUSDB18 test set with clear singing, Best's
vocals came out 3.0 dB cleaner than Automatic's (median signal-to-distortion ratio 12.9 dB against 10.0 dB, better on
every clip), the instrumental 2.6 dB cleaner, and the drums 0.5 dB. Without a graphics card, on phones and most
computers, Best uses an 8-bit copy of the vocals model, half the download (295 MB in all), run with less overlap between
its segments: on 4 processor cores, 6-second clips took 9 to 12 times their length instead of 18 to 21, and a 41-second
song took about 6 times its length. Its vocals came out
0.06 dB less clean on the same clips (12.88 against 12.94 dB), far too little to hear. The models are downloaded the first time and kept by the
browser. It needs about 4 GB of memory, so it
suits a computer better than a phone. The stems come back at the song's own sample rate, and by default they add up
to the song exactly: "other" holds everything the rest don't, so nothing is lost (or choose the model's own "other").
Play the stems together, solo or mute any of them, download each as a 24-bit WAV, all of them as a zip, or an
instrumental or a cappella mix, or open them in Studio to rework the song: Lacquer finds the song's tempo and where its
bars start, sets Studio's grid to match with the stems following its tempo, and adds the original as a muted track to
compare against. The last four
splits are kept in the browser, listed on the page to open again in a moment. Nothing is uploaded.

A long split on a phone can stop part way: phones pause a page soon after the screen goes off or you switch apps, and
may close it to free memory. So while a split runs, Lacquer asks the device to keep the screen on (where the browser
allows it: Chrome on Android and computers, Safari from iOS 16.4). Set the phone down with Lacquer on screen and it
carries on. And every piece of the song the models finish (a few seconds of audio each) is kept in the browser as it
goes, so a split that stops isn't lost: it's listed on the Stems page as not finished, with how far it got, and
choosing it carries on from there. Splitting the same song the same way again does the same, as does Balance in
Master. The result is exactly the same as a split done in one go. The pieces are deleted when the split finishes;
the last three unfinished splits are kept (a Best split of a 4-minute song keeps up to about 500 MB until then).

## Analyzer

The [Analyzer](https://vardirhq.github.io/lacquer/analyze.html) answers one question: is this track ready to release?
It measures loudness, true peak, clipping, dynamics, how the track holds up in mono, and its tonal balance, and checks
each against released music in the same genre (7,962 Creative Commons releases, see [the survey](survey/README.md)).
The answer comes in plain words with numbers, for example:

> **Peaks +0.4 dBTP.** Above −1 dBTP, peaks can distort once the track is turned into MP3 or AAC for streaming.
> Mastering to a −1 dBTP ceiling avoids that.

It changes nothing. From the report, one click takes the track to mastering.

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

## Listening test

Lacquer also has a [blind listening test page](https://vardirhq.github.io/lacquer/listen.html) for comparing masters of
the same mix: yours, Lacquer's, a mastering service's, the unmastered mix. Name the files `Mix - Version`, choose them
all, and rate each version from 0 to 100 without knowing which is which. Every version is turned down to the loudness of
the quietest, so louder can't win, and lined up in time to the sample, so switching doesn't give anything away. Scores
are kept in a log in your browser and can be exported as CSV.

## Models and instruments

The genre classifier is YAMNet (Google, Apache-2.0), converted for Lacquer; see [web/src/models](../web/src/models/README.md).

The stems model is Demucs v4 (Meta, MIT), exported for the browser when the site is built; see
[scripts/stems/export.py](../scripts/stems/export.py).

Turn into notes uses Basic Pitch (Spotify, Apache-2.0); see [web/src/models](../web/src/models/README.md).

Studio's grand piano is the [Salamander Grand Piano V3](https://github.com/sfzinstruments/SalamanderGrandPiano) by
Alexander Holm (CC-BY 3.0); its strings, brass and woodwinds are from
[VSCO 2 Community Edition](https://github.com/sgossner/VSCO-2-CE) and
its drum kit is [Virtuosity Drums](https://github.com/sfzinstruments/virtuosity_drums), both by Versilian Studios
(CC0). They're shortened for the web; see [web/public/instruments](../web/public/instruments/README.md).

## Installing it, and using it offline

Lacquer can be installed as an app, which opens in its own window, without the browser's address bar:

- **Android:** in Chrome, open the menu and choose Install app (or Add to home screen).
- **iPhone and iPad:** in Safari, tap Share, then Add to Home Screen.
- **Computer:** in Chrome or Edge, click the install icon at the right of the address bar, or choose Install Lacquer in
  the menu.

It opens on Master. Hold its icon for shortcuts to Master, Stems, Studio and the Analyzer.

The first visit keeps a copy of the site on your device (about 5 MB), so Master, the Analyzer, Studio, Match loudness,
Convert and the listening test then work with no connection. A few larger files are kept the first time you use them:
the stems model (58 to 518 MB, by mode) and its runtime (28 MB) on your first split, and each Studio instrument the
first time you play it. Split a song once while online, and Stems works offline too.

When you're online, each page comes from the site, so a new release shows up the next time you open it. The copy is
only used when the connection fails. Installing changes nothing about speed: a split takes as long as in the browser.

