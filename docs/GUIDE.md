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

   After the split, Lacquer measures how loud the vocals, drums and bass sit against the whole song and compares that
   with 144 professionally mixed songs (MUSDB18). A part outside the usual range (the middle 70% of those songs) is
   moved back to its edge, by at most 2 dB, and Lacquer says why: "Vocals sit at −12.0 LU against the song, below the
   usual −7.4 to −3.3 LU for released music, so Lacquer raised them 2.0 dB." A dot on each slider marks the pick;
   Back to auto and Set all to 0 dB put them back. Professional mixes vary a lot (the middle 80% of vocals spans about
   4 dB), so this only catches clear outliers: on songs with one part moved 4 dB, it moved the right way about half
   the time and the wrong way 2% of the time. The details are in `scripts/balance/README.md`.

   Original always plays your song as you gave it, and its meters measure it, so after Balance you still compare the
   master with your own mix, at the same loudness.

### Versions and presets

Open **Versions** under the waveform. Name the current settings, then **Save version** to keep them for this song,
or **Save as preset** to use them on any song. Versions come back when you open the same file again in this
browser, even renamed; an edited or re-encoded file counts as a different song. A version keeps Balance's levels
too (split the song again before applying it) and, with reference tone, which reference you used. A preset keeps
only the Adjust settings, and leaves the song's Balance as it is.

Each saved item has **Compare**, **Apply** and **Delete**. **Apply** renders it. **Compare** keeps the current
master as A and renders the saved settings as B: switch between them at the same spot, at the original song's
loudness with Match loudness on. Further changes and the download are always B; **End comparison** goes back to
Original and Master. **Undo last change** goes back to the settings before the last render. An item saved with an
earlier engine says so, since it may sound slightly different now.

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
| **Character** | Start with Balanced. Natural applies less EQ and compression. Punchy lets more of the initial attack through. Loud uses firmer processing and allows more limiting. You can change character independently of style in both Master and Studio. |
| **Tone** | A gentle linear-phase EQ that moves the mix part of the way toward the average tonal balance of released music in its genre (measured on 7,962 releases), or toward your reference track. Broad strokes only, never more than ±3 dB in auto mode or ±6 dB toward a reference. |
| **Mono low end** | Keeps the bass below 80 or 120 Hz centred, so it stays solid on club systems and when played in mono. The mono sum is untouched. |
| **Stereo width** | Optional: Wider or Widest raises the sides above 300 Hz by 2 or 4 dB, and never so far that they come within 3 dB of the centre. The mono sum is untouched, so it can't hurt mono playback. |
| **Dynamic EQ** | Mid / Side checks the center and sides independently. It eases temporary buildup around 150–420 Hz and harshness around 2.4–5.6 kHz by up to 2.5 dB per band. Turn it off separately from the static Tone control. |
| **Saturation** | Off by default. Warm adds subtle harmonics before limiting. Compare at matched loudness to decide if it suits your mix. |
| **Multiband compression** | Three bands that catch a boomy note or a harsh cymbal without squashing the rest. |
| **Glue compression** | Gentle and Firm start at 2:1 and 3:1 in Balanced. Attack and release adapt to the peaks in each second of the mix. |
| **Loudness** | Gain to the target you choose (−16 to −9 LUFS), measured with the same standard streaming services use (EBU R128 / BS.1770). Auto may lower the level to preserve attacks. Check the measured output in Meters. A numeric target overrides automatic peak reduction limits. The true-peak ceiling always applies. |
| **Intensity** | Scale EQ, compression and saturation together from 0 to 150%. At zero these stages are bypassed. Bass, width and delivery controls remain active. Auto loudness can change as the peaks change. |
| **True-peak limiting** | A look-ahead limiter that catches peaks *between* samples too, checked after rendering, which leaves headroom for conversion to MP3 or AAC. |

### How quiet can Auto go?

Auto starts from the levels below, then reduces gain if the limiter would have to work harder than the last column allows. A sparse percussion track may finish several LU below its starting target. The loudest single peak can determine the level for the whole track.

| Character | Acoustic / Pop | Rock / Beat | Maximum peak reduction |
| --- | ---: | ---: | ---: |
| Natural | −16 LUFS | −13 LUFS | 1.5 dB |
| Balanced | −14 LUFS | −11 LUFS | 3 dB |
| Punchy | −14 LUFS | −11 LUFS | 2 dB |
| Loud | −11 LUFS | −9 LUFS | 6 dB |

Save a version, try a second character, then compare both with Match loudness enabled. Listen for the first hit of the kick, the ends of piano notes and whether cymbals mask the vocal. For a blind test, export both versions and open them in Listening test.

## Studio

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

If some of a project's audio couldn't be loaded, Studio names the files before it exports or masters the mix, so
you can stop and fix it, or carry on with those clips silent. Only clips you'd hear count: not muted tracks, tracks
silenced by Solo, or clips outside the range.

### Keep several Studio projects

Open **Projects** from the menu beside the project name, or tap the name on a phone. Edit the name,
star a favorite, or choose **Duplicate** to try a different mix. The copy opens immediately. Its edits
are independent and it shares the original audio without storing another copy. **New project** starts
an empty arrangement and keeps the previous one. Search by name and select a project to reopen it.
Favorites appear first. To delete a project, open another one first, then choose **Delete** and confirm. An empty
project isn't kept once you open another.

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

