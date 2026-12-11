//! Tone matching: an EQ curve that moves a mix's tonal balance toward a
//! reference track, applied as a linear-phase FIR filter.
//!
//! Curves are deliberately gentle: the difference between the two tracks is
//! levelled (overall loudness is handled later in the chain), smoothed across
//! neighbouring bands and capped, because matching a reference exactly
//! sounds worse than matching its broad shape.

use rustfft::{num_complex::Complex, FftPlanner};

use crate::spectrum::{Balance, Bands, BANDS, BAND_CENTERS};

/// Largest boost or cut, in dB, at full strength.
pub const MAX_DB: f64 = 6.0;
/// No boosts below this frequency: it would only add rumble.
const NO_BOOST_BELOW_HZ: f64 = 30.0;
/// Boosts above this frequency are limited to `AIR_MAX_DB`.
const AIR_FROM_HZ: f64 = 16_000.0;
const AIR_MAX_DB: f64 = 3.0;
/// The side signal is treated as absent when it is this far below the mid.
const SIDE_ABSENT_DB: f64 = 40.0;

/// Gain per 1/3-octave band, in dB, for the mid and side signals.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Curve {
    pub mid: Bands,
    pub side: Bands,
}

impl Curve {
    pub fn flat() -> Self {
        Self { mid: [0.0; BANDS], side: [0.0; BANDS] }
    }

    /// Every band's gain times `k`, within ±[`MAX_DB`]. Signs are kept, so a
    /// band that may only be cut is never boosted.
    pub fn scaled(self, k: f64) -> Self {
        let scale = |b: Bands| b.map(|g| (g * k).clamp(-MAX_DB, MAX_DB));
        Self { mid: scale(self.mid), side: scale(self.side) }
    }
}

fn mean_level(bands: &Bands) -> f64 {
    // Average power over the bands that carry most musical energy.
    let range: Vec<f64> = bands
        .iter()
        .zip(BAND_CENTERS)
        .filter(|(_, f)| (100.0..=10_000.0).contains(f))
        .map(|(v, _)| 10f64.powf(v / 10.0))
        .collect();
    10.0 * (range.iter().sum::<f64>() / range.len() as f64).log10()
}

/// Smoothing passes for tone matching to a reference.
const MATCH_SMOOTHING: usize = 2;

/// `bands` shifted so their mean level from 100 Hz to 10 kHz is 0 dB, as
/// curves are compared throughout Lacquer.
pub fn levelled(bands: &Bands) -> Bands {
    let m = mean_level(bands);
    bands.map(|v| v - m)
}

/// `target` minus `mix`, per band in dB, with both levelled on their mean
/// from 100 Hz to 10 kHz, so only the shape differs.
pub fn level_difference(mix: &Bands, target: &Bands) -> Bands {
    let (m0, t0) = (mean_level(mix), mean_level(target));
    std::array::from_fn(|b| (target[b] - t0) - (mix[b] - m0))
}

/// Smooths per-band values across neighbours (1-2-1), `passes` times. More
/// passes keep only broader shapes.
pub fn smooth(mut bands: Bands, passes: usize) -> Bands {
    for _ in 0..passes {
        let prev = bands;
        bands = std::array::from_fn(|b| {
            0.25 * prev[b.saturating_sub(1)] + 0.5 * prev[b] + 0.25 * prev[(b + 1).min(BANDS - 1)]
        });
    }
    bands
}

fn match_bands(mix: &Bands, reference: &Bands, strength: f64) -> Bands {
    let smooth = smooth(level_difference(mix, reference), MATCH_SMOOTHING);
    let mut out = [0.0; BANDS];
    for b in 0..BANDS {
        let f = BAND_CENTERS[b];
        let mut g = (smooth[b] * strength).clamp(-MAX_DB, MAX_DB);
        if f < NO_BOOST_BELOW_HZ {
            g = g.min(0.0);
        }
        if f >= AIR_FROM_HZ {
            g = g.min(AIR_MAX_DB);
        }
        out[b] = g;
    }
    out
}

/// The EQ curve that moves `mix` toward `reference`. `strength` scales it
/// (1.0 = full match within the caps).
pub fn match_curve(mix: &Balance, reference: &Balance, strength: f64) -> Curve {
    let side_present = |b: &Balance| mean_level(&b.side) > mean_level(&b.mid) - SIDE_ABSENT_DB;
    let side = if side_present(mix) && side_present(reference) {
        match_bands(&mix.side, &reference.side, strength)
    } else {
        [0.0; BANDS]
    };
    Curve { mid: match_bands(&mix.mid, &reference.mid, strength), side }
}

// ---------- Applying a curve ----------

/// Filter length. Odd, so the filter is symmetric with a whole-sample delay.
const TAPS: usize = 4095;
const DESIGN_SIZE: usize = 8192;

