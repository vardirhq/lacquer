//! The Analyzer's measurements: what says whether a track is ready to
//! release. Loudness, dynamics and tone come from `features`; this adds how
//! the track survives mono playback, whether it clips, and the genre's
//! ranges from the survey to compare against.

use crate::analysis::{measure, to_db};
use crate::eq::levelled;
use crate::features::{features, Features};
use crate::profile::Style;
use crate::spectrum::{balance, Bands};
use crate::targets::BY_STYLE;

/// A sample this close to full scale counts as at the limit.
const CLIP_LEVEL: f32 = 0.999;
/// This many samples in a row at the limit count as one clipped run: single
/// samples at full scale are common in clean, limited masters.
const CLIP_RUN: usize = 3;
/// Mono loss reported when the mono fold-down is silent (left and right
/// cancel), in dB.
const MONO_LOSS_CAP_DB: f64 = 60.0;

pub struct Inspection {
    pub features: Features,
    /// Side level relative to the mid per 1/3-octave band.
    pub side_bands: Bands,
    /// Sample peak over RMS, both channels, in dB.
    pub crest_db: f64,
    /// How much quieter the mono fold-down (left plus right) is than the
    /// stereo track, in LU. About 0 for a mono-safe mix, 3 for unrelated
    /// channels, and far more when left and right cancel.
    pub mono_loss_db: f64,
    /// Correlation of left and right, from -1 (cancel in mono) to 1 (mono).
    pub correlation: f64,
    /// Runs of `CLIP_RUN` or more samples at full scale.
    pub clipped_runs: usize,
}

pub fn inspect(left: &[f32], right: &[f32], sample_rate: u32) -> Result<Inspection, String> {
    let f = features(left, right, sample_rate)?;
    let mono: Vec<f32> = left.iter().zip(right).map(|(l, r)| 0.5 * (l + r)).collect();
    let folded = measure(&mono, &mono, sample_rate)?.integrated_lufs;
    let mono_loss_db = (f.loudness.integrated_lufs - folded).clamp(0.0, MONO_LOSS_CAP_DB);
    let b = balance(left, right, sample_rate);
    Ok(Inspection {
        side_bands: std::array::from_fn(|i| b.side[i] - b.mid[i]),
        crest_db: crest_db(left, right),
        mono_loss_db: if folded.is_finite() { mono_loss_db } else { MONO_LOSS_CAP_DB },
        correlation: correlation(left, right),
        clipped_runs: clipped_runs(left) + clipped_runs(right),
        features: f,
    })
}

fn crest_db(left: &[f32], right: &[f32]) -> f64 {
    let n = (left.len() + right.len()).max(1) as f64;
    let (peak, sum_sq) =
        left.iter().chain(right).fold((0f64, 0f64), |(p, s), &x| (p.max(x.abs() as f64), s + (x as f64).powi(2)));
    to_db(peak) - to_db((sum_sq / n).sqrt().max(1e-12))
}

fn correlation(left: &[f32], right: &[f32]) -> f64 {
    let (mut lr, mut ll, mut rr) = (0f64, 0f64, 0f64);
    for (l, r) in left.iter().zip(right) {
        let (l, r) = (*l as f64, *r as f64);
        lr += l * r;
        ll += l * l;
        rr += r * r;
    }
    if ll == 0.0 || rr == 0.0 {
        1.0
    } else {
        lr / (ll * rr).sqrt()
    }
}

fn clipped_runs(x: &[f32]) -> usize {
    let (mut runs, mut len) = (0, 0);
    for v in x {
        if v.abs() >= CLIP_LEVEL {
            len += 1;
            if len == CLIP_RUN {
                runs += 1;
            }
        } else {
            len = 0;
        }
    }
    runs
}

/// A genre's tonal balance from the survey, levelled the same way as a mix
/// (see [`levelled`]) so the two can be drawn together.
pub struct GenreTone {
    pub median: Bands,
    pub p25: Bands,
    pub p75: Bands,
}

pub fn genre_tone(style: Style) -> GenreTone {
    let t = BY_STYLE[style as usize];
    let offset = t.median[0] - levelled(&t.median)[0];
    let shift = |b: &Bands| b.map(|v| v - offset);
    GenreTone { median: shift(&t.median), p25: shift(&t.p25), p75: shift(&t.p75) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_signals::{noise, sine};

    #[test]
    fn mono_safety() {
        let sr = 48_000;
        let a = noise(sr * 4, 0.3, 1);
        let m = inspect(&a, &a, sr as u32).unwrap();
        assert!(m.mono_loss_db < 0.1 && (m.correlation - 1.0).abs() < 1e-6);
        // Unrelated channels lose about 3 dB in mono.
        let b = noise(sr * 4, 0.3, 2);
        let m = inspect(&a, &b, sr as u32).unwrap();
        assert!((m.mono_loss_db - 3.0).abs() < 0.3 && m.correlation.abs() < 0.05, "{}", m.mono_loss_db);
        // Opposite polarity cancels.
        let inverted: Vec<f32> = a.iter().map(|v| -v).collect();
        let m = inspect(&a, &inverted, sr as u32).unwrap();
        assert!(m.mono_loss_db >= MONO_LOSS_CAP_DB - 1.0 && m.correlation < -0.99);
    }

    #[test]
    fn counts_clipped_runs_not_single_peaks() {
        let mut x = sine(100.0, 0.5, 48_000, 2.0);
        x[1000] = 1.0;
        x[5000..5010].fill(1.0);
        x[9000..9003].fill(-1.0);
        assert_eq!(clipped_runs(&x), 2);
        let m = inspect(&x, &x, 48_000).unwrap();
        assert_eq!(m.clipped_runs, 4);
        assert!((m.crest_db - (to_db(1.0) - to_db(0.5 / 2f64.sqrt()))).abs() < 0.5, "{}", m.crest_db);
    }

    #[test]
    fn genre_tone_is_levelled_like_a_mix() {
        for style in [Style::Acoustic, Style::Pop, Style::Rock, Style::Beat] {
            let g = genre_tone(style);
            let again = levelled(&g.median);
            assert!(g.median.iter().zip(again).all(|(a, b)| (a - b).abs() < 1e-9));
            assert!(g.p25.iter().zip(g.p75).all(|(lo, hi)| lo <= &hi));
        }
    }
}
