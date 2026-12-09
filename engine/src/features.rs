//! Listens to a mix and describes it: how loud and dynamic it is, its tonal
//! tilt, how much deep bass and air it has, how strong and fast its beat
//! is, and how wide it is. `profile` turns these into a style and settings.

use rustfft::{num_complex::Complex, FftPlanner};

use crate::analysis::{measure, to_db, Measurement};
use crate::spectrum::{balance, Bands, BAND_CENTERS};
use crate::stereo::bass_width_db;

#[derive(Debug, Clone, Copy)]
pub struct Features {
    pub loudness: Measurement,
    /// Peak-to-loudness ratio: true peak minus integrated loudness, in dB.
    /// High for dynamic, uncompressed mixes; low for dense, loud ones.
    pub plr_db: f64,
    /// Slope of the mid signal's 1/3-octave levels from 100 Hz to 10 kHz, in
    /// dB per octave. More negative is darker.
    pub tilt_db_per_octave: f64,
    /// Energy below 60 Hz relative to the whole mid signal, in dB.
    pub sub_db: f64,
    /// Energy from 60 to 250 Hz relative to the whole mid signal, in dB.
    pub low_db: f64,
    /// Energy above 8 kHz relative to the whole mid signal, in dB.
    pub air_db: f64,
    /// Most likely tempo, 60–180 BPM.
    pub tempo_bpm: f64,
    /// How regular the beat is, 0 (no steady pulse) to 1 (metronomic).
    pub pulse: f64,
    /// Side level relative to mid over the whole spectrum, in dB.
    pub width_db: f64,
    /// Side level relative to mid below 120 Hz, in dB.
    pub bass_width_db: f64,
    /// The mid signal's 1/3-octave levels, for the automatic EQ.
    pub mid_bands: Bands,
}

/// Total power of the bands whose centres lie in `lo..hi`, relative to all
/// bands, in dB.
fn share_db(bands: &Bands, lo: f64, hi: f64) -> f64 {
    let p = |b: &f64| 10f64.powf(b / 10.0);
    let total: f64 = bands.iter().map(p).sum();
    let part: f64 = bands.iter().zip(BAND_CENTERS).filter(|(_, f)| *f >= lo && *f < hi).map(|(b, _)| p(b)).sum();
    to_db((part / total.max(1e-30)).sqrt())
}

/// Least-squares slope of band level against log2(frequency), 100 Hz–10 kHz.
pub fn tilt(bands: &Bands) -> f64 {
    let pts: Vec<(f64, f64)> = bands
        .iter()
        .zip(BAND_CENTERS)
        .filter(|(_, f)| (100.0..=10_000.0).contains(f))
        .map(|(b, f)| (f.log2(), *b))
        .collect();
    let n = pts.len() as f64;
    let (mx, my) = (pts.iter().map(|p| p.0).sum::<f64>() / n, pts.iter().map(|p| p.1).sum::<f64>() / n);
    let cov: f64 = pts.iter().map(|(x, y)| (x - mx) * (y - my)).sum();
    let var: f64 = pts.iter().map(|(x, _)| (x - mx).powi(2)).sum();
    cov / var
}

const FRAME: usize = 1024;
const HOP: usize = 512;

/// Onset strength per hop: positive spectral flux on a log-magnitude
/// spectrum, so a kick, a snare and a strum all register.
fn onset_envelope(mono: &[f32]) -> Vec<f64> {
    if mono.len() < FRAME {
        return Vec::new();
    }
    let fft = FftPlanner::<f32>::new().plan_fft_forward(FRAME);
    let window: Vec<f32> =
        (0..FRAME).map(|i| 0.5 - 0.5 * (2.0 * std::f32::consts::PI * i as f32 / FRAME as f32).cos()).collect();
    let bins = FRAME / 2;
    let mut prev = vec![0f32; bins];
    let mut buf = vec![Complex::new(0f32, 0.0); FRAME];
    let mut env = Vec::with_capacity(mono.len() / HOP);
    let mut start = 0;
    while start + FRAME <= mono.len() {
        for (i, b) in buf.iter_mut().enumerate() {
            *b = Complex::new(mono[start + i] * window[i], 0.0);
        }
        fft.process(&mut buf);
        let mut flux = 0f64;
        for k in 1..bins {
            let m = (1.0 + 1000.0 * buf[k].norm()).ln();
            flux += (m - prev[k]).max(0.0) as f64;
            prev[k] = m;
        }
        env.push(flux);
        start += HOP;
    }
    env
}

