//! Glue compression: a gentle, stereo-linked bus compressor that evens out
//! the louder passages of a mix so it holds together.
//!
//! The detector and gain curve come from `dynamics`.
//!
//! Two choices make it suit mastering:
//! - The detector listens through a high-pass filter, so deep bass (a kick,
//!   a sub line) doesn't make the whole mix pump.
//! - The threshold is set from the track's own levels: a point a few dB
//!   below its louder passages. So the same setting works for quiet and loud
//!   mixes, and quiet passages pass through untouched.

use crate::dynamics::{gain, scaled_ratio, Curve, Detector, Reduction, Timing, Windows};
use crate::filters::high_pass;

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

/// Ratio, threshold in dB below the louder passages, and timing.
fn params(g: Glue) -> Option<(f64, f64, Timing)> {
    match g {
        Glue::Off => None,
        Glue::Gentle => Some((2.0, 2.0, Timing { attack_ms: 30.0, release_ms: 300.0 })),
        Glue::Firm => Some((3.0, 4.0, Timing { attack_ms: 20.0, release_ms: 200.0 })),
    }
}

/// The ratio a setting compresses at, `depth` times as hard as designed.
/// `None` when glue is off.
pub fn ratio(glue: Glue, depth: f64) -> Option<f64> {
    params(glue).map(|(r, _, _)| scaled_ratio(r, depth))
}

/// Where the "louder passages" start: this percentile of window peaks.
const LOUD_PERCENTILE: f64 = 0.9;
const KNEE_DB: f64 = 6.0;
const SIDECHAIN_HPF_HZ: f64 = 90.0;

/// What glue compression did.
pub type GlueReport = Reduction;

/// Higher crest factors call for more time for the initial attack to pass
/// through, then faster recovery. Keep the detector state across sections.
fn section_timing(section: &[f32], base: Timing, scale: f64) -> Timing {
    let peak = section.iter().copied().fold(0.0, f32::max) as f64;
    let rms = (section.iter().map(|&v| (v as f64).powi(2)).sum::<f64>() / section.len() as f64).sqrt();
    let crest = crate::analysis::to_db(peak / rms.max(1e-12));
    let transient = ((crest - 8.0) / 12.0).clamp(0.0, 1.0);
    Timing {
        attack_ms: base.attack_ms * scale * (1.0 + 0.6 * transient),
        release_ms: base.release_ms * (1.0 - 0.45 * transient),
    }
}

