//! Offline look-ahead peak limiter.
//!
//! Because Lacquer renders whole files, the limiter can look forward freely
//! and adds no latency. The gain curve is built in three passes:
//!
//! 1. required gain per sample so the linked stereo peak stays under the
//!    ceiling. Peaks are found on a 4x oversampled reconstruction, so peaks
//!    *between* samples (true peaks) count, not just the sample values;
//! 2. a forward minimum over the look-ahead window followed by a moving
//!    average of the same length. Every averaged value at sample `i` comes from
//!    windows that all contain `i`, so the result never exceeds the required
//!    gain at `i`: no overs, and the gain ramps down smoothly before a peak;
//! 3. a release stage that only slows gain *increases*, which keeps the
//!    guarantee from step 2.
//!
//! Sample peaks are guaranteed to stay under the ceiling. True peaks land
//! within a small margin because the gain changes slightly across the
//! interpolation filter's span; `chain::master` measures the result and
//! tightens the ceiling if needed.

use std::collections::VecDeque;

#[derive(Debug, Clone, Copy)]
pub struct LimiterSettings {
    /// Output ceiling in dBTP (true peak).
    pub ceiling_db: f64,
    /// Look-ahead (and attack) time in milliseconds.
    pub lookahead_ms: f64,
    /// Sustained release time constant in milliseconds.
    pub release_ms: f64,
}

impl Default for LimiterSettings {
    fn default() -> Self {
        Self { ceiling_db: -1.0, lookahead_ms: 5.0, release_ms: 80.0 }
    }
}

/// Applies the limiter in place. Returns the maximum gain reduction in dB
/// (a positive number, 0.0 when nothing was limited).
/// `out[j] = min(x[j ..= j + window - 1])`, in linear time (monotonic deque).
fn forward_min(x: &[f32], window: usize) -> Vec<f32> {
    let mut out = vec![1.0f32; x.len()];
    let mut dq: VecDeque<usize> = VecDeque::new();
    for i in (0..x.len()).rev() {
        while dq.back().is_some_and(|&back| x[back] >= x[i]) {
            dq.pop_back();
        }
        dq.push_back(i);
        while dq.front().is_some_and(|&front| front >= i + window) {
            dq.pop_front();
        }
        out[i] = x[dq[0]];
    }
    out
}