/// Interpolates a band curve (dB) at `f` Hz, linearly in log-frequency.
fn curve_at(bands: &Bands, f: f64) -> f64 {
    if f <= BAND_CENTERS[0] {
        return bands[0];
    }
    if f >= BAND_CENTERS[BANDS - 1] {
        return bands[BANDS - 1];
    }
    let i = BAND_CENTERS.iter().position(|&c| c > f).unwrap();
    let (f0, f1) = (BAND_CENTERS[i - 1], BAND_CENTERS[i]);
    let t = (f / f0).ln() / (f1 / f0).ln();
    bands[i - 1] + t * (bands[i] - bands[i - 1])
}

/// Linear-phase FIR with the curve's magnitude response.
fn design(bands: &Bands, sample_rate: u32) -> Vec<f32> {
    let mut planner = FftPlanner::<f64>::new();
    let ifft = planner.plan_fft_inverse(DESIGN_SIZE);
    let mut spec: Vec<Complex<f64>> = (0..DESIGN_SIZE)
        .map(|k| {
            let k = k.min(DESIGN_SIZE - k); // mirror: real, zero-phase response
            let f = k as f64 * sample_rate as f64 / DESIGN_SIZE as f64;
            Complex::new(10f64.powf(curve_at(bands, f) / 20.0), 0.0)
        })
        .collect();
    ifft.process(&mut spec);
    let half = (TAPS / 2) as isize;
    (0..TAPS)
        .map(|n| {
            let idx = (n as isize - half).rem_euclid(DESIGN_SIZE as isize) as usize;
            let x = (n as f64) / (TAPS - 1) as f64;
            let w = 0.42 - 0.5 * (2.0 * std::f64::consts::PI * x).cos() + 0.08 * (4.0 * std::f64::consts::PI * x).cos();
            (spec[idx].re / DESIGN_SIZE as f64 * w) as f32
        })
        .collect()
}

/// Convolves `x` with `h` (FFT overlap-add), compensating the filter's delay
/// so the output lines up with the input and has the same length.
fn convolve(x: &[f32], h: &[f32]) -> Vec<f32> {
    let n = x.len();
    if n == 0 {
        return Vec::new();
    }
    let size = 16_384;
    let block = size - h.len() + 1;
    let mut planner = FftPlanner::<f32>::new();
    let fft = planner.plan_fft_forward(size);
    let ifft = planner.plan_fft_inverse(size);
    let mut hf: Vec<Complex<f32>> = (0..size).map(|i| Complex::new(h.get(i).copied().unwrap_or(0.0), 0.0)).collect();
    fft.process(&mut hf);

    let delay = h.len() / 2;
    let mut out = vec![0.0f32; n + h.len()];
    let mut buf = vec![Complex::new(0.0f32, 0.0); size];
    let mut start = 0;
    while start < n {
        let end = (start + block).min(n);
        for (i, b) in buf.iter_mut().enumerate() {
            *b = Complex::new(if start + i < end { x[start + i] } else { 0.0 }, 0.0);
        }
        fft.process(&mut buf);
        for (b, hk) in buf.iter_mut().zip(&hf) {
            *b *= hk;
        }
        ifft.process(&mut buf);
        for (i, b) in buf.iter().enumerate() {
            if let Some(o) = out.get_mut(start + i) {
                *o += b.re / size as f32;
            }
        }
        start = end;
    }
    out.drain(..delay);
    out.truncate(n);
    out
}

fn is_flat(bands: &Bands) -> bool {
    bands.iter().all(|g| g.abs() < 0.01)
}

