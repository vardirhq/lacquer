//! Listens to a mix and describes it: how loud and dynamic it is, its tonal
//! tilt, how much deep bass it has, how strong and fast its beat is, and how
//! wide its low end is. Auto mode uses these features to pick a style and
//! settings for the master.

use rustfft::{num_complex::Complex, FftPlanner};

use crate::analysis::{measure, to_db, Measurement};
use crate::compressor::Glue;
use crate::eq::Curve;
use crate::spectrum::{balance, Bands, BAND_CENTERS, BANDS};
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
    let pts: Vec<(f64, f64)> =
        bands.iter().zip(BAND_CENTERS).filter(|(_, f)| (100.0..=10_000.0).contains(f)).map(|(b, f)| (f.log2(), *b)).collect();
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

/// Broad families of music. Lacquer tells these apart from the features
/// above; finer genres (house from techno, say) are beyond simple features.
/// The families differ in the settings that suit them, so a near miss
/// still gives sensible settings.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Style {
    /// Classical, jazz, folk, singer-songwriter: dynamics matter most.
    Acoustic = 0,
    /// The default for everything else.
    Pop = 1,
    /// Rock, punk, metal: dense and bright.
    Rock = 2,
    /// Hip-hop, electronic, reggae: a steady beat over solid bass.
    Beat = 3,
}

impl Style {
    pub fn from_index(i: u8) -> Self {
        match i {
            0 => Style::Acoustic,
            2 => Style::Rock,
            3 => Style::Beat,
            _ => Style::Pop,
        }
    }

    /// Typical tonal tilt of finished masters in this family, in dB per
    /// octave (measured on freely licensed releases). Mixes inside the range
    /// are left alone by the automatic EQ.
    pub fn tilt_range(self) -> (f64, f64) {
        match self {
            Style::Acoustic => (-6.0, -1.5),
            Style::Pop => (-4.0, -0.8),
            Style::Rock => (-2.5, 0.0),
            Style::Beat => (-3.5, -0.5),
        }
    }
}

/// Picks the family a mix most likely belongs to.
pub fn detect(f: &Features) -> Style {
    if f.pulse >= 0.6 || (f.pulse >= 0.45 && f.sub_db > -18.0) {
        Style::Beat
    } else if f.air_db > -21.5 && f.tilt_db_per_octave > -2.0 && f.plr_db < 14.0 {
        Style::Rock
    } else if f.pulse < 0.45 && (f.loudness.loudness_range_lu >= 8.0 || f.plr_db >= 13.5) {
        Style::Acoustic
    } else {
        Style::Pop
    }
}

/// Settings for a mix in a given family.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Plan {
    pub style: Style,
    pub target_lufs: f64,
    pub glue: Glue,
    pub mono_bass_hz: f64,
}

pub fn plan(style: Style, f: &Features) -> Plan {
    let (target_lufs, mono_bass_hz) = match style {
        Style::Acoustic => (-16.0, 80.0),
        Style::Pop => (-14.0, 120.0),
        Style::Rock | Style::Beat => (-11.0, 120.0),
    };
    let glue = match style {
        // Very dynamic acoustic recordings keep their swings.
        Style::Acoustic if f.loudness.loudness_range_lu >= 10.0 => Glue::Off,
        // A loose, very peaky mix needs more holding together.
        Style::Pop | Style::Rock | Style::Beat if f.plr_db > 15.0 => Glue::Firm,
        _ => Glue::Gentle,
    };
    Plan { style, target_lufs, glue, mono_bass_hz }
}

/// Most the automatic EQ moves any band, in dB.
pub const AUTO_TONE_MAX_DB: f64 = 3.0;
/// Share of the distance back into the family's range that the EQ covers.
const AUTO_TONE_AMOUNT: f64 = 0.6;

