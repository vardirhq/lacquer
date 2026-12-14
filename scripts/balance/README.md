# Balance calibration

The ranges in `web/src/ui/balance-auto.ts` come from these scripts. They need `musdb`, `stempeg`, `demucs`
(4.1.0), `torch` and `scipy`, and a copy of MUSDB18: the free 7-second sample set (`musdb.DB(download=True)`) is
what was used. No audio is stored in the repository.

- `calib.py` measures, for every track, how loud the vocals, drums and bass sit against the whole song (BS.1770
  loudness of the part less the mix's, in LU), on the true stems and on htdemucs_6s's, as Balance splits them.
- `shifted.py` rebuilds mixes with one part moved by ±4 dB and measures what the model's split then reads.

## Results (144 tracks; 25 for the shifted test)

| Part | True, 15th–85th percentile | Model's parts, 15th–85th | Model less true, median | Rank correlation |
| --- | --- | --- | --- | --- |
| Vocals | −6.2 to −3.0 LU | −7.4 to −3.3 LU | −0.6 LU | 0.95 |
| Drums | −10.7 to −5.1 LU | −12.5 to −5.5 LU | −0.7 LU | 0.95 |
| Bass | −11.9 to −4.8 LU | −13.3 to −5.0 LU | −0.5 LU | 0.89 |

Now and then the model nearly misses a part (a bass read 40 dB low), so a part more than 8 LU below its range is left
alone rather than boosted.

Professional mixes spread widely: the middle 80% of vocals spans about 4 dB. A part moved 4 dB often still sits
inside the usual range, so a level check can only catch clear outliers. With the 15th–85th percentile ranges, moving a
part back to the range's edge by at most 2 dB:

- on the 144 professional mixes, it moved a part in 23% of cases, by 0.3 dB on average;
- on mixes with a part moved 4 dB, it moved the right way in about half (vocals down: 64%, vocals up: 56%, drums
  down: 28%, drums up: 68%, bass down: 56%, bass up: 16%) and the wrong way in 2%, restoring 0.7 dB on average.

Measuring vocals against the rest only between 1 and 5 kHz, where they compete most, spread three times wider
(11.9 dB from the 10th to the 90th percentile, against 3.9 dB for the whole song), so the whole-song level is used.
