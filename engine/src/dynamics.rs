//! Building blocks shared by the compressors: a soft-knee gain computer, a
//! smooth attack/release detector, and thresholds set from a signal's own
//! levels.
//!
//! The design is the feed-forward compressor in the log domain from
//! Giannoulis, Massberg and Reiss, "Digital Dynamic Range Compressor
//! Design" (JAES 2012), with the decoupled, smooth peak detector.

use crate::analysis::to_db;

/// Peaks are measured over windows this long when setting thresholds.
const WINDOW_MS: f64 = 50.0;
/// Windows quieter than this are ignored: they are silence, not music.
const SILENCE_DB: f64 = -60.0;
/// The steepest slope intensity can push a compressor to: 5:1. Past this a
/// compressor starts to act like a limiter and flattens the music.
const MAX_SLOPE: f64 = 0.8;

/// How much gain reduction a compressor applied, in dB.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct Reduction {
    /// Average over the audible parts of the signal.
    pub average_db: f64,
    pub max_db: f64,
}

/// A static compression curve.
#[derive(Debug, Clone, Copy)]
pub struct Curve {
    pub threshold_db: f64,
    pub ratio: f64,
    pub knee_db: f64,
    /// Never reduce by more than this.
    pub max_db: f64,
}

#[derive(Debug, Clone, Copy)]
pub struct Timing {
    pub attack_ms: f64,
    pub release_ms: f64,
}

/// The ratio that compresses `depth` times as hard as `ratio`: above the
/// threshold, the reduction in dB is scaled by `depth` (0 = none, 1 = as
/// designed), never steeper than 5:1.
pub fn scaled_ratio(ratio: f64, depth: f64) -> f64 {
    let slope = ((1.0 - 1.0 / ratio) * depth.max(0.0)).min(MAX_SLOPE);
    1.0 / (1.0 - slope)
}

/// Soft-knee static curve: how many dB to reduce a level of `x` dB.
pub fn reduction_db(x: f64, c: &Curve) -> f64 {
    let over = x - c.threshold_db;
    let r = if 2.0 * over < -c.knee_db {
        0.0
    } else if 2.0 * over > c.knee_db {
        over - over / c.ratio
    } else {
        let t = over + c.knee_db / 2.0;
        (1.0 - 1.0 / c.ratio) * t * t / (2.0 * c.knee_db)
    };
    r.min(c.max_db)
}

/// A detector signal's peaks over short windows, in dB.
pub struct Windows {
    peaks_db: Vec<f64>,
    len: usize,
}

impl Windows {
    pub fn new(detect: impl Iterator<Item = f32>, sample_rate: u32) -> Self {
        let len = ((WINDOW_MS / 1000.0 * sample_rate as f64) as usize).max(1);
        let mut peaks_db = Vec::new();
        let (mut peak, mut count) = (0.0f32, 0usize);
        for v in detect {
            peak = peak.max(v);
            count += 1;
            if count % len == 0 {
                peaks_db.push(to_db(peak as f64));
                peak = 0.0;
            }
        }
        // The last, partial window.
        if count % len != 0 {
            peaks_db.push(to_db(peak as f64));
        }
        Self { peaks_db, len }
    }

    /// The level that this share (0–1) of the audible windows stay under:
    /// where the signal's louder passages start. `None` if all is silent.
    pub fn percentile_db(&self, p: f64) -> Option<f64> {
        let mut audible: Vec<f64> = self.peaks_db.iter().copied().filter(|&d| d > SILENCE_DB).collect();
        if audible.is_empty() {
            return None;
        }
        audible.sort_by(f64::total_cmp);
        Some(audible[((audible.len() - 1) as f64 * p).round() as usize])
    }

    /// Whether the window holding this sample is music rather than silence.
    pub fn audible(&self, sample: usize) -> bool {
        self.peaks_db.get(sample / self.len).is_some_and(|&d| d > SILENCE_DB)
    }
}

/// A compressor's level detector and gain computer, run one sample at a
/// time, keeping track of the reduction it applied.
pub struct Detector {
    curve: Curve,
    a_att: f64,
    a_rel: f64,
    held: f64,
    smooth: f64,
    sum: f64,
    counted: usize,
    max: f64,
}

impl Detector {
    fn coefficients(t: Timing, sample_rate: u32) -> (f64, f64) {
        let coef = |ms: f64| (-1000.0 / (ms * sample_rate as f64)).exp();
        (coef(t.attack_ms), coef(t.release_ms))
    }

    pub fn retime(&mut self, t: Timing, sample_rate: u32) {
        (self.a_att, self.a_rel) = Self::coefficients(t, sample_rate);
    }