/// Linked bus compression with character-specific attack scaling.
pub fn compress(
    left: &mut [f32],
    right: &mut [f32],
    sample_rate: u32,
    glue: Glue,
    depth: f64,
    scale: f64,
) -> GlueReport {
    let Some((ratio, below_loud_db, timing)) = params(glue) else { return GlueReport::default() };
    let ratio = scaled_ratio(ratio, depth);
    let n = left.len().min(right.len());
    let hl = high_pass(&left[..n], sample_rate, SIDECHAIN_HPF_HZ);
    let hr = high_pass(&right[..n], sample_rate, SIDECHAIN_HPF_HZ);
    let detect: Vec<f32> = hl.iter().zip(&hr).map(|(a, b)| a.abs().max(b.abs())).collect();
    let windows = Windows::new(detect.iter().copied(), sample_rate);
    let Some(loud) = windows.percentile_db(LOUD_PERCENTILE) else { return GlueReport::default() };
    let curve = Curve { threshold_db: loud - below_loud_db, ratio, knee_db: KNEE_DB, max_db: f64::INFINITY };
    let mut detector = Detector::new(curve, timing, sample_rate);
    for (i, &level) in detect.iter().enumerate() {
        if i % sample_rate as usize == 0 {
            let section = &detect[i..(i + sample_rate as usize).min(n)];
            detector.retime(section_timing(section, timing, scale), sample_rate);
        }
        let g = gain(detector.step(level, windows.audible(i)));
        left[i] *= g;
        right[i] *= g;
    }
    detector.report()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::analysis::to_db;
    use crate::test_signals::sine;

    /// `loud_db` louder sections alternating with quiet ones, 1 s each.
    fn dynamic(freq: f32, quiet: f32, loud: f32, sections: usize) -> Vec<f32> {
        (0..sections).flat_map(|k| sine(freq, if k % 2 == 0 { quiet } else { loud }, 48_000, 1.0)).collect()
    }

    fn rms_db(x: &[f32]) -> f64 {
        to_db((x.iter().map(|v| (v * v) as f64).sum::<f64>() / x.len() as f64).sqrt())
    }

    #[test]
    fn transient_sections_allow_more_attack_and_recover_faster() {
        let base = params(Glue::Gentle).unwrap().2;
        let steady = section_timing(&[0.5; 100], base, 1.0);
        let mut hit = [0.0; 100];
        hit[42] = 0.5;
        let peaks = section_timing(&hit, base, 1.0);
        assert!(peaks.attack_ms > steady.attack_ms && peaks.release_ms < steady.release_ms);
        assert!(section_timing(&hit, base, 1.6).attack_ms > peaks.attack_ms);
    }

    #[test]
    fn off_leaves_audio_untouched() {
        let x = dynamic(1000.0, 0.05, 0.5, 4);
        let (mut l, mut r) = (x.clone(), x.clone());
        let rep = compress(&mut l, &mut r, 48_000, Glue::Off, 1.0, 1.0);
        assert_eq!(l, x);
        assert_eq!(rep, GlueReport::default());
    }

    #[test]
    fn evens_out_loud_and_quiet_passages() {
        let x = dynamic(1000.0, 0.05, 0.5, 6); // 20 dB apart
        let (mut l, mut r) = (x.clone(), x.clone());
        let rep = compress(&mut l, &mut r, 48_000, Glue::Gentle, 1.0, 1.0);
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
        let gentle = compress(&mut l1, &mut r1, 48_000, Glue::Gentle, 1.0, 1.0);
        let firm = compress(&mut l2, &mut r2, 48_000, Glue::Firm, 1.0, 1.0);
        assert!(firm.max_db > gentle.max_db + 1.0, "{gentle:?} {firm:?}");
        assert!(firm.average_db > gentle.average_db);
    }

    #[test]
    fn attack_is_gradual() {
        // Quiet, then a sudden jump: the first few ms of the loud part keep
        // most of their level, before the compressor catches up.
        let x = dynamic(1000.0, 0.05, 0.5, 4);
        let (mut l, mut r) = (x.clone(), x.clone());
        compress(&mut l, &mut r, 48_000, Glue::Gentle, 1.0, 1.0);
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
            compress(&mut l, &mut r, 48_000, Glue::Gentle, 1.0, 1.0);
            let tail = 4 * 48_000 + 30_000..4 * 48_000 + 40_000;
            rms_db(&x[tail.clone()]) - rms_db(&l[tail])
        };
        assert!(gr(40.0) < gr(1000.0) - 0.5, "40 Hz {:.2} dB, 1 kHz {:.2} dB", gr(40.0), gr(1000.0));
    }

    #[test]
    fn silence_is_untouched() {
        let mut l = vec![0.0f32; 48_000];
        let mut r = l.clone();
        assert_eq!(compress(&mut l, &mut r, 48_000, Glue::Firm, 1.0, 1.0), GlueReport::default());
    }

    #[test]
    fn depth_scales_the_reduction() {
        let x = dynamic(1000.0, 0.05, 0.5, 6);
        let run = |depth| {
            let (mut l, mut r) = (x.clone(), x.clone());
            let rep = compress(&mut l, &mut r, 48_000, Glue::Gentle, depth, 1.0);
            (l, rep)
        };
        let (none, none_rep) = run(0.0);
        assert_eq!(none, x);
        assert_eq!(none_rep.max_db, 0.0);
        let (half, full, more) = (run(0.5).1, run(1.0).1, run(1.5).1);
        assert!(half.max_db > 0.1 && half.max_db < full.max_db, "{half:?} {full:?}");
        assert!(more.max_db > full.max_db, "{full:?} {more:?}");
    }
}
