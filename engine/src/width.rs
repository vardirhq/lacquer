//! Stereo width: makes a mix sound wider by raising its side signal (L−R)
//! above a few hundred hertz.
//!
//! Only the side signal changes, so the mid signal (L+R) — what you hear in
//! mono, on a phone speaker or a club system — is untouched, and widening
//! can never make the mono version worse. The low end is left alone (mono
//! low end handles it), using the same exact zero-phase split as that stage.
//!
//! Widening is capped so the side signal stays well below the mid. Past that
//! point a mix starts to sound hollow and the centre (vocal, kick, bass)
//! loses focus, so an already wide mix is widened less, or not at all.

use crate::analysis::to_db;
use crate::filters::zero_phase_lowpass;
use crate::stereo::ALREADY_MONO_DB;

/// Below this frequency the side signal is left as mixed.
pub const WIDEN_FROM_HZ: f64 = 300.0;
/// After widening, the side signal above [`WIDEN_FROM_HZ`] stays at least
/// this far below the mid signal there.
const MIN_GAP_DB: f64 = 3.0;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Width {
    AsMixed,
    Wider,
    Widest,
}

impl Width {
    pub fn from_index(i: u8) -> Self {
        match i {
            1 => Width::Wider,
            2 => Width::Widest,
            _ => Width::AsMixed,
        }
    }

    /// How much the side signal is raised, in dB, before the cap.
    fn boost_db(self) -> f64 {
        match self {
            Width::AsMixed => 0.0,
            Width::Wider => 2.0,
            Width::Widest => 4.0,
        }
    }
}

/// What widening did.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct WidthReport {
    /// How much the side signal was raised, in dB (less than asked when capped).
    pub applied_db: f64,
    /// Side level relative to mid above [`WIDEN_FROM_HZ`], in dB, before and after.
    pub before_db: f64,
    pub after_db: f64,
}

fn energy(x: &[f32]) -> f64 {
    x.iter().map(|&v| (v as f64).powi(2)).sum()
}

/// The part of `x` above [`WIDEN_FROM_HZ`], and the part below.
fn split(x: &[f32], sample_rate: u32) -> (Vec<f32>, Vec<f32>) {
    let low = zero_phase_lowpass(x, sample_rate, WIDEN_FROM_HZ);
    (x.iter().zip(&low).map(|(v, l)| v - l).collect(), low)
}

/// Side level relative to mid above [`WIDEN_FROM_HZ`], in dB.
fn side_to_mid_db(side_high: &[f32], mid_high: &[f32]) -> f64 {
    to_db((energy(side_high) / energy(mid_high).max(1e-30)).sqrt())
}

