//! Second-order Butterworth filters (RBJ cookbook biquads), run over whole
//! signals: a causal high-pass, and a zero-phase low-pass for splitting a
//! signal into bands that add back up exactly.

use std::f64::consts::{FRAC_1_SQRT_2, PI};

/// Biquad coefficients, normalised: `[b0, b1, b2, a1, a2]`.
type Coefs = [f64; 5];

fn coefs(sample_rate: u32, cutoff: f64, high: bool) -> Coefs {
    let w0 = 2.0 * PI * cutoff / sample_rate as f64;
    let (sin, cos) = w0.sin_cos();
    let alpha = sin / (2.0 * FRAC_1_SQRT_2);
    let a0 = 1.0 + alpha;
    let (b0, b1) = if high { ((1.0 + cos) / 2.0, -(1.0 + cos)) } else { ((1.0 - cos) / 2.0, 1.0 - cos) };
    [b0 / a0, b1 / a0, b0 / a0, -2.0 * cos / a0, (1.0 - alpha) / a0]
}

/// Runs a biquad in place. The state is kept in f64; the signal is stored
/// in f32, which is far more precise than any audio needs.
fn run(x: &mut [f32], c: &Coefs) {
    let (mut x1, mut x2, mut y1, mut y2) = (0.0, 0.0, 0.0, 0.0);
    for v in x.iter_mut() {
        let input = *v as f64;
        let y = c[0] * input + c[1] * x1 + c[2] * x2 - c[3] * y1 - c[4] * y2;
        x2 = x1;
        x1 = input;
        y2 = y1;
        y1 = y;
        *v = y as f32;
    }
}

/// Causal high-pass (for detector side-chains, where phase doesn't matter).
pub fn high_pass(x: &[f32], sample_rate: u32, cutoff: f64) -> Vec<f32> {
    let mut y = x.to_vec();
    run(&mut y, &coefs(sample_rate, cutoff, true));
    y
}

/// Zero-phase low-pass: the filter run forwards, then backwards, so it adds
/// no phase shift (−6 dB at `cutoff`, 24 dB per octave beyond). Subtracting
/// the result from the input gives the exactly complementary high band.
/// The ends are padded with a mirrored copy of the signal so the filter
/// starts and stops smoothly.
pub fn zero_phase_lowpass(x: &[f32], sample_rate: u32, cutoff: f64) -> Vec<f32> {
    let n = x.len();
    if n < 2 {
        return x.to_vec();
    }
    let pad = ((6.0 * sample_rate as f64 / cutoff) as usize).min(n - 1);
    let mut ext: Vec<f32> = Vec::with_capacity(n + 2 * pad);
    // The mirror has no level shift, and the corner it makes is
    // high-frequency, which the low-pass ignores.
    ext.extend((1..=pad).rev().map(|i| x[i]));
    ext.extend_from_slice(x);
    ext.extend((1..=pad).map(|i| x[n - 1 - i]));
    let c = coefs(sample_rate, cutoff, false);
    run(&mut ext, &c);
    ext.reverse();
    run(&mut ext, &c);
    ext.reverse();
    ext[pad..pad + n].to_vec()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_signals::sine;

    fn rms(x: &[f32]) -> f64 {
        (x.iter().map(|&v| (v as f64).powi(2)).sum::<f64>() / x.len() as f64).sqrt()
    }

    #[test]
    fn zero_phase_lowpass_passes_lows_and_stops_highs() {
        let sr = 48_000;
        let (low, high) = (sine(50.0, 0.5, sr, 1.0), sine(2000.0, 0.5, sr, 1.0));
        let (yl, yh) = (zero_phase_lowpass(&low, sr, 200.0), zero_phase_lowpass(&high, sr, 200.0));
        // Away from the edges, where the mirrored padding makes a small kink.
        let mid = |x: &[f32]| rms(&x[4800..x.len() - 4800]);
        assert!((mid(&yl) / mid(&low) - 1.0).abs() < 0.02);
        assert!(mid(&yh) / mid(&high) < 0.001, "{}", mid(&yh) / mid(&high));
        // No phase shift: the filtered low tone lines up with the input.
        let err = low[4800..43200].iter().zip(&yl[4800..43200]).map(|(a, b)| (a - b).abs()).fold(0.0, f32::max);
        assert!(err < 0.02, "{err}");
    }

    #[test]
    fn high_pass_stops_lows() {
        let sr = 48_000;
        let y = high_pass(&sine(20.0, 0.5, sr, 2.0), sr, 90.0);
        assert!(rms(&y[sr as usize..]) < 0.5 * std::f64::consts::FRAC_1_SQRT_2 * 0.1);
    }
}
