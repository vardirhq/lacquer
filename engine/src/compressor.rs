//! Glue compression: a gentle, stereo-linked bus compressor that evens out
//! the louder passages of a mix so it holds together.
//!
//! The design follows the classic feed-forward compressor in the log domain
//! (Giannoulis, Massberg and Reiss, "Digital Dynamic Range Compressor
//! Design", JAES 2012): a soft-knee gain computer and a smooth, decoupled
//! peak detector for the attack and release.
//!
//! Two choices make it suit mastering:
//! - The detector listens through a high-pass filter, so deep bass (a kick,
//!   a sub line) doesn't make the whole mix pump.
//! - The threshold is set from the track's own levels: a point a few dB
//!   below its louder passages. So the same setting works for quiet and loud
//!   mixes, and quiet passages pass through untouched.

use crate::analysis::to_db;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Glue {
    Off,
    Gentle,
    Firm,
}

impl Glue {
    pub fn from_index(i: u8) -> Self {
        match i {
            0 => Glue::Off,
            2 => Glue::Firm,
            _ => Glue::Gentle,
        }
    }
}

#[derive(Debug, Clone, Copy)]
struct Params {
    ratio: f64,
    /// Threshold, in dB below the level of the track's louder passages.
    below_loud_db: f64,
    knee_db: f64,
    attack_ms: f64,
    release_ms: f64,
}

fn params(g: Glue) -> Option<Params> {
    match g {
        Glue::Off => None,
        Glue::Gentle => {
            Some(Params { ratio: 2.0, below_loud_db: 2.0, knee_db: 6.0, attack_ms: 30.0, release_ms: 300.0 })
        }
        Glue::Firm => Some(Params { ratio: 3.0, below_loud_db: 4.0, knee_db: 6.0, attack_ms: 20.0, release_ms: 200.0 }),
    }
}

/// Where the "louder passages" start: this percentile of window peaks.
const LOUD_PERCENTILE: f64 = 0.9;
const WINDOW_MS: f64 = 50.0;
/// Windows quieter than this are ignored when setting the threshold.
const SILENCE_DB: f64 = -60.0;
const SIDECHAIN_HPF_HZ: f64 = 90.0;

/// What the compressor did, in dB of gain reduction.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct GlueReport {
    /// Average over the audible parts of the track.
    pub average_db: f64,
    pub max_db: f64,
}

/// Second-order Butterworth high-pass, run forward over a whole signal.
fn high_pass(x: &[f32], sample_rate: u32, cutoff: f64) -> Vec<f32> {
    let w0 = 2.0 * std::f64::consts::PI * cutoff / sample_rate as f64;
    let (sin, cos) = w0.sin_cos();
    let alpha = sin / (2.0 * std::f64::consts::FRAC_1_SQRT_2);
    let a0 = 1.0 + alpha;
    let b0 = (1.0 + cos) / 2.0 / a0;
    let b1 = -(1.0 + cos) / a0;
    let b2 = b0;
    let a1 = -2.0 * cos / a0;
    let a2 = (1.0 - alpha) / a0;
    let (mut x1, mut x2, mut y1, mut y2) = (0.0, 0.0, 0.0, 0.0);
    x.iter()
        .map(|&v| {
            let v = v as f64;
            let y = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
            x2 = x1;
            x1 = v;
            y2 = y1;
            y1 = y;
            y as f32
        })
        .collect()
}

/// Soft-knee static curve: how many dB to reduce a level of `x` dB.
fn reduction_db(x: f64, threshold: f64, ratio: f64, knee: f64) -> f64 {
    let over = x - threshold;
    if 2.0 * over < -knee {
        0.0
    } else if 2.0 * over > knee {
        over - over / ratio
    } else {
        let t = over + knee / 2.0;
        (1.0 - 1.0 / ratio) * t * t / (2.0 * knee)
    }
}