    pub fn new(curve: Curve, t: Timing, sample_rate: u32) -> Self {
        let (a_att, a_rel) = Self::coefficients(t, sample_rate);
        Self { curve, a_att, a_rel, held: 0.0, smooth: 0.0, sum: 0.0, counted: 0, max: 0.0 }
    }

    /// Gain reduction in dB for the next sample of a linear `level` (such as
    /// the larger of the two channels' magnitudes). `audible` says whether
    /// it counts towards the average.
    pub fn step(&mut self, level: f32, audible: bool) -> f64 {
        let want = reduction_db(to_db(level.max(1e-9) as f64), &self.curve);
        self.held = want.max(self.a_rel * self.held + (1.0 - self.a_rel) * want);
        self.smooth = self.a_att * self.smooth + (1.0 - self.a_att) * self.held;
        self.max = self.max.max(self.smooth);
        if audible {
            self.sum += self.smooth;
            self.counted += 1;
        }
        self.smooth
    }

    pub fn report(&self) -> Reduction {
        let average_db = if self.counted > 0 { self.sum / self.counted as f64 } else { 0.0 };
        Reduction { average_db, max_db: self.max }
    }
}

/// The linear gain for a reduction in dB.
pub fn gain(reduction_db: f64) -> f32 {
    10f64.powf(-reduction_db / 20.0) as f32
}

#[cfg(test)]
mod tests {
    use super::*;

    const CURVE: Curve = Curve { threshold_db: -20.0, ratio: 4.0, knee_db: 6.0, max_db: 100.0 };

    #[test]
    fn curve_is_flat_below_the_knee_and_follows_the_ratio_above() {
        assert_eq!(reduction_db(-30.0, &CURVE), 0.0);
        // 20 dB over at 4:1 leaves 5 dB, so 15 dB of reduction.
        assert!((reduction_db(0.0, &CURVE) - 15.0).abs() < 1e-9);
        // The knee is continuous at both ends.
        assert!(reduction_db(-23.0, &CURVE).abs() < 1e-9);
        assert!((reduction_db(-17.0, &CURVE) - 3.0 * 0.75).abs() < 1e-9);
        assert_eq!(reduction_db(0.0, &Curve { max_db: 6.0, ..CURVE }), 6.0);
    }

    #[test]
    fn detector_attacks_and_releases() {
        let sr = 48_000;
        let mut detect = vec![0.01f32; sr as usize];
        detect[sr as usize / 4..sr as usize / 2].fill(1.0);
        let mut d = Detector::new(CURVE, Timing { attack_ms: 5.0, release_ms: 50.0 }, sr);
        let gr: Vec<f64> = detect.iter().map(|&v| d.step(v, true)).collect();
        let r = d.report();
        assert!(gr[sr as usize / 4 - 1] < 1e-6, "nothing before the burst");
        assert!((gr[sr as usize / 2 - 1] - 15.0).abs() < 0.1, "settles at the curve");
        assert!(gr[sr as usize - 1] < 0.1, "releases afterwards");
        assert!((r.max_db - 15.0).abs() < 0.1);
    }

    #[test]
    fn percentile_ignores_silence() {
        let mut detect = vec![0.0f32; 48_000];
        detect[24_000..].fill(0.5);
        let w = Windows::new(detect.iter().copied(), 48_000);
        assert!((w.percentile_db(0.1).unwrap() - to_db(0.5)).abs() < 1e-9);
        assert!(Windows::new([0.0f32; 4800].into_iter(), 48_000).percentile_db(0.9).is_none());
    }

    #[test]
    fn scaled_ratio_scales_the_slope_up_to_five_to_one() {
        assert!((scaled_ratio(2.0, 1.0) - 2.0).abs() < 1e-12);
        assert!((scaled_ratio(3.0, 0.0) - 1.0).abs() < 1e-12);
        // 2:1 has a slope of 0.5; half again is 0.75, which is 4:1.
        assert!((scaled_ratio(2.0, 1.5) - 4.0).abs() < 1e-9);
        // 3:1 at 1.5 would reach a slope of 1 (a limiter); it stops at 5:1.
        assert!((scaled_ratio(3.0, 1.5) - 5.0).abs() < 1e-9);
        // A ratio of 1 compresses nothing.
        let c = Curve { threshold_db: -20.0, ratio: scaled_ratio(3.0, 0.0), knee_db: 6.0, max_db: f64::INFINITY };
        assert_eq!(reduction_db(0.0, &c), 0.0);
    }
}