pub fn limit(left: &mut [f32], right: &mut [f32], sample_rate: u32, s: LimiterSettings) -> f64 {
    let n = left.len().min(right.len());
    if n == 0 {
        return 0.0;
    }
    let ceiling = crate::analysis::from_db(s.ceiling_db) as f32;
    let la = ((s.lookahead_ms / 1000.0 * sample_rate as f64).round() as usize).max(1);

    // 1. Required gain, from true (inter-sample) peaks of both channels.
    let peaks_l = crate::oversample::peaks_around_samples(&left[..n], ceiling);
    let peaks_r = crate::oversample::peaks_around_samples(&right[..n], ceiling);
    let required: Vec<f32> = (0..n)
        .map(|i| {
            let peak = peaks_l[i].max(peaks_r[i]);
            if peak > ceiling {
                ceiling / peak
            } else {
                1.0
            }
        })
        .collect();

    // 2a. Forward minimum over the look-ahead window.
    let fwd = forward_min(&required, la);

    // 2b. Backward moving average over la samples (missing samples before the
    //     start count as unity gain, which is >= any fwd value, so the bound
    //     still holds because we take the min with fwd[i] itself below).
    let mut smoothed = vec![1.0f32; n];
    let mut sum = 0.0f64;
    for i in 0..n {
        sum += fwd[i] as f64;
        if i >= la {
            sum -= fwd[i - la] as f64;
        }
        let count = (i + 1).min(la) as f64;
        let avg = (sum / count) as f32;
        // Early samples average fewer than la values; their windows still all
        // contain i, so the bound holds. min() guards float rounding.
        smoothed[i] = avg.min(fwd[i].max(required[i]));
    }

    // 3. Release.
    let release_coef = (-1.0 / (s.release_ms / 1000.0 * sample_rate as f64)).exp() as f32;
    // Recover faster after an isolated hit. A leaky count of time spent
    // over the ceiling restores the full release on sustained peaks.
    let fast = release_coef.powi(2);
    let memory = (-1.0 / (0.05 * sample_rate as f32)).exp();
    let mut activity = 0.0f32;
    let mut g = 1.0f32;
    let mut min_gain = 1.0f32;
    for i in 0..n {
        let target = smoothed[i];
        activity += (1.0 - memory) * (f32::from(target < 0.999) - activity);
        let release_coef = fast + (release_coef - fast) * (activity * 3.0).min(1.0);
        g = if target < g { target } else { target + (g - target) * release_coef };
        // Never exceed what this sample needs (float safety).
        let gi = g.min(required[i]);
        left[i] *= gi;
        right[i] *= gi;
        min_gain = min_gain.min(gi);
    }

    -crate::analysis::to_db(min_gain as f64)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_signals::sine;

    #[test]
    fn isolated_hits_release_faster_than_sustained_overload() {
        let recovery = |start: usize| {
            let mut l = vec![0.1; 16000];
            for (i, x) in l.iter_mut().enumerate() {
                let fade = (i.min(15999 - i) as f32 / 400.0).min(1.0);
                let hit = ((i as f32 - start as f32).min(8000.0 - i as f32) / 32.0).clamp(0.0, 1.0);
                *x = fade * (0.1 + hit * 1.6);
            }
            let mut r = l.clone();
            limit(&mut l, &mut r, 16000, LimiterSettings::default());
            l[8640]
        };
        assert!(recovery(7900) > recovery(2000) + 0.003);
    }

    #[test]
    fn never_exceeds_ceiling() {
        let mut l = sine(100.0, 2.0, 48_000, 2.0);
        let mut r = sine(150.0, 1.5, 48_000, 2.0);
        // Add sharp transients.
        for k in (0..l.len()).step_by(9_000) {
            l[k] = 4.0;
            r[k] = -3.5;
        }
        let gr = limit(&mut l, &mut r, 48_000, LimiterSettings::default());
        let ceiling = crate::analysis::from_db(-1.0) as f32;
        let peak = l.iter().chain(r.iter()).fold(0.0f32, |m, x| m.max(x.abs()));
        assert!(peak <= ceiling * 1.000_01, "peak {peak} ceiling {ceiling}");
        assert!(gr > 10.0, "gain reduction {gr}");
    }

    #[test]
    fn true_peaks_stay_near_the_ceiling() {
        // fs/4 sine at 45°: samples read -3 dB below the true peak.
        let mut l: Vec<f32> = (0..48_000)
            .map(|i| 1.2 * (std::f32::consts::FRAC_PI_2 * i as f32 + std::f32::consts::FRAC_PI_4).sin())
            .collect();
        let mut r = l.clone();
        limit(&mut l, &mut r, 48_000, LimiterSettings::default());
        let m = crate::analysis::measure(&l, &r, 48_000).unwrap();
        assert!(m.true_peak_dbtp <= -1.0 + 0.1, "{m:?}");
    }

    #[test]
    fn quiet_signal_is_untouched() {
        let orig = sine(440.0, 0.25, 48_000, 1.0);
        let (mut l, mut r) = (orig.clone(), orig.clone());
        let gr = limit(&mut l, &mut r, 48_000, LimiterSettings::default());
        assert_eq!(gr, 0.0);
        assert_eq!(l, orig);
    }

    #[test]
    fn gain_ramps_down_before_a_peak() {
        let mut l = vec![0.5f32; 4_800];
        l[2_400] = 2.0;
        let mut r = l.clone();
        limit(&mut l, &mut r, 48_000, LimiterSettings::default());
        // Look-ahead of 5 ms = 240 samples: the sample just before the peak
        // is already attenuated, one well before the window is not.
        assert!(l[2_399] < 0.5);
        assert!((l[2_000] - 0.5).abs() < 1e-6);
    }
}
