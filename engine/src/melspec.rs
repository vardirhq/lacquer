//! The log-mel spectrogram YAMNet listens to: 16 kHz mono, 25 ms frames every
//! 10 ms, 64 mel bands from 125 Hz to 7.5 kHz, as in YAMNet's `features.py`.

use std::sync::Arc;

use rustfft::num_complex::Complex;
use rustfft::{Fft, FftPlanner};

/// Rate the classifier expects, in Hz.
pub const SAMPLE_RATE: u32 = 16_000;
/// Frame length (25 ms) and hop (10 ms), in samples.
const WINDOW: usize = 400;
const HOP: usize = 160;
/// FFT length: the frame, zero-padded to a power of two.
const FFT: usize = 512;
const BINS: usize = FFT / 2 + 1;
pub const MEL_BANDS: usize = 64;
const MEL_MIN_HZ: f64 = 125.0;
const MEL_MAX_HZ: f64 = 7500.0;
/// Added before the logarithm, so silence stays finite.
const LOG_OFFSET: f32 = 0.001;
/// Frames in one patch (0.96 s), the unit the network classifies.
pub const PATCH_FRAMES: usize = 96;
/// Samples needed for one patch.
pub const PATCH_SAMPLES: usize = (PATCH_FRAMES - 1) * HOP + WINDOW;

/// One mel band's triangle: the first FFT bin it covers and its weights.
struct Band {
    first: usize,
    weights: Vec<f32>,
}

pub struct MelSpec {
    fft: Arc<dyn Fft<f32>>,
    window: Vec<f32>,
    bands: Vec<Band>,
}

impl Default for MelSpec {
    fn default() -> Self {
        Self::new()
    }
}

impl MelSpec {
    pub fn new() -> Self {
        // Periodic Hann window, as tf.signal.stft uses.
        let window = (0..WINDOW)
            .map(|i| (0.5 - 0.5 * (2.0 * std::f64::consts::PI * i as f64 / WINDOW as f64).cos()) as f32)
            .collect();
        Self { fft: FftPlanner::new().plan_fft_forward(FFT), window, bands: mel_bands() }
    }

    /// Log-mel patch for [`PATCH_SAMPLES`] samples at 16 kHz: frames × bands, row by row.
    pub fn patch(&self, samples: &[f32]) -> Vec<f32> {
        assert!(samples.len() >= PATCH_SAMPLES, "a patch needs {PATCH_SAMPLES} samples");
        let mut out = Vec::with_capacity(PATCH_FRAMES * MEL_BANDS);
        let mut buf = vec![Complex::new(0.0f32, 0.0); FFT];
        let mut magnitude = [0.0f32; BINS];
        for frame in 0..PATCH_FRAMES {
            let start = frame * HOP;
            for (i, b) in buf.iter_mut().enumerate() {
                let v = if i < WINDOW { samples[start + i] * self.window[i] } else { 0.0 };
                *b = Complex::new(v, 0.0);
            }
            self.fft.process(&mut buf);
            for (m, b) in magnitude.iter_mut().zip(&buf) {
                *m = b.norm();
            }
            for band in &self.bands {
                let bins = &magnitude[band.first..band.first + band.weights.len()];
                let energy: f32 = bins.iter().zip(&band.weights).map(|(m, w)| m * w).sum();
                out.push((energy + LOG_OFFSET).ln());
            }
        }
        out
    }
}

/// HTK mel scale.
fn mel(hz: f64) -> f64 {
    1127.0 * (1.0 + hz / 700.0).ln()
}

/// Triangles evenly spaced in mel, weighting the linear FFT bins (the DC
/// bin is left out), as `tf.signal.linear_to_mel_weight_matrix` builds them.
fn mel_bands() -> Vec<Band> {
    let nyquist = SAMPLE_RATE as f64 / 2.0;
    let bin_mel: Vec<f64> = (0..BINS).map(|i| mel(nyquist * i as f64 / (BINS - 1) as f64)).collect();
    let (lo, hi) = (mel(MEL_MIN_HZ), mel(MEL_MAX_HZ));
    let edge = |i: usize| lo + (hi - lo) * i as f64 / (MEL_BANDS + 1) as f64;
    (0..MEL_BANDS)
        .map(|b| {
            let (left, centre, right) = (edge(b), edge(b + 1), edge(b + 2));
            let weight = |m: f64| ((m - left) / (centre - left)).min((right - m) / (right - centre)).max(0.0);
            let covered: Vec<usize> = (1..BINS).filter(|&i| weight(bin_mel[i]) > 0.0).collect();
            let first = covered[0];
            let last = covered[covered.len() - 1];
            Band { first, weights: (first..=last).map(|i| weight(bin_mel[i]) as f32).collect() }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_signals::sine;

    /// Mel band whose centre is nearest `hz`.
    fn band_of(hz: f64) -> usize {
        let (lo, hi) = (mel(MEL_MIN_HZ), mel(MEL_MAX_HZ));
        (((mel(hz) - lo) / (hi - lo) * (MEL_BANDS + 1) as f64).round() as usize).saturating_sub(1)
    }

    #[test]
    fn a_tone_lights_up_its_own_band() {
        let x = sine(1000.0, 0.5, SAMPLE_RATE, 1.0);
        let p = MelSpec::new().patch(&x);
        let frame = &p[50 * MEL_BANDS..51 * MEL_BANDS];
        let loudest = (0..MEL_BANDS).max_by(|a, b| frame[*a].total_cmp(&frame[*b])).unwrap();
        assert!(loudest.abs_diff(band_of(1000.0)) <= 1, "band {loudest}, expected {}", band_of(1000.0));
    }

    #[test]
    fn silence_is_the_log_offset() {
        let p = MelSpec::new().patch(&vec![0.0; PATCH_SAMPLES]);
        assert_eq!(p.len(), PATCH_FRAMES * MEL_BANDS);
        assert!(p.iter().all(|v| (v - LOG_OFFSET.ln()).abs() < 1e-6));
    }

    #[test]
    fn matches_the_reference_implementation() {
        // A 440 Hz tone at 0.5: frame 10, bands 0, 10, 20 and 40 from the NumPy
        // port of YAMNet's features.py, which matched TensorFlow.
        let x = sine(440.0, 0.5, SAMPLE_RATE, 1.0);
        let p = MelSpec::new().patch(&x);
        let expected = [(0, REF_440[0]), (10, REF_440[1]), (20, REF_440[2]), (40, REF_440[3])];
        for (band, want) in expected {
            let got = p[10 * MEL_BANDS + band];
            assert!((got - want).abs() < 0.01, "band {band}: {got} vs {want}");
        }
    }

    const REF_440: [f32; 4] = [-4.208, 1.7906, -5.1314, -6.4591];
}
