//! The mastering chain. Today: gain to a loudness target, then the limiter.
//! EQ matching, compression and stereo processing slot in before the limiter
//! (see docs/ROADMAP.md).

use crate::analysis::{from_db, measure, Measurement};
use crate::limiter::{limit, LimiterSettings};

#[derive(Debug, Clone, Copy)]
pub struct MasterSettings {
    /// Integrated loudness target in LUFS (-14 suits most streaming services).
    pub target_lufs: f64,
    pub limiter: LimiterSettings,
}

impl Default for MasterSettings {
    fn default() -> Self {
        Self { target_lufs: -14.0, limiter: LimiterSettings::default() }
    }
}

/// What the chain did, for display to the user.
#[derive(Debug, Clone, Copy)]
pub struct Report {
    pub input: Measurement,
    pub output: Measurement,
    pub gain_db: f64,
    pub max_gain_reduction_db: f64,
}

pub struct Mastered {
    pub left: Vec<f32>,
    pub right: Vec<f32>,
    pub report: Report,
}

/// Limiting lowers loudness, so the gain is corrected over a few passes.
const PASSES: usize = 3;

pub fn master(left: &[f32], right: &[f32], sample_rate: u32, s: MasterSettings) -> Result<Mastered, String> {
    let input = measure(left, right, sample_rate)?;
    if !input.integrated_lufs.is_finite() {
        return Err("the file is silent or too short to measure".into());
    }

    let mut gain_db = s.target_lufs - input.integrated_lufs;
    let mut out = (left.to_vec(), right.to_vec());
    let mut gr = 0.0;
    let mut output = input;

    for _ in 0..PASSES {
        let g = from_db(gain_db) as f32;
        let mut l: Vec<f32> = left.iter().map(|x| x * g).collect();
        let mut r: Vec<f32> = right.iter().map(|x| x * g).collect();
        gr = limit(&mut l, &mut r, sample_rate, s.limiter);
        output = measure(&l, &r, sample_rate)?;
        out = (l, r);
        let error = s.target_lufs - output.integrated_lufs;
        if error.abs() < 0.1 {
            break;
        }
        gain_db += error;
    }

    Ok(Mastered {
        left: out.0,
        right: out.1,
        report: Report { input, output, gain_db, max_gain_reduction_db: gr },
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_signals::noise;

    #[test]
    fn reaches_target_without_exceeding_ceiling() {
        let l = noise(48_000 * 6, 0.05, 1);
        let r = noise(48_000 * 6, 0.05, 2);
        let m = master(&l, &r, 48_000, MasterSettings::default()).unwrap();
        assert!((m.report.output.integrated_lufs - -14.0).abs() < 0.3, "{:?}", m.report);
        assert!(m.report.output.sample_peak_dbfs <= -1.0 + 1e-3, "{:?}", m.report);
    }

    #[test]
    fn silence_is_an_error() {
        let s = vec![0.0f32; 48_000];
        assert!(master(&s, &s, 48_000, MasterSettings::default()).is_err());
    }
}
