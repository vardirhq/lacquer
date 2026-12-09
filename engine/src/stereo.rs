//! Mono low end: removes stereo width below a crossover frequency, so kick
//! and bass sit solidly in the centre (tighter on speakers and in clubs, and
//! safer for vinyl cutting).
//!
//! Only the side signal (L−R) changes. Its low band is found with a
//! zero-phase filter (a 2nd-order Butterworth low-pass run forwards and then
//! backwards) and subtracted. Because the filter adds no phase shift, the
//! split is exact: the side signal above the crossover is untouched, and the
//! mid signal (L+R) — what you hear in mono — does not change at all.

use crate::analysis::to_db;

/// What mono low end did.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct BassReport {
    pub crossover_hz: f64,
    /// Energy of the side signal below the crossover, relative to the mid
    /// signal below it, in dB, before processing. Very low values mean the
    /// bass was already mono.
    pub width_before_db: f64,
}

/// Below this, the bass counts as already mono and is left alone.
pub const ALREADY_MONO_DB: f64 = -40.0;

fn lowpass_coefs(sample_rate: u32, cutoff: f64) -> [f64; 5] {
    let w0 = 2.0 * std::f64::consts::PI * cutoff / sample_rate as f64;
    let (sin, cos) = w0.sin_cos();
    let alpha = sin / (2.0 * std::f64::consts::FRAC_1_SQRT_2);
    let a0 = 1.0 + alpha;
    let b0 = (1.0 - cos) / 2.0 / a0;
    [b0, (1.0 - cos) / a0, b0, -2.0 * cos / a0, (1.0 - alpha) / a0]
}

fn biquad(x: &mut [f64], c: &[f64; 5]) {
    let (mut x1, mut x2, mut y1, mut y2) = (0.0, 0.0, 0.0, 0.0);
    for v in x.iter_mut() {
        let y = c[0] * *v + c[1] * x1 + c[2] * x2 - c[3] * y1 - c[4] * y2;
        x2 = x1;
        x1 = *v;
        y2 = y1;
        y1 = y;
        *v = y;
    }
}

/// Zero-phase low-pass (forwards, then backwards). The ends are padded with
/// a mirrored copy of the signal so the filter starts and stops smoothly.
fn zero_phase_lowpass(x: &[f32], sample_rate: u32, cutoff: f64) -> Vec<f64> {
    let n = x.len();
    if n < 2 {
        return x.iter().map(|&v| v as f64).collect();
    }
    let pad = ((6.0 * sample_rate as f64 / cutoff) as usize).min(n - 1);
    let mut ext: Vec<f64> = Vec::with_capacity(n + 2 * pad);
    // Mirror the signal at each edge. The mirror has no level shift, and the
    // corner it makes is high-frequency, which the low-pass ignores.
    ext.extend((1..=pad).rev().map(|i| x[i] as f64));
    ext.extend(x.iter().map(|&v| v as f64));
    ext.extend((1..=pad).map(|i| x[n - 1 - i] as f64));
    let c = lowpass_coefs(sample_rate, cutoff);
    biquad(&mut ext, &c);
    ext.reverse();
    biquad(&mut ext, &c);
    ext.reverse();
    ext[pad..pad + n].to_vec()
}

fn energy(x: &[f64]) -> f64 {
    x.iter().map(|v| v * v).sum()
}

fn low_bands(left: &[f32], right: &[f32], sample_rate: u32, crossover_hz: f64) -> (Vec<f64>, Vec<f64>) {
    let n = left.len().min(right.len());
    let mid: Vec<f32> = (0..n).map(|i| 0.5 * (left[i] + right[i])).collect();
    let side: Vec<f32> = (0..n).map(|i| 0.5 * (left[i] - right[i])).collect();
    (
        zero_phase_lowpass(&mid, sample_rate, crossover_hz),
        zero_phase_lowpass(&side, sample_rate, crossover_hz),
    )
}

fn width_db(mid_low: &[f64], side_low: &[f64]) -> f64 {
    to_db((energy(side_low) / energy(mid_low).max(1e-30)).sqrt())
}

/// Level of the side signal below `crossover_hz` relative to the mid signal
/// below it, in dB (the `width_before_db` that [`mono_low_end`] reports).
pub fn bass_width_db(left: &[f32], right: &[f32], sample_rate: u32, crossover_hz: f64) -> f64 {
    let (mid_low, side_low) = low_bands(left, right, sample_rate, crossover_hz);
    width_db(&mid_low, &side_low)
}

