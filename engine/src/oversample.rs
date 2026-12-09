//! Inter-sample peak detection by 4× oversampling (ITU-R BS.1770 style).
//!
//! A digital signal's sample values are not its real peaks: the waveform a DAC
//! reconstructs can swing higher between samples. To find those peaks we
//! evaluate the band-limited reconstruction at 1/4, 2/4 and 3/4 of the way
//! between every pair of samples, using a windowed-sinc interpolator.

/// Oversampling factor.
pub const FACTOR: usize = 4;
/// Taps on each side of the interpolation point.
const HALF: usize = 12;
const TAPS: usize = 2 * HALF;

/// Interpolation filters for the in-between phases 1/4, 2/4, 3/4.
struct Phases {
    /// `taps[p][j]` multiplies `x[i + j + 1 - HALF]` for the point `i + (p+1)/4`.
    taps: [[f32; TAPS]; FACTOR - 1],
    /// Sum of absolute taps per phase: bounds how far a phase can overshoot.
    abs_sum: [f32; FACTOR - 1],
}

fn phases() -> Phases {
    let mut taps = [[0.0f32; TAPS]; FACTOR - 1];
    let mut abs_sum = [0.0f32; FACTOR - 1];
    for p in 0..FACTOR - 1 {
        let t = (p + 1) as f64 / FACTOR as f64;
        let mut sum = 0.0;
        for (j, tap) in taps[p].iter_mut().enumerate() {
            let k = j as f64 + 1.0 - HALF as f64; // sample offset, -HALF+1 ..= HALF
            let u = t - k; // distance from the interpolation point
            let sinc = if u == 0.0 { 1.0 } else { (std::f64::consts::PI * u).sin() / (std::f64::consts::PI * u) };
            // Blackman window over |u| < HALF.
            let w = 0.42
                + 0.5 * (std::f64::consts::PI * u / HALF as f64).cos()
                + 0.08 * (2.0 * std::f64::consts::PI * u / HALF as f64).cos();
            *tap = (sinc * w) as f32;
            sum += sinc * w;
        }
        // Unity gain at DC.
        for tap in taps[p].iter_mut() {
            *tap /= sum as f32;
        }
        abs_sum[p] = taps[p].iter().map(|t| t.abs()).sum();
    }
    Phases { taps, abs_sum }
}

/// For each sample `i`, the largest absolute value of the reconstructed
/// waveform at or around it: the sample itself and the interpolated points in
/// the intervals on either side, `(i-1, i)` and `(i, i+1)`.
///
/// Intervals that provably cannot exceed `threshold` are skipped, which keeps
/// this fast on quiet material. Values returned below `threshold` are
/// therefore only lower bounds; at or above it they are exact.
pub fn peaks_around_samples(x: &[f32], threshold: f32) -> Vec<f32> {
    let n = x.len();
    let ph = phases();
    let max_gain = ph.abs_sum.iter().cloned().fold(0.0f32, f32::max);
    let at = |k: isize| if k >= 0 && (k as usize) < n { x[k as usize] } else { 0.0 };

    // Sliding max of |x| over each interval's filter span [i-HALF+1, i+HALF].
    let window_max = sliding_abs_max(x, HALF - 1, HALF);

    // between[i] = peak of interpolated points strictly between i and i+1.
    let mut between = vec![0.0f32; n];
    for i in 0..n {
        if window_max[i] * max_gain <= threshold {
            continue; // cannot reach the threshold
        }
        let mut peak = 0.0f32;
        for taps in &ph.taps[..FACTOR - 1] {
            let mut acc = 0.0f32;
            for (j, tap) in taps.iter().enumerate() {
                acc += tap * at(i as isize + j as isize + 1 - HALF as isize);
            }
            peak = peak.max(acc.abs());
        }
        between[i] = peak;
    }

    (0..n)
        .map(|i| {
            let left = if i > 0 { between[i - 1] } else { 0.0 };
            x[i].abs().max(left).max(between[i])
        })
        .collect()
}

/// `out[i] = max(|x[j]|)` for `j` in `[i - before, i + after]`, clamped to the slice.
fn sliding_abs_max(x: &[f32], before: usize, after: usize) -> Vec<f32> {
    use std::collections::VecDeque;
    let n = x.len();
    let mut out = vec![0.0f32; n];
    let mut dq: VecDeque<usize> = VecDeque::new();
    let mut next = 0usize; // next index to push
    for (i, o) in out.iter_mut().enumerate() {
        let hi = (i + after).min(n.saturating_sub(1));
        while next <= hi && next < n {
            while let Some(&b) = dq.back() {
                if x[b].abs() <= x[next].abs() {
                    dq.pop_back();
                } else {
                    break;
                }
            }
            dq.push_back(next);
            next += 1;
        }
        while let Some(&f) = dq.front() {
            if f + before < i {
                dq.pop_front();
            } else {
                break;
            }
        }
        *o = dq.front().map_or(0.0, |&f| x[f].abs());
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_the_peak_of_a_sine_sampled_off_its_crest() {
        // fs/4 sine with a 45° phase offset: every sample sits at ±0.7071,
        // but the true peak is 1.0.
        let x: Vec<f32> =
            (0..400).map(|i| (std::f32::consts::FRAC_PI_2 * i as f32 + std::f32::consts::FRAC_PI_4).sin()).collect();
        let sample_peak = x.iter().fold(0.0f32, |m, v| m.max(v.abs()));
        assert!((sample_peak - std::f32::consts::FRAC_1_SQRT_2).abs() < 1e-3);
        let p = peaks_around_samples(&x, 0.0);
        let mid = p[100..300].iter().cloned().fold(0.0f32, f32::max);
        assert!((mid - 1.0).abs() < 0.01, "found {mid}");
    }

    #[test]
    fn matches_samples_for_slow_signals() {
        let x: Vec<f32> = (0..2000).map(|i| 0.5 * (i as f32 * 0.001).sin()).collect();
        let p = peaks_around_samples(&x, 0.0);
        for i in 100..1900 {
            assert!((p[i] - x[i].abs()).abs() < 1e-3);
        }
    }

    #[test]
    fn skipping_never_hides_peaks_above_threshold() {
        let x = crate::test_signals::noise(5000, 0.6, 7);
        let exact = peaks_around_samples(&x, 0.0);
        let fast = peaks_around_samples(&x, 0.5);
        for i in 0..x.len() {
            if exact[i] >= 0.5 {
                assert_eq!(exact[i], fast[i]);
            }
        }
    }

    #[test]
    fn sliding_max_is_correct() {
        let x = [0.1, -0.9, 0.2, 0.3, -0.4, 0.0];
        assert_eq!(sliding_abs_max(&x, 1, 1), vec![0.9, 0.9, 0.9, 0.4, 0.4, 0.4]);
    }
}