/// Applies a mid/side curve to a stereo signal.
pub fn apply(left: &[f32], right: &[f32], sample_rate: u32, curve: &Curve) -> (Vec<f32>, Vec<f32>) {
    let mut mid: Vec<f32> = left.iter().zip(right).map(|(l, r)| 0.5 * (l + r)).collect();
    let mut side: Vec<f32> = left.iter().zip(right).map(|(l, r)| 0.5 * (l - r)).collect();
    if !is_flat(&curve.mid) {
        mid = convolve(&mid, &design(&curve.mid, sample_rate));
    }
    if !is_flat(&curve.side) {
        side = convolve(&side, &design(&curve.side, sample_rate));
    }
    let l = mid.iter().zip(&side).map(|(m, s)| m + s).collect();
    let r = mid.iter().zip(&side).map(|(m, s)| m - s).collect();
    (l, r)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::spectrum::balance;
    use crate::test_signals::noise;

    /// Simple one-pole low-pass, to make a "darker" version of a signal.
    fn darker(x: &[f32]) -> Vec<f32> {
        let mut y = 0.0f32;
        x.iter()
            .map(|&v| {
                y += 0.15 * (v - y);
                y
            })
            .collect()
    }

    #[test]
    fn identical_tracks_give_a_flat_curve() {
        let n = noise(48_000 * 4, 0.2, 1);
        let b = balance(&n, &n, 48_000);
        let c = match_curve(&b, &b, 1.0);
        assert!(c.mid.iter().all(|g| g.abs() < 1e-9));
    }

    #[test]
    fn loudness_alone_does_not_change_the_curve() {
        let n = noise(48_000 * 4, 0.2, 1);
        let quiet: Vec<f32> = n.iter().map(|v| v * 0.1).collect();
        let c = match_curve(&balance(&quiet, &quiet, 48_000), &balance(&n, &n, 48_000), 1.0);
        assert!(c.mid.iter().all(|g| g.abs() < 0.01), "{:?}", c.mid);
    }

    #[test]
    fn a_dark_mix_gets_brighter_within_the_caps() {
        let bright = noise(48_000 * 6, 0.2, 2);
        let dark = darker(&noise(48_000 * 6, 0.2, 3));
        let c = match_curve(&balance(&dark, &dark, 48_000), &balance(&bright, &bright, 48_000), 1.0);
        let k8k = BAND_CENTERS.iter().position(|&f| f == 8000.0).unwrap();
        let k250 = BAND_CENTERS.iter().position(|&f| f == 250.0).unwrap();
        assert!(c.mid[k8k] > c.mid[k250] + 3.0, "{:?}", c.mid);
        assert!(c.mid.iter().all(|g| g.abs() <= MAX_DB + 1e-9));
        assert!(c.mid[0] <= 0.0, "no sub-bass boost");
    }

    #[test]
    fn strength_scales_the_curve() {
        let bright = noise(48_000 * 4, 0.2, 2);
        let dark = darker(&noise(48_000 * 4, 0.2, 3));
        let (bm, br) = (balance(&dark, &dark, 48_000), balance(&bright, &bright, 48_000));
        let full = match_curve(&bm, &br, 1.0);
        let half = match_curve(&bm, &br, 0.5);
        let k = 20; // 2 kHz, well inside the caps
        assert!((half.mid[k] - full.mid[k] / 2.0).abs() < 0.2, "{} vs {}", half.mid[k], full.mid[k]);
    }

    #[test]
    fn flat_curve_leaves_audio_untouched() {
        let n = noise(10_000, 0.2, 4);
        let (l, r) = apply(&n, &n, 48_000, &Curve::flat());
        assert!(l.iter().zip(&n).all(|(a, b)| (a - b).abs() < 1e-6));
        assert_eq!(r.len(), n.len());
    }

    #[test]
    fn filter_follows_the_curve_and_keeps_timing() {
        // +6 dB everywhere: output should be the input doubled, same alignment.
        let mut c = Curve::flat();
        c.mid = [6.0206; BANDS];
        let n = noise(48_000, 0.1, 5);
        let (l, _) = apply(&n, &n, 48_000, &c);
        for i in 5_000..40_000 {
            assert!((l[i] - 2.0 * n[i]).abs() < 0.01, "sample {i}: {} vs {}", l[i], 2.0 * n[i]);
        }
    }

    #[test]
    fn eq_moves_the_balance_toward_the_reference() {
        let bright = noise(48_000 * 6, 0.2, 2);
        let dark = darker(&noise(48_000 * 6, 0.2, 3));
        let (bm, br) = (balance(&dark, &dark, 48_000), balance(&bright, &bright, 48_000));
        let curve = match_curve(&bm, &br, 1.0);
        let (l, r) = apply(&dark, &dark, 48_000, &curve);
        let after = balance(&l, &r, 48_000);
        // Compare shape (levelled) between 200 Hz and 8 kHz.
        let shape = |b: &Bands| {
            let m = mean_level(b);
            b.iter().map(move |v| v - m).collect::<Vec<_>>()
        };
        let (s_before, s_after, s_ref) = (shape(&bm.mid), shape(&after.mid), shape(&br.mid));
        let err = |s: &[f64]| (10..=26).map(|k| (s[k] - s_ref[k]).abs()).sum::<f64>();
        assert!(err(&s_after) < err(&s_before) * 0.5, "before {} after {}", err(&s_before), err(&s_after));
    }

    #[test]
    fn scaled_curve_keeps_signs_and_caps() {
        let mut c = Curve::flat();
        c.mid[0] = -2.0;
        c.mid[10] = 5.0;
        c.side[20] = 1.0;
        let s = c.scaled(1.5);
        assert_eq!((s.mid[0], s.mid[10], s.side[20]), (-3.0, MAX_DB, 1.5));
        assert!(c.scaled(0.0).mid.iter().all(|g| *g == 0.0));
    }
}