/// Compresses in place. Returns what it did.
pub fn compress(left: &mut [f32], right: &mut [f32], sample_rate: u32, glue: Glue) -> GlueReport {
    let Some(p) = params(glue) else { return GlueReport::default() };
    let n = left.len().min(right.len());
    if n == 0 {
        return GlueReport::default();
    }
    let hl = high_pass(&left[..n], sample_rate, SIDECHAIN_HPF_HZ);
    let hr = high_pass(&right[..n], sample_rate, SIDECHAIN_HPF_HZ);
    let detect: Vec<f32> = hl.iter().zip(&hr).map(|(a, b)| a.abs().max(b.abs())).collect();

    // Threshold from the peaks of short windows.
    let win = ((WINDOW_MS / 1000.0 * sample_rate as f64) as usize).max(1);
    let window_peaks: Vec<f64> =
        detect.chunks(win).map(|c| to_db(c.iter().fold(0.0f32, |m, &v| m.max(v)) as f64)).collect();
    let mut audible: Vec<f64> = window_peaks.iter().copied().filter(|&d| d > SILENCE_DB).collect();
    if audible.is_empty() {
        return GlueReport::default();
    }
    audible.sort_by(f64::total_cmp);
    let loud = audible[((audible.len() - 1) as f64 * LOUD_PERCENTILE).round() as usize];
    let threshold = loud - p.below_loud_db;

    // Gain computer and smooth decoupled peak detector, in dB.
    let coef = |ms: f64| (-1.0 / (ms / 1000.0 * sample_rate as f64)).exp();
    let (a_att, a_rel) = (coef(p.attack_ms), coef(p.release_ms));
    let (mut held, mut smooth) = (0.0f64, 0.0f64);
    let (mut sum, mut counted, mut max) = (0.0f64, 0usize, 0.0f64);
    for i in 0..n {
        let level = to_db(detect[i].max(1e-9) as f64);
        let want = reduction_db(level, threshold, p.ratio, p.knee_db);
        held = want.max(a_rel * held + (1.0 - a_rel) * want);
        smooth = a_att * smooth + (1.0 - a_att) * held;
        let g = 10f64.powf(-smooth / 20.0) as f32;
        left[i] *= g;
        right[i] *= g;
        max = max.max(smooth);
        if window_peaks[i / win] > SILENCE_DB {
            sum += smooth;
            counted += 1;
        }
    }
    GlueReport { average_db: if counted > 0 { sum / counted as f64 } else { 0.0 }, max_db: max }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_signals::sine;

    /// `loud_db` louder sections alternating with quiet ones, 1 s each.
    fn dynamic(freq: f32, quiet: f32, loud: f32, sections: usize) -> Vec<f32> {
        (0..sections).flat_map(|k| sine(freq, if k % 2 == 0 { quiet } else { loud }, 48_000, 1.0)).collect()
    }

    fn rms_db(x: &[f32]) -> f64 {
        to_db((x.iter().map(|v| (v * v) as f64).sum::<f64>() / x.len() as f64).sqrt())
    }

    #[test]
    fn off_leaves_audio_untouched() {
        let x = dynamic(1000.0, 0.05, 0.5, 4);
        let (mut l, mut r) = (x.clone(), x.clone());
        let rep = compress(&mut l, &mut r, 48_000, Glue::Off);
        assert_eq!(l, x);
        assert_eq!(rep, GlueReport::default());
    }

    #[test]
    fn evens_out_loud_and_quiet_passages() {
        let x = dynamic(1000.0, 0.05, 0.5, 6); // 20 dB apart
        let (mut l, mut r) = (x.clone(), x.clone());
        let rep = compress(&mut l, &mut r, 48_000, Glue::Gentle);
        // Measure a loud section once settled, and a quiet one near its end,
        // after the 300 ms release has let go.
        let quiet = 2 * 48_000 + 41_000..2 * 48_000 + 47_000;
        let loud = 3 * 48_000 + 24_000..3 * 48_000 + 40_000;
        let before = rms_db(&x[loud.clone()]) - rms_db(&x[quiet.clone()]);
        let after = rms_db(&l[loud]) - rms_db(&l[quiet.clone()]);
        assert!(before - after > 0.7, "difference {before:.2} -> {after:.2}");
        // Quiet passages pass through.
        let quiet_change = rms_db(&l[quiet.clone()]) - rms_db(&x[quiet]);
        assert!(quiet_change.abs() < 0.1, "quiet changed by {quiet_change:.3} dB");
        assert!(rep.max_db > 0.7 && rep.max_db < 4.0, "{rep:?}");
    }

    #[test]
    fn firm_compresses_more_than_gentle() {
        let x = dynamic(1000.0, 0.05, 0.5, 6);
        let (mut l1, mut r1) = (x.clone(), x.clone());
        let (mut l2, mut r2) = (x.clone(), x.clone());
        let gentle = compress(&mut l1, &mut r1, 48_000, Glue::Gentle);
        let firm = compress(&mut l2, &mut r2, 48_000, Glue::Firm);
        assert!(firm.max_db > gentle.max_db + 1.0, "{gentle:?} {firm:?}");
        assert!(firm.average_db > gentle.average_db);
    }

    #[test]
    fn attack_is_gradual() {
        // Quiet, then a sudden jump: the first few ms of the loud part keep
        // most of their level, before the compressor catches up.
        let x = dynamic(1000.0, 0.05, 0.5, 4);
        let (mut l, mut r) = (x.clone(), x.clone());
        compress(&mut l, &mut r, 48_000, Glue::Gentle);
        let start = 48_000; // first loud section
        let early = rms_db(&l[start..start + 96]) - rms_db(&x[start..start + 96]);
        let settled = rms_db(&l[start + 30_000..start + 40_000]) - rms_db(&x[start + 30_000..start + 40_000]);
        assert!(early > settled * 0.4, "early {early:.2} dB vs settled {settled:.2} dB");
    }

    #[test]
    fn deep_bass_triggers_less_compression() {
        // Same loud/quiet pattern; one with a 40 Hz loud section, one with
        // 1 kHz. A shared quiet reference keeps the thresholds equal.
        let make = |f: f32| -> Vec<f32> {
            let mut v = sine(1000.0, 0.5, 48_000, 1.0);
            v.extend(sine(1000.0, 0.05, 48_000, 3.0));
            v.extend(sine(f, 0.5, 48_000, 1.0));
            v
        };
        let gr = |f: f32| {
            let x = make(f);
            let (mut l, mut r) = (x.clone(), x.clone());
            compress(&mut l, &mut r, 48_000, Glue::Gentle);
            let tail = 4 * 48_000 + 30_000..4 * 48_000 + 40_000;
            rms_db(&x[tail.clone()]) - rms_db(&l[tail])
        };
        assert!(gr(40.0) < gr(1000.0) - 0.5, "40 Hz {:.2} dB, 1 kHz {:.2} dB", gr(40.0), gr(1000.0));
    }

    #[test]
    fn silence_is_untouched() {
        let mut l = vec![0.0f32; 48_000];
        let mut r = l.clone();
        assert_eq!(compress(&mut l, &mut r, 48_000, Glue::Firm), GlueReport::default());
    }
}