/// Widens in place. Returns `None` when `width` is [`Width::AsMixed`].
pub fn widen(left: &mut [f32], right: &mut [f32], sample_rate: u32, width: Width) -> Option<WidthReport> {
    if width == Width::AsMixed {
        return None;
    }
    let n = left.len().min(right.len());
    let mid: Vec<f32> = (0..n).map(|i| 0.5 * (left[i] + right[i])).collect();
    let side: Vec<f32> = (0..n).map(|i| 0.5 * (left[i] - right[i])).collect();
    let (mid_high, _) = split(&mid, sample_rate);
    let (side_high, _) = split(&side, sample_rate);
    let before_db = side_to_mid_db(&side_high, &mid_high);
    let room_db = -MIN_GAP_DB - before_db;
    // A mono mix has no side to raise; a wide one has no room.
    let applied_db = if before_db < ALREADY_MONO_DB { 0.0 } else { width.boost_db().min(room_db).max(0.0) };
    let extra = (10f64.powf(applied_db / 20.0) - 1.0) as f32;
    let report = WidthReport { applied_db, before_db, after_db: before_db + applied_db };
    if extra == 0.0 {
        return Some(report);
    }
    for i in 0..n {
        let s = side[i] + extra * side_high[i];
        left[i] = mid[i] + s;
        right[i] = mid[i] - s;
    }
    Some(report)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_signals::noise;

    const SR: u32 = 48_000;

    /// A stereo mix: shared (centre) noise plus independent noise per side,
    /// `side_amp` setting how wide it is. Faded in and out.
    fn mix(side_amp: f32) -> (Vec<f32>, Vec<f32>) {
        let n = SR as usize * 3;
        let (c, a, b) = (noise(n, 0.3, 1), noise(n, side_amp, 2), noise(n, side_amp, 3));
        let fade = |i: usize| (i.min(n - 1 - i) as f32 / (SR as f32 / 10.0)).min(1.0);
        ((0..n).map(|i| fade(i) * (c[i] + a[i])).collect(), (0..n).map(|i| fade(i) * (c[i] + b[i])).collect())
    }

    fn mid_side(l: &[f32], r: &[f32]) -> (Vec<f32>, Vec<f32>) {
        (l.iter().zip(r).map(|(a, b)| 0.5 * (a + b)).collect(), l.iter().zip(r).map(|(a, b)| 0.5 * (a - b)).collect())
    }

    #[test]
    fn as_mixed_leaves_audio_untouched() {
        let (l0, r0) = mix(0.1);
        let (mut l, mut r) = (l0.clone(), r0.clone());
        assert_eq!(widen(&mut l, &mut r, SR, Width::AsMixed), None);
        assert_eq!((l, r), (l0, r0));
    }

    #[test]
    fn raises_only_the_upper_side_and_keeps_mono_identical() {
        let (l0, r0) = mix(0.1);
        let (mut l, mut r) = (l0.clone(), r0.clone());
        let rep = widen(&mut l, &mut r, SR, Width::Wider).unwrap();
        assert!((rep.applied_db - 2.0).abs() < 1e-12, "{rep:?}");
        let ((m0, s0), (m1, s1)) = (mid_side(&l0, &r0), mid_side(&l, &r));
        // The mono sum is unchanged.
        assert!(m0.iter().zip(&m1).all(|(a, b)| (a - b).abs() < 1e-6));
        // Above the split the side is 2 dB louder. Well below it (where the
        // split's gentle slope no longer reaches), it is unchanged.
        let ((h0, _), (h1, _)) = (split(&s0, SR), split(&s1, SR));
        let deep = |x: &[f32]| zero_phase_lowpass(x, SR, 75.0);
        let gain = |a: &[f32], b: &[f32]| to_db((energy(b) / energy(a)).sqrt());
        assert!((gain(&h0, &h1) - 2.0).abs() < 0.05, "{}", gain(&h0, &h1));
        assert!(gain(&deep(&s0), &deep(&s1)).abs() < 0.05, "{}", gain(&deep(&s0), &deep(&s1)));
        assert!((rep.after_db - side_to_mid_db(&h1, &split(&m1, SR).0)).abs() < 0.05, "{rep:?}");
    }

    #[test]
    fn widest_is_capped_below_the_mid() {
        // Side about 4 dB below mid: Widest would pass the cap, so it stops
        // 3 dB below the mid instead.
        let (mut l, mut r) = mix(0.32);
        let rep = widen(&mut l, &mut r, SR, Width::Widest).unwrap();
        assert!(rep.before_db > -6.0 && rep.before_db < -3.0, "{rep:?}");
        assert!(rep.applied_db < 4.0 && (rep.after_db - -MIN_GAP_DB).abs() < 1e-9, "{rep:?}");
    }

    #[test]
    fn wide_and_mono_mixes_are_left_alone() {
        for (side_amp, name) in [(0.6, "wide"), (0.0, "mono")] {
            let (l0, r0) = mix(side_amp);
            let (mut l, mut r) = (l0.clone(), r0.clone());
            let rep = widen(&mut l, &mut r, SR, Width::Widest).unwrap();
            assert_eq!(rep.applied_db, 0.0, "{name}: {rep:?}");
            assert_eq!(l, l0, "{name}");
        }
    }
}