/// Makes everything below `crossover_hz` mono, in place.
pub fn mono_low_end(left: &mut [f32], right: &mut [f32], sample_rate: u32, crossover_hz: f64) -> BassReport {
    let n = left.len().min(right.len());
    let (mid_low, side_low) = low_bands(left, right, sample_rate, crossover_hz);
    let width_before_db = width_db(&mid_low, &side_low);
    let report = BassReport { crossover_hz, width_before_db };
    if width_before_db < ALREADY_MONO_DB {
        return report;
    }
    for i in 0..n {
        let (l, r) = (left[i] as f64, right[i] as f64);
        let (mid, side) = (0.5 * (l + r), 0.5 * (l - r) - side_low[i]);
        left[i] = (mid + side) as f32;
        right[i] = (mid - side) as f32;
    }
    report
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_signals::{noise, sine};

    fn rms_db(x: &[f32]) -> f64 {
        to_db((x.iter().map(|v| (v * v) as f64).sum::<f64>() / x.len() as f64).sqrt())
    }
    fn side_of(l: &[f32], r: &[f32]) -> Vec<f32> {
        l.iter().zip(r).map(|(a, b)| 0.5 * (a - b)).collect()
    }

    /// A stereo signal: shared `mid`, plus `side` added to L and taken from R.
    fn stereo(mid: &[f32], side: &[f32]) -> (Vec<f32>, Vec<f32>) {
        (mid.iter().zip(side).map(|(m, s)| m + s).collect(), mid.iter().zip(side).map(|(m, s)| m - s).collect())
    }

    #[test]
    fn removes_wide_bass_and_keeps_wide_highs() {
        let sr = 48_000;
        let mid = sine(60.0, 0.3, sr, 4.0);
        let low_side = sine(40.0, 0.2, sr, 4.0);
        let high_side = sine(2000.0, 0.2, sr, 4.0);
        let core = 48_000..144_000; // away from the edges

        let (mut l, mut r) = stereo(&mid, &low_side);
        let rep = mono_low_end(&mut l, &mut r, sr, 120.0);
        assert!(rep.width_before_db > -6.0, "{rep:?}");
        let s = side_of(&l, &r);
        assert!(rms_db(&s[core.clone()]) - rms_db(&low_side[core.clone()]) < -20.0, "40 Hz side cut by > 20 dB");

        let (mut l, mut r) = stereo(&mid, &high_side);
        mono_low_end(&mut l, &mut r, sr, 120.0);
        let s = side_of(&l, &r);
        let change = rms_db(&s[core.clone()]) - rms_db(&high_side[core]);
        assert!(change.abs() < 0.05, "2 kHz side changed by {change:.3} dB");
    }

    #[test]
    fn mono_sum_is_unchanged() {
        let (l0, r0) = (noise(48_000 * 2, 0.3, 1), noise(48_000 * 2, 0.3, 2));
        let (mut l, mut r) = (l0.clone(), r0.clone());
        mono_low_end(&mut l, &mut r, 48_000, 120.0);
        for i in 0..l.len() {
            assert!(((l[i] + r[i]) - (l0[i] + r0[i])).abs() < 1e-5, "sample {i}");
        }
    }

    #[test]
    fn already_mono_bass_is_left_alone() {
        let x = noise(48_000 * 2, 0.3, 3);
        let (mut l, mut r) = (x.clone(), x.clone());
        let rep = mono_low_end(&mut l, &mut r, 48_000, 120.0);
        assert!(rep.width_before_db < ALREADY_MONO_DB, "{rep:?}");
        assert_eq!(l, x);
        assert_eq!(r, x);
    }

    #[test]
    fn edges_have_no_clicks() {
        // A steady wide signal: the output at the very start and end should
        // follow the input closely (no filter start-up transient).
        let sr = 48_000;
        let mid = sine(300.0, 0.2, sr, 1.0);
        let side = sine(1000.0, 0.2, sr, 1.0);
        let (l0, r0) = stereo(&mid, &side);
        let (mut l, mut r) = (l0.clone(), r0.clone());
        mono_low_end(&mut l, &mut r, sr, 120.0);
        for i in (0..200).chain(l.len() - 200..l.len()) {
            assert!((l[i] - l0[i]).abs() < 0.02, "sample {i}: {} vs {}", l[i], l0[i]);
        }
    }
}
