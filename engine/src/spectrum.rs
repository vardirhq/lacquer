//! Long-term tonal balance: the average spectrum of a whole track, smoothed
//! into 1/3-octave bands.

use rustfft::{num_complex::Complex, FftPlanner};

/// Centre frequencies of the 31 ISO 1/3-octave bands, 20 Hz – 20 kHz.
pub const BAND_CENTERS: [f64; 31] = [
    20.0, 25.0, 31.5, 40.0, 50.0, 63.0, 80.0, 100.0, 125.0, 160.0, 200.0, 250.0, 315.0, 400.0, 500.0,
    630.0, 800.0, 1000.0, 1250.0, 1600.0, 2000.0, 2500.0, 3150.0, 4000.0, 5000.0, 6300.0, 8000.0,
    10000.0, 12500.0, 16000.0, 20000.0,
];
pub const BANDS: usize = BAND_CENTERS.len();

const FFT_SIZE: usize = 8192;
const HOP: usize = FFT_SIZE / 2;
/// Floor for band power, so silence gives a finite (very low) level.
const POWER_FLOOR: f64 = 1e-14;

/// Level of each 1/3-octave band in dB (relative; only differences matter).
pub type Bands = [f64; BANDS];

/// Average power spectrum of `x`, one value per FFT bin (0 ..= FFT_SIZE/2).
fn average_power(x: &[f32]) -> Vec<f64> {
    let bins = FFT_SIZE / 2 + 1;
    let mut acc = vec![0.0f64; bins];
    if x.is_empty() {
        return acc;
    }
    let fft = FftPlanner::<f32>::new().plan_fft_forward(FFT_SIZE);
    let window: Vec<f32> = (0..FFT_SIZE)
        .map(|i| 0.5 - 0.5 * (2.0 * std::f32::consts::PI * i as f32 / FFT_SIZE as f32).cos())
        .collect();
    let mut buf = vec![Complex::new(0.0f32, 0.0); FFT_SIZE];
    let mut frames = 0usize;
    let mut start = 0usize;
    loop {
        for (i, b) in buf.iter_mut().enumerate() {
            let v = x.get(start + i).copied().unwrap_or(0.0);
            *b = Complex::new(v * window[i], 0.0);
        }
        fft.process(&mut buf);
        for (k, a) in acc.iter_mut().enumerate() {
            *a += buf[k].norm_sqr() as f64;
        }
        frames += 1;
        start += HOP;
        if start + FFT_SIZE / 2 >= x.len() {
            break;
        }
    }
    for a in acc.iter_mut() {
        *a /= frames as f64;
    }
    acc
}

/// Smooths a power spectrum into 1/3-octave band levels in dB.
fn to_bands(power: &[f64], sample_rate: u32) -> Bands {
    let bin_hz = sample_rate as f64 / FFT_SIZE as f64;
    let nyquist = sample_rate as f64 / 2.0;
    let edge = 2f64.powf(1.0 / 6.0);
    let mut out = [0.0; BANDS];
    let mut last = POWER_FLOOR;
    for (b, &fc) in BAND_CENTERS.iter().enumerate() {
        let (lo, hi) = (fc / edge, (fc * edge).min(nyquist));
        let p = if lo >= nyquist {
            last // band above Nyquist: carry the last real band
        } else {
            let k0 = (lo / bin_hz).ceil().max(1.0) as usize;
            let k1 = ((hi / bin_hz).floor() as usize).min(power.len() - 1);
            if k1 >= k0 {
                // Total energy in the band.
                power[k0..=k1].iter().sum::<f64>()
            } else {
                // Band narrower than one bin (lowest bands): the nearest bin,
                // scaled to the band's width.
                power[((fc / bin_hz).round() as usize).clamp(1, power.len() - 1)] * (hi - lo) / bin_hz
            }
        };
        last = p.max(POWER_FLOOR);
        out[b] = 10.0 * last.log10();
    }
    out
}

/// Tonal balance of the mid (L+R) and side (L−R) signals.
#[derive(Debug, Clone, Copy)]
pub struct Balance {
    pub mid: Bands,
    pub side: Bands,
}

pub fn balance(left: &[f32], right: &[f32], sample_rate: u32) -> Balance {
    let mid: Vec<f32> = left.iter().zip(right).map(|(l, r)| 0.5 * (l + r)).collect();
    let side: Vec<f32> = left.iter().zip(right).map(|(l, r)| 0.5 * (l - r)).collect();
    Balance {
        mid: to_bands(&average_power(&mid), sample_rate),
        side: to_bands(&average_power(&side), sample_rate),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_signals::{noise, sine};

    #[test]
    fn a_sine_shows_up_in_its_band() {
        let s = sine(1000.0, 0.5, 48_000, 3.0);
        let b = balance(&s, &s, 48_000);
        let k1000 = BAND_CENTERS.iter().position(|&f| f == 1000.0).unwrap();
        let loudest = (0..BANDS).max_by(|&a, &b2| b.mid[a].total_cmp(&b.mid[b2])).unwrap();
        assert_eq!(loudest, k1000);
        assert!(b.mid[k1000] - b.mid[k1000 - 3] > 40.0);
    }

    #[test]
    fn white_noise_rises_3db_per_band_step_of_an_octave() {
        // White noise has equal power per Hz, so each 1/3-octave band holds
        // about 1 dB more than the one below (3 dB per octave).
        let n = noise(48_000 * 10, 0.3, 9);
        let b = balance(&n, &n, 48_000);
        let k1000 = 17;
        let k2000 = 20;
        let rise = b.mid[k2000] - b.mid[k1000];
        assert!((rise - 3.0).abs() < 1.0, "rise {rise}");
    }

    #[test]
    fn mono_signal_has_silent_side() {
        let n = noise(48_000 * 2, 0.3, 4);
        let b = balance(&n, &n, 48_000);
        assert!(b.side.iter().all(|&v| v < -100.0));
    }
}
