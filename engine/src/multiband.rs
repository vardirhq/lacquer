//! Multiband compression: splits the mix into lows, mids and highs and
//! gently tames the loudest moments of each on its own. A boomy bass note or
//! a harsh cymbal is turned down without pulling the rest of the mix with
//! it, which a single-band compressor can't do.
//!
//! The split uses zero-phase filters and subtraction, so the bands add back
//! up to exactly the input: where nothing is compressed, nothing changes.
//! Each band's threshold sits just above its own louder passages, so only
//! peaks that stick out of that band are reduced, and never by more than a
//! few dB.

use crate::dynamics::{gain, scaled_ratio, Curve, Detector, Reduction, Timing, Windows};
use crate::filters::zero_phase_lowpass;

/// Band edges in Hz: lows below the first, highs above the second.
pub const CROSSOVERS_HZ: [f64; 2] = [150.0, 4000.0];
/// A band's louder passages start at this percentile of its window peaks.
const LOUD_PERCENTILE: f64 = 0.9;
/// The threshold sits this far above the louder passages: only peaks that
/// stick out are reduced.
const ABOVE_LOUD_DB: f64 = 2.0;
const KNEE_DB: f64 = 6.0;
const MAX_REDUCTION_DB: f64 = 6.0;
/// Ratio and timing for lows, mids and highs. The lows are slower, so bass
/// waveforms aren't distorted; the highs are faster, to catch sharp hits.
const BANDS: [(f64, Timing); 3] = [
    (3.0, Timing { attack_ms: 30.0, release_ms: 250.0 }),
    (2.0, Timing { attack_ms: 15.0, release_ms: 150.0 }),
    (3.0, Timing { attack_ms: 5.0, release_ms: 80.0 }),
];

/// Gain reduction in the lows, mids and highs.
pub type MultibandReport = [Reduction; 3];

/// The two low-passed copies of each channel that define the bands:
/// lows = `low`, mids = `upper − low`, highs = input − `upper`.
struct Split {
    low: [Vec<f32>; 2],
    upper: [Vec<f32>; 2],
}

impl Split {
    fn new(left: &[f32], right: &[f32], sample_rate: u32) -> Self {
        let lp = |x: &[f32], hz: f64| zero_phase_lowpass(x, sample_rate, hz);
        Split {
            low: [lp(left, CROSSOVERS_HZ[0]), lp(right, CROSSOVERS_HZ[0])],
            upper: [lp(left, CROSSOVERS_HZ[1]), lp(right, CROSSOVERS_HZ[1])],
        }
    }

    /// Band `b` of channel `c` at sample `i`, given that channel's input.
    fn band(&self, b: usize, c: usize, i: usize, input: f32) -> f32 {
        match b {
            0 => self.low[c][i],
            1 => self.upper[c][i] - self.low[c][i],
            _ => input - self.upper[c][i],
        }
    }

    /// Stereo-linked level of band `b`: the larger channel magnitude.
    fn level(&self, b: usize, i: usize, l: f32, r: f32) -> f32 {
        self.band(b, 0, i, l).abs().max(self.band(b, 1, i, r).abs())
    }
}

/// One band's detector and the windows it counts audible samples by.
type Band = (Detector, Windows);

/// One band's detector, or `None` if the band is silent.
fn detector(split: &Split, b: usize, (left, right): (&[f32], &[f32]), sample_rate: u32, depth: f64) -> Option<Band> {
    let levels = (0..left.len()).map(|i| split.level(b, i, left[i], right[i]));
    let windows = Windows::new(levels, sample_rate);
    let loud = windows.percentile_db(LOUD_PERCENTILE)?;
    let (ratio, timing) = BANDS[b];
    let ratio = scaled_ratio(ratio, depth);
    let curve = Curve { threshold_db: loud + ABOVE_LOUD_DB, ratio, knee_db: KNEE_DB, max_db: MAX_REDUCTION_DB };
    Some((Detector::new(curve, timing, sample_rate), windows))
}