/// Tempo and pulse strength from the onset envelope's autocorrelation. A
/// gentle preference for tempos near 120 BPM breaks ties between a tempo and
/// its half or double.
fn tempo(env: &[f64], sample_rate: u32) -> (f64, f64) {
    let fps = sample_rate as f64 / HOP as f64;
    if env.len() < (fps * 6.0) as usize {
        return (120.0, 0.0);
    }
    // Remove the slowly moving average so only the rhythm remains.
    let w = (fps * 0.5) as usize;
    let mut prefix = vec![0.0; env.len() + 1];
    for (i, v) in env.iter().enumerate() {
        prefix[i + 1] = prefix[i] + v;
    }
    let x: Vec<f64> = (0..env.len())
        .map(|i| {
            let (a, b) = (i.saturating_sub(w), (i + w + 1).min(env.len()));
            (env[i] - (prefix[b] - prefix[a]) / (b - a) as f64).max(0.0)
        })
        .collect();
    let ac = |lag: usize| -> f64 { x.iter().zip(&x[lag..]).map(|(a, b)| a * b).sum::<f64>() / (x.len() - lag) as f64 };
    let zero = ac(0);
    if zero <= 0.0 {
        return (120.0, 0.0);
    }
    let (min_lag, max_lag) = ((fps * 60.0 / 180.0).floor() as usize, (fps * 60.0 / 60.0).ceil() as usize);
    let mut best = (0.0, 120.0, 0.0);
    for lag in min_lag..=max_lag {
        let r = ac(lag) / zero;
        let bpm = 60.0 * fps / lag as f64;
        let prior = (-0.5 * ((bpm / 120.0).log2() / 0.9).powi(2)).exp();
        if r * prior > best.0 {
            best = (r * prior, bpm, r);
        }
    }
    (best.1, best.2.clamp(0.0, 1.0))
}

pub fn features(left: &[f32], right: &[f32], sample_rate: u32) -> Result<Features, String> {
    let loudness = measure(left, right, sample_rate)?;
    let bal = balance(left, right, sample_rate);
    let mono: Vec<f32> = left.iter().zip(right).map(|(l, r)| 0.5 * (l + r)).collect();
    let (tempo_bpm, pulse) = tempo(&onset_envelope(&mono), sample_rate);
    let power = |b: &Bands| b.iter().map(|v| 10f64.powf(v / 10.0)).sum::<f64>();
    Ok(Features {
        loudness,
        plr_db: loudness.true_peak_dbtp - loudness.integrated_lufs,
        tilt_db_per_octave: tilt(&bal.mid),
        sub_db: share_db(&bal.mid, 0.0, 60.0),
        low_db: share_db(&bal.mid, 60.0, 250.0),
        air_db: share_db(&bal.mid, 8_000.0, 1e9),
        tempo_bpm,
        pulse,
        width_db: to_db((power(&bal.side) / power(&bal.mid).max(1e-30)).sqrt()),
        bass_width_db: bass_width_db(left, right, sample_rate, 120.0),
        mid_bands: bal.mid,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_signals::{noise, sine};

    /// Clicks every `period` seconds, plus a little noise.
    fn clicks(sr: u32, seconds: f32, period: f32) -> Vec<f32> {
        let mut x = noise((sr as f32 * seconds) as usize, 0.01, 3);
        let step = (sr as f32 * period) as usize;
        for start in (0..x.len()).step_by(step) {
            for i in 0..200.min(x.len() - start) {
                x[start + i] += 0.8 * (-(i as f32) / 40.0).exp() * if i % 2 == 0 { 1.0 } else { -1.0 };
            }
        }
        x
    }

    #[test]
    fn finds_the_tempo_of_a_steady_beat() {
        let x = clicks(44_100, 20.0, 0.5); // 120 BPM
        let f = features(&x, &x, 44_100).unwrap();
        assert!((f.tempo_bpm - 120.0).abs() < 3.0, "tempo {}", f.tempo_bpm);
        assert!(f.pulse > 0.5, "pulse {}", f.pulse);

        let x = clicks(44_100, 20.0, 60.0 / 140.0);
        let f = features(&x, &x, 44_100).unwrap();
        assert!((f.tempo_bpm - 140.0).abs() < 4.0, "tempo {}", f.tempo_bpm);
    }

    #[test]
    fn steady_noise_has_no_pulse() {
        let x = noise(44_100 * 20, 0.2, 5);
        let f = features(&x, &x, 44_100).unwrap();
        assert!(f.pulse < 0.2, "pulse {}", f.pulse);
    }

    #[test]
    fn tilt_and_sub_follow_the_spectrum() {
        // White noise rises 3 dB per octave in 1/3-octave bands.
        let x = noise(44_100 * 10, 0.2, 7);
        let f = features(&x, &x, 44_100).unwrap();
        assert!((f.tilt_db_per_octave - 3.0).abs() < 0.5, "tilt {}", f.tilt_db_per_octave);
        assert!(f.sub_db < -20.0, "sub {}", f.sub_db);

        // A loud 40 Hz sine dominates.
        let sub = sine(40.0, 0.5, 44_100, 10.0);
        let mix: Vec<f32> = sub.iter().zip(&x).map(|(a, b)| a + 0.05 * b).collect();
        let f = features(&mix, &mix, 44_100).unwrap();
        assert!(f.sub_db > -1.0, "sub {}", f.sub_db);
    }

    #[test]
    fn width_is_low_for_mono() {
        let x = noise(44_100 * 5, 0.2, 2);
        let f = features(&x, &x, 44_100).unwrap();
        assert!(f.width_db < -60.0 && f.bass_width_db < -60.0);
    }
}
