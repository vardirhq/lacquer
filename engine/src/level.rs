//! Loudness matching: brings a finished track to a loudness target with gain
//! alone, and the true-peak limiter only where the gain would push peaks over
//! the ceiling. Nothing else in the chain runs, so the track's tone and
//! dynamics stay as they were. Used to bring a batch of tracks (an album or a
//! set) to one loudness.

use crate::analysis::{measure, Measurement};
use crate::chain::{gain_cut, loudness_passes, MasterSettings};
use crate::limiter::LimiterSettings;

/// A track after matching, and what was done to it.
pub struct Matched {
    pub left: Vec<f32>,
    pub right: Vec<f32>,
    pub input: Measurement,
    pub output: Measurement,
    /// Gain applied before the limiter, in dB.
    pub gain_db: f64,
    /// The limiter's largest gain reduction in dB (0 when it did nothing).
    pub limited_db: f64,
}

/// Brings `left`/`right` to `target_lufs`, with true peaks at or under `ceiling_db` dBTP.
pub fn match_loudness(
    left: &[f32],
    right: &[f32],
    sample_rate: u32,
    target_lufs: f64,
    ceiling_db: f64,
) -> Result<Matched, String> {
    let input = measure(left, right, sample_rate)?;
    let limiter = LimiterSettings { ceiling_db, ..LimiterSettings::default() };
    let s = MasterSettings { target_lufs, limiter, ..MasterSettings::default() };
    let r = match loudness_passes(left, right, sample_rate, &s, &mut |_| {})? {
        Some(r) => r,
        None => gain_cut(left, right, sample_rate, ceiling_db)?,
    };
    Ok(Matched {
        left: r.left,
        right: r.right,
        input,
        output: r.output,
        gain_db: r.gain_db,
        limited_db: r.gain_reduction_db,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_signals::noise;

    /// Noise faded in and out over a second, so the meters see no hard edges.
    fn faded(amp: f32, seed: u32) -> Vec<f32> {
        let sr = 48_000;
        let mut x = noise(sr * 8, amp, seed);
        let n = x.len();
        for i in 0..sr {
            let g = i as f32 / sr as f32;
            x[i] *= g;
            x[n - 1 - i] *= g;
        }
        x
    }

    #[test]
    fn turning_down_is_gain_alone() {
        let (l, r) = (faded(0.3, 1), faded(0.3, 2));
        let m = match_loudness(&l, &r, 48_000, -20.0, -1.0).unwrap();
        assert!((m.output.integrated_lufs - -20.0).abs() < 0.1, "{:?}", m.output);
        assert_eq!(m.limited_db, 0.0);
        // Every sample scaled by the same factor.
        let g = m.left[48_000 * 4] / l[48_000 * 4];
        assert!((m.left[48_000 * 2] / l[48_000 * 2] - g).abs() < 1e-4);
    }

    #[test]
    fn turning_up_limits_peaks_under_the_ceiling() {
        let (l, r) = (faded(0.05, 3), faded(0.05, 4));
        let m = match_loudness(&l, &r, 48_000, -5.0, -1.0).unwrap();
        assert!(m.output.true_peak_dbtp <= -1.0, "{:?}", m.output);
        assert!(m.limited_db > 0.0);
        assert!((m.output.integrated_lufs - -5.0).abs() < 0.5, "{:?}", m.output);
    }
}