/// Compresses in place, `depth` times as hard as designed (1 = as
/// designed). Returns the reduction in each band.
pub fn compress(left: &mut [f32], right: &mut [f32], sample_rate: u32, depth: f64) -> MultibandReport {
    let n = left.len().min(right.len());
    let (left, right) = (&mut left[..n], &mut right[..n]);
    let split = Split::new(left, right, sample_rate);
    let mut detectors: Vec<_> = (0..3).map(|b| detector(&split, b, (left, right), sample_rate, depth)).collect();
    for i in 0..n {
        let (l, r) = (left[i], right[i]);
        let (mut out_l, mut out_r) = (0.0f32, 0.0f32);
        for (b, d) in detectors.iter_mut().enumerate() {
            let g = d.as_mut().map_or(1.0, |(det, w)| gain(det.step(split.level(b, i, l, r), w.audible(i))));
            out_l += g * split.band(b, 0, i, l);
            out_r += g * split.band(b, 1, i, r);
        }
        left[i] = out_l;
        right[i] = out_r;
    }
    let report = |b: usize| detectors[b].as_ref().map_or(Reduction::default(), |(d, _)| d.report());
    [report(0), report(1), report(2)]
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_signals::{noise, sine};

    #[test]
    fn bands_add_back_up_to_the_input() {
        let sr = 48_000;
        let l = noise(sr as usize, 0.3, 1);
        let r = noise(sr as usize, 0.3, 2);
        let split = Split::new(&l, &r, sr);
        for i in (0..l.len()).step_by(97) {
            let sum: f32 = (0..3).map(|b| split.band(b, 0, i, l[i])).sum();
            assert!((sum - l[i]).abs() < 1e-5, "{i}: {sum} vs {}", l[i]);
        }
    }

    /// A steady 1 kHz tone and 8 kHz tone, over a 60 Hz bass that swells
    /// up for 50 ms once a second (with 5 ms fades, like a played note).
    fn boomy(sr: u32, seconds: usize) -> Vec<f32> {
        let len = seconds as f32;
        let (mid, high, bass) = (sine(1000.0, 0.2, sr, len), sine(8000.0, 0.05, sr, len), sine(60.0, 1.0, sr, len));
        let (burst, fade) = (sr as usize / 20, sr as usize / 200);
        let swell = |t: usize| {
            let edge = t.min(burst.saturating_sub(t)).min(fade) as f32 / fade as f32;
            if t < burst {
                0.5 - 0.5 * (std::f32::consts::PI * edge).cos()
            } else {
                0.0
            }
        };
        // The whole signal fades in and out over 50 ms, as songs do.
        let n = mid.len();
        let ends = |i: usize| (i.min(n - 1 - i) as f32 / (sr as f32 / 20.0)).min(1.0);
        (0..n).map(|i| ends(i) * (mid[i] + high[i] + bass[i] * (0.1 + 0.4 * swell(i % sr as usize)))).collect()
    }

    #[test]
    fn tames_bass_bursts_and_leaves_steady_bands_alone() {
        let sr = 48_000;
        let x = boomy(sr, 10);
        let (mut l, mut r) = (x.clone(), x.clone());
        let [low, mid, high] = compress(&mut l, &mut r, sr, 1.0);
        assert!(low.max_db > 2.0, "{low:?}");
        assert!(low.max_db <= MAX_REDUCTION_DB + 1e-9);
        assert!(mid.max_db < 0.3 && high.max_db < 0.3, "{mid:?} {high:?}");
        // Outside the bursts the signal is essentially untouched.
        let i = 5 * sr as usize + sr as usize / 2;
        assert!((l[i] - x[i]).abs() < 0.01, "{} vs {}", l[i], x[i]);
    }

    #[test]
    fn silence_passes_through() {
        let (mut l, mut r) = (vec![0.0f32; 4800], vec![0.0f32; 4800]);
        assert_eq!(compress(&mut l, &mut r, 48_000, 1.0), [Reduction::default(); 3]);
        assert!(l.iter().all(|&v| v == 0.0));
    }

    #[test]
    fn depth_scales_the_reduction() {
        let sr = 48_000;
        let x = boomy(sr, 6);
        let run = |depth| {
            let (mut l, mut r) = (x.clone(), x.clone());
            let [low, ..] = compress(&mut l, &mut r, sr, depth);
            (l, low.max_db)
        };
        // At depth 0 the bands just add back up to the input.
        let (none, none_db) = run(0.0);
        assert_eq!(none_db, 0.0);
        assert!(none.iter().zip(&x).all(|(a, b)| (a - b).abs() < 1e-5));
        let (half, full) = (run(0.5).1, run(1.0).1);
        assert!(half > 0.5 && half < full - 0.5, "{half} vs {full}");
    }
}
