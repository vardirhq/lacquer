# Genre survey

What released music measures like, per genre: loudness, dynamics, stereo width and the average tonal balance curve.
These numbers are the targets for genre-aware mastering. Only statistics are stored here, never audio.

## First run: FMA small (`fma-small.json`)

- **Source:** the "small" set of the [Free Music Archive dataset](https://github.com/mdeff/fma) (Defferrard et al., ISMIR
  2017). It holds 8,000 Creative Commons clips of 30 seconds, 1,000 in each of 8 genres. The metadata is CC BY 4.0; each
  track has its own Creative Commons licence.
- **Measured:** 7,995 clips (5 failed to decode). 7,962 are used; 33 quieter than −30 LUFS are left out.
- **Grouped three ways:**
  - by the dataset's own genre tag;
  - by the genre family Lacquer's classifier hears, where it is sure (above half of the evidence, as the engine decides);
  - by the named genre the classifier hears most (genres with at least 40 tracks).
- **Measured with the engine's own code** (`engine/examples/survey.rs`), so the curves compare directly with what the
  automatic EQ sees. Curves are levelled on their mean from 100 Hz to 10 kHz.

### By genre family (as Lacquer's classifier hears it)

| Family | Tracks | Loudness, median | PLR, 10th pct / median | Crest factor, 10th pct / median | Tilt, median | Width, median |
| --- | --- | --- | --- | --- | --- | --- |
| Acoustic | 2,705 | −14.3 LUFS | 9.3 / 13.0 dB | 11.6 / 15.5 dB | −3.2 dB/oct | −9.9 dB |
| Pop | 274 | −10.3 LUFS | 7.8 / 10.3 dB | 9.8 / 12.2 dB | −2.1 dB/oct | −12.0 dB |
| Rock | 1,002 | −9.7 LUFS | 6.4 / 9.6 dB | 9.2 / 12.2 dB | −2.0 dB/oct | −10.2 dB |
| Beat-driven | 2,415 | −10.8 LUFS | 8.0 / 11.0 dB | 9.3 / 12.6 dB | −1.7 dB/oct | −12.8 dB |

PLR is true peak minus loudness. Crest factor is sample peak over RMS. Width is side level relative to mid.

| Family | 40 Hz | 63 Hz | 100 Hz | 250 Hz | 1 kHz | 4 kHz | 10 kHz | 16 kHz |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Acoustic | −16.1 | −4.9 | 3.2 | 7.9 | 3.4 | −6.7 | −15.7 | −27.0 |
| Pop | −3.7 | 5.2 | 5.0 | 4.0 | 1.5 | −4.6 | −9.0 | −18.9 |
| Rock | −6.8 | 1.9 | 4.5 | 3.2 | 0.6 | −2.4 | −11.6 | −21.1 |
| Beat-driven | 2.0 | 8.2 | 5.8 | 3.0 | 0.4 | −3.6 | −6.8 | −14.3 |

Median mid level in dB per 1/3-octave band, levelled as above. All 31 bands, with quartiles, are in `fma-small.json`.

### What it shows

- **The curves agree with chart hits.** Converted to per-FFT-bin levels, the median curve falls 4.8 dB per octave from
  100 Hz to 4 kHz. Pestana et al. (AES 135, 2013) measured about 5 on 772 number-one singles.
- **Genres differ most in the low end, as Pestana found.** At 63 Hz, beat-driven music sits 13 dB above acoustic. The top
  end differs by 9 dB at 10 kHz.
- **Lacquer's tilt ranges fit.** Each family's median tilt falls inside the range auto tone leaves alone (for example,
  rock −2.0 inside −2.5 to 0).
- **Lacquer masters quieter than these releases.** The medians are 2 to 4 dB above Lacquer's targets: −14.3 against −16
  for acoustic, −10.3 against −14 for pop, −9.7 and −10.8 against −11 for rock and beat-driven. Whether to follow them
  is a separate decision; at matched loudness, listeners show no clear preference for louder masters.

### Limits

- These are mostly independent releases, not chart hits. The agreement with Pestana's curve suggests they are mastered
  in a similar way, but a set of commercial releases would be a better reference.
- Clips are 30 seconds long, so loudness range (LRA, 2–4 LU here) says little about whole songs. Use PLR and crest factor
  for dynamics instead.
- The classifier is rarely sure a clip is pop: only 274 clips. The pop curve is the least certain.
- MP3 encoding cuts some clips above 16 kHz, which pulls down the top band.

## Running it again

```sh
cd engine && cargo build --release --example survey && cd ..
python3 scripts/survey/measure.py fma_small.zip fma_metadata.zip fma-small.jsonl   # about 30 min on 4 cores
python3 scripts/survey/summarize.py fma-small.jsonl docs/survey/fma-small.json      # prints a table of every group
```

Keep the downloads and the per-track file out of the repository: only the summary belongs here.