/// Automatic EQ: if the mix is darker or brighter than masters in its
/// family usually are, tilts it part of the way back, pivoting at 1 kHz.
/// Inside the range it does nothing.
pub fn tone_curve(style: Style, tilt_db_per_octave: f64) -> Curve {
    let (lo, hi) = style.tilt_range();
    let correction = AUTO_TONE_AMOUNT
        * if tilt_db_per_octave < lo {
            lo - tilt_db_per_octave
        } else if tilt_db_per_octave > hi {
            hi - tilt_db_per_octave
        } else {
            0.0
        };
    let mut mid = [0.0; BANDS];
    for (g, f) in mid.iter_mut().zip(BAND_CENTERS) {
        let mut v = (correction * (f / 1000.0).log2()).clamp(-AUTO_TONE_MAX_DB, AUTO_TONE_MAX_DB);
        // Never boost the deep sub or the very top.
        if !(30.0..=16_000.0).contains(&f) {
            v = v.min(0.0);
        }
        *g = v;
    }
    Curve { mid, side: mid }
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

    fn with(pulse: f64, sub: f64, air: f64, tilt: f64, plr: f64, lra: f64) -> Features {
        let loudness = Measurement { integrated_lufs: -14.0, loudness_range_lu: lra, true_peak_dbtp: -14.0 + plr, sample_peak_dbfs: -14.0 + plr };
        Features {
            loudness,
            plr_db: plr,
            tilt_db_per_octave: tilt,
            sub_db: sub,
            low_db: -4.0,
            air_db: air,
            tempo_bpm: 120.0,
            pulse,
            width_db: -12.0,
            bass_width_db: -20.0,
            mid_bands: [0.0; BANDS],
        }
    }

    #[test]
    fn detects_broad_styles() {
        // Steady beat over solid sub bass.
        assert_eq!(detect(&with(0.75, -10.0, -20.0, -2.0, 11.0, 5.0)), Style::Beat);
        // Dense, bright, no steady pulse.
        assert_eq!(detect(&with(0.2, -18.0, -15.0, -1.2, 8.5, 2.0)), Style::Rock);
        // Quiet, wide-ranging, no beat.
        assert_eq!(detect(&with(0.2, -30.0, -30.0, -4.5, 16.0, 12.0)), Style::Acoustic);
        // None of the above.
        assert_eq!(detect(&with(0.3, -25.0, -30.0, -3.5, 12.0, 6.0)), Style::Pop);
    }

    #[test]
    fn plans_suit_the_style() {
        let dynamic = with(0.2, -30.0, -30.0, -4.5, 16.0, 12.0);
        let p = plan(Style::Acoustic, &dynamic);
        assert_eq!((p.target_lufs, p.glue, p.mono_bass_hz), (-16.0, Glue::Off, 80.0));
        let p = plan(Style::Beat, &with(0.75, -10.0, -20.0, -2.0, 11.0, 5.0));
        assert_eq!((p.target_lufs, p.glue, p.mono_bass_hz), (-11.0, Glue::Gentle, 120.0));
        assert_eq!(plan(Style::Pop, &with(0.3, -25.0, -30.0, -3.5, 16.0, 6.0)).glue, Glue::Firm);
    }

    #[test]
    fn auto_tone_only_corrects_outliers() {
        // Inside the range: flat.
        assert!(tone_curve(Style::Pop, -2.0).mid.iter().all(|g| *g == 0.0));
        // A dull rock mix gets brighter: highs up, lows down, pivot at 1 kHz.
        let c = tone_curve(Style::Rock, -4.5);
        let at = |hz: f64| c.mid[BAND_CENTERS.iter().position(|f| *f == hz).unwrap()];
        assert!(at(8000.0) > 2.0 && at(100.0) < -2.0 && at(1000.0) == 0.0, "{:?}", c.mid);
        assert!(c.mid.iter().all(|g| g.abs() <= AUTO_TONE_MAX_DB));
        assert!(at(20.0) <= 0.0 && at(20_000.0) <= 3.0);
        // A harsh mix gets darker.
        let c = tone_curve(Style::Pop, 1.0);
        assert!(c.mid[27] < 0.0 && c.mid[7] > 0.0);
        assert!(c.mid[0] <= 0.0, "no deep-sub boost");
    }

    #[test]
    fn width_is_low_for_mono() {
        let x = noise(44_100 * 5, 0.2, 2);
        let f = features(&x, &x, 44_100).unwrap();
        assert!(f.width_db < -60.0 && f.bass_width_db < -60.0);
    }
}
