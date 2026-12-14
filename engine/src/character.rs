//! Mastering character is independent of the genre and of manual delivery levels.
use crate::resample::Resampler;

#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub enum Character {
    Natural,
    #[default]
    Balanced,
    Punchy,
    Loud,
}

impl Character {
    pub fn from_index(i: u8) -> Self {
        match i {
            0 => Self::Natural,
            2 => Self::Punchy,
            3 => Self::Loud,
            _ => Self::Balanced,
        }
    }

    /// Nominal loudness and maximum auto limiter reduction in dB.
    pub fn delivery(self, base: f64) -> (f64, f64) {
        match self {
            Self::Natural => (base - 2.0, 1.5),
            Self::Balanced => (base, 3.0),
            Self::Punchy => (base, 2.0),
            Self::Loud => ((base + 3.0).min(-9.0), 6.0),
        }
    }

    pub fn depth(self) -> f64 {
        match self {
            Self::Natural => 0.55,
            Self::Balanced => 1.0,
            Self::Punchy => 0.85,
            Self::Loud => 1.15,
        }
    }

    pub fn attack_scale(self) -> f64 {
        match self {
            Self::Punchy => 1.6,
            Self::Natural => 1.2,
            Self::Balanced => 1.0,
            Self::Loud => 0.8,
        }
    }
}

/// Add only the nonlinear residual, so the resampler never filters the dry
/// signal. A common peak reference keeps drive independent of input gain.
/// A cubic generates at most the third harmonic, so 2x suffices to keep
/// aliases out of the original passband before low-pass decimation.
pub fn saturate(left: &mut [f32], right: &mut [f32], rate: u32, depth: f64) {
    let peak = left.iter().chain(right.iter()).fold(0.0f32, |p, x| p.max(x.abs()));
    if peak < 1e-9 || depth <= 0.0 {
        return;
    }
    let up = Resampler::new(rate, rate * 2);
    let down = Resampler::new(rate * 2, rate);
    let amount = 0.12 * depth.min(1.5) as f32;
    for channel in [left, right] {
        let mut residual = up.channel(channel);
        for x in &mut residual {
            let v = *x / peak;
            *x = -amount * peak * v * v * v;
        }
        for (x, delta) in channel.iter_mut().zip(down.channel(&residual)) {
            *x += delta;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::chain::{master, MasterSettings};
    use crate::test_signals::sine;

    #[test]
    fn saturation_is_trim_independent_and_preserves_length() {
        let x = sine(400.0, 0.5, 16000, 0.3);
        let mut a = x.clone();
        let mut b = x.clone();
        saturate(&mut a, &mut b, 16000, 0.0);
        assert_eq!(a, x);
        saturate(&mut a, &mut b, 16000, 1.0);
        assert_eq!(a, b);
        assert!(a[1610] < x[1610] - 0.03);
        let mut quiet: Vec<_> = x.iter().map(|v| v * 0.25).collect();
        let mut other = quiet.clone();
        saturate(&mut quiet, &mut other, 16000, 1.0);
        assert_eq!(quiet.len(), x.len());
        for (l, r) in a.iter().zip(quiet) {
            assert!((l - 4.0 * r).abs() < 1e-6);
        }
    }

    #[test]
    fn characters_bound_limiter_work_only_in_auto() {
        let mut x = sine(330.0, 0.04, 16000, 1.5);
        for (i, v) in x.iter_mut().enumerate() {
            let t = (i as f32 - 8000.0) / 60.0;
            *v = (*v + 0.88 * (-t * t).exp()) * (i.min(23999 - i) as f32 / 800.0).min(1.0);
        }
        let mut s = MasterSettings { adaptive: true, intensity: 0.0, ..Default::default() };
        for character in [Character::Natural, Character::Balanced, Character::Punchy, Character::Loud] {
            s.character = character;
            let r = master(&x, &x, 16000, s).unwrap().report;
            let (_, cap) = character.delivery(s.target_lufs);
            assert!(r.output.true_peak_dbtp <= -1.0 && r.max_gain_reduction_db <= cap);
            assert!(r.max_gain_reduction_db > cap - 0.2);
        }
        s.adaptive = false;
        let r = master(&x, &x, 16000, s).unwrap().report;
        assert!(r.max_gain_reduction_db > 6.0 && (r.output.integrated_lufs + 14.0).abs() < 0.2);
    }
}
