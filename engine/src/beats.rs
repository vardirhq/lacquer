//! Finds a song's beat grid: one steady tempo, and where its bars start, so
//! Studio's grid lines up with a song played to a click. The rough tempo
//! comes from `features`; it is then refined by folding the onsets at trial
//! beat lengths, which lines up over the whole song only at the right one.
//! The bar starts where bass onsets and changes of harmony are strongest.

use crate::features::{log_magnitude, onset_envelope, rhythm, spectra, tempo, FRAME, HOP};

/// Below this steadiness (the share of onsets that land on the beat, see `fit`), there is no beat to lock to.
/// Onsets scattered at random score about 3 / BINS (0.05); songs played to a click, 0.25 to 0.6.
const MIN_STEADINESS: f64 = 0.2;
/// The range of tempos tried.
const MIN_BPM: f64 = 50.0;
const MAX_BPM: f64 = 210.0;
/// The search covers this share either side of the rough tempo, first in COARSE_STEPS, then in FINE_STEPS
/// around the best coarse step.
const SEARCH: f64 = 0.04;
const COARSE_STEPS: usize = 200;
const FINE_STEPS: usize = 100;
/// Phase bins when folding the onsets at a trial beat length.
const BINS: usize = 64;
/// A whole-number tempo near the best one is taken instead when it fits at least this well: songs made to a click
/// usually are a whole number of BPM.
const WHOLE_FIT: f64 = 0.97;
/// Bass up to here marks the start of a bar (kick drum, new bass note).
const BASS_HZ: f64 = 170.0;
/// Harmony is compared from here to HARMONY_HI_HZ: chords most often change at the start of a bar.
const HARMONY_LO_HZ: f64 = 80.0;
const HARMONY_HI_HZ: f64 = 1000.0;
/// Where an onset falls in time relative to the frame it shows in, in samples: set from clicks at known times.
const ONSET_LAG: f64 = 0.6 * FRAME as f64;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Grid {
    pub bpm: f64,
    /// Where the first whole bar starts, in seconds: under one bar from the start.
    pub downbeat_s: f64,
    /// How steady the beat is: the share of onsets on it, 0–1.
    pub steadiness: f64,
}

/// The beat grid of `mono`, or `None` if it has no steady beat.
pub fn grid(mono: &[f32], sample_rate: u32, beats_per_bar: usize) -> Option<Grid> {
    let fps = sample_rate as f64 / HOP as f64;
    let env = onset_envelope(mono);
    let mut x = rhythm(&env, fps);
    // The first frame's flux is measured against silence: not an onset.
    if let Some(first) = x.first_mut() {
        *first = 0.0;
    }
    // The rough tempo can be off by 3:2 (a beat heard as triplets, or the reverse): try those too.
    let rough = tempo(&env, sample_rate).0;
    let (period, phase, steadiness) = [1.0, 2.0 / 3.0, 1.5]
        .iter()
        .map(|r| rough * r)
        .filter(|bpm| (MIN_BPM..=MAX_BPM).contains(bpm))
        .map(|bpm| best_period(&x, fps, 60.0 * fps / bpm))
        .max_by(|a, b| (a.2 * prior(60.0 * fps / a.0)).total_cmp(&(b.2 * prior(60.0 * fps / b.0))))?;
    if steadiness < MIN_STEADINESS {
        return None;
    }
    let per_bar = beats_per_bar.max(1);
    let frame = phase + bar_start(mono, sample_rate, period, phase, per_bar) as f64 * period;
    let bar_s = period * per_bar as f64 / fps;
    let downbeat_s = ((frame * HOP as f64 + ONSET_LAG) / sample_rate as f64).rem_euclid(bar_s);
    Some(Grid { bpm: 60.0 * fps / period, downbeat_s, steadiness })
}

/// A gentle preference for tempos near 120 BPM, as in `features`.
fn prior(bpm: f64) -> f64 {
    (-0.5 * ((bpm / 120.0).log2() / 0.9).powi(2)).exp()
}

/// The onsets folded at a beat length of `period` frames: how much falls in each of BINS phase bins.
fn fold(x: &[f64], period: f64) -> [f64; BINS] {
    let mut acc = [0.0; BINS];
    for (i, v) in x.iter().enumerate() {
        let at = (i as f64 / period).fract() * BINS as f64;
        acc[(at as usize).min(BINS - 1)] += v;
    }
    acc
}

/// How well `period` fits (the share of all onsets in the best three neighbouring bins) and the phase of the
/// beat in frames, from the centroid of those bins.
fn fit(x: &[f64], period: f64) -> (f64, f64) {
    let acc = fold(x, period);
    let total: f64 = acc.iter().sum::<f64>().max(1e-12);
    let around = |b: usize| [acc[(b + BINS - 1) % BINS], acc[b], acc[(b + 1) % BINS]];
    let best = (0..BINS).max_by(|a, b| around(*a).iter().sum::<f64>().total_cmp(&around(*b).iter().sum())).unwrap();
    let [l, c, r] = around(best);
    let centre = best as f64 + 0.5 + (r - l) / (l + c + r).max(1e-12);
    ((l + c + r) / total, centre.rem_euclid(BINS as f64) / BINS as f64 * period)
}

/// The beat length and phase, in frames, that fit the onsets best near the beat length `rough`, and how well.
fn best_period(x: &[f64], fps: f64, rough: f64) -> (f64, f64, f64) {
    let scan = |centre: f64, half: f64, steps: usize| {
        (0..=steps)
            .map(|j| centre * (1.0 + half * (2.0 * j as f64 / steps as f64 - 1.0)))
            .map(|p| (p, fit(x, p)))
            .max_by(|a, b| a.1 .0.total_cmp(&b.1 .0))
            .unwrap()
    };
    let coarse = scan(rough, SEARCH, COARSE_STEPS);
    let (period, (score, phase)) = scan(coarse.0, 2.0 * SEARCH / COARSE_STEPS as f64, FINE_STEPS);
    // The whole-number tempo nearest the best, if it fits nearly as well.
    let whole_period = 60.0 * fps / (60.0 * fps / period).round().max(1.0);
    let (whole_score, whole_phase) = fit(x, whole_period);
    if whole_score >= WHOLE_FIT * score {
        (whole_period, whole_phase, whole_score)
    } else {
        (period, phase, score)
    }
}

/// Which beat of the first bar (0 to `per_bar` − 1) starts the bars: the one whose beats bring the most new bass
/// and the most change of harmony.
fn bar_start(mono: &[f32], sample_rate: u32, period: f64, phase: f64, per_bar: usize) -> usize {
    let bin = |hz: f64| ((hz * FRAME as f64 / sample_rate as f64).round() as usize).clamp(1, FRAME / 2 - 1);
    let (bass_hi, lo, hi) = (bin(BASS_HZ), bin(HARMONY_LO_HZ), bin(HARMONY_HI_HZ).max(bin(HARMONY_LO_HZ) + 1));
    let mut bass = Vec::new();
    let mut harmony: Vec<Vec<f32>> = Vec::new();
    let mut prev = vec![0f32; bass_hi + 1];
    spectra(mono, |spec| {
        let mut flux = 0f64;
        for k in 1..=bass_hi {
            let m = log_magnitude(spec[k]);
            flux += (m - prev[k]).max(0.0) as f64;
            prev[k] = m;
        }
        // The first frame's flux is measured against silence: not an onset.
        bass.push(if bass.is_empty() { 0.0 } else { flux });
        harmony.push((lo..hi).map(|k| log_magnitude(spec[k])).collect());
    });
    let beats = ((bass.len() as f64 - phase) / period).floor().max(0.0) as usize;
    let at = |k: usize| (phase + k as f64 * period).round() as usize;
    let mut score = vec![0.0; per_bar];
    let peak =
        |k: usize| bass[at(k).saturating_sub(2)..(at(k) + 3).min(bass.len())].iter().copied().fold(0.0, f64::max);
    let mean = |k: usize| average(&harmony[at(k)..at(k + 1).min(harmony.len())]);
    let (bass_total, mut change_total, mut changes) = ((0..beats).map(peak).sum::<f64>().max(1e-12), 1e-12, vec![]);
    for k in 1..beats.saturating_sub(1) {
        let d: f64 = mean(k).iter().zip(mean(k - 1)).map(|(a, b)| (a - b).abs() as f64).sum();
        change_total += d;
        changes.push((k, d));
    }
    for k in 0..beats {
        score[k % per_bar] += peak(k) / bass_total;
    }
    for (k, d) in changes {
        score[k % per_bar] += d / change_total;
    }
    (0..per_bar).max_by(|a, b| score[*a].total_cmp(&score[*b])).unwrap_or(0)
}

fn average(frames: &[Vec<f32>]) -> Vec<f32> {
    let n = frames.first().map_or(0, Vec::len);
    let mut out = vec![0f32; n];
    for f in frames {
        for (o, v) in out.iter_mut().zip(f) {
            *o += v / frames.len() as f32;
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_signals::noise;

    const SR: u32 = 44_100;

    /// A decaying burst of `freq` Hz at `at` seconds, added to `x`.
    fn hit(x: &mut [f32], at: f64, freq: f32, amp: f32) {
        let start = (at * SR as f64).round() as usize;
        for i in 0..4000.min(x.len().saturating_sub(start)) {
            let t = i as f32 / SR as f32;
            x[start + i] += amp * (-t * 30.0).exp() * (2.0 * std::f32::consts::PI * freq * t).sin();
        }
    }

    /// Four-to-the-bar at `bpm` from `first` seconds: a low kick on each bar's first beat, a click on the others.
    fn song(bpm: f64, first: f64, seconds: f64) -> Vec<f32> {
        let mut x = noise((seconds * SR as f64) as usize, 0.002, 9);
        let beat = 60.0 / bpm;
        let mut k = 0;
        while first + k as f64 * beat < seconds - 0.2 {
            let (freq, amp) = if k % 4 == 0 { (60.0, 0.8) } else { (2500.0, 0.3) };
            hit(&mut x, first + k as f64 * beat, freq, amp);
            k += 1;
        }
        x
    }

    #[test]
    fn finds_a_fractional_tempo_exactly() {
        let g = grid(&song(97.3, 0.4, 60.0), SR, 4).unwrap();
        assert!((g.bpm - 97.3).abs() < 0.02, "bpm {}", g.bpm);
    }

    #[test]
    fn prefers_a_whole_number_when_it_fits() {
        let g = grid(&song(128.0, 0.25, 40.0), SR, 4).unwrap();
        assert_eq!(g.bpm, 128.0);
    }

    #[test]
    fn finds_where_the_bars_start() {
        // The first beat is a pickup on beat 4: the first kick, and the first bar, start one beat later.
        let beat = 60.0 / 120.0;
        let x = song(120.0, 0.3, 40.0);
        let mut shifted = vec![0f32; x.len()];
        hit(&mut shifted, 0.3, 2500.0, 0.3);
        for (i, v) in x.iter().enumerate() {
            if let Some(s) = shifted.get_mut(i + (beat * SR as f64) as usize) {
                *s += v;
            }
        }
        let g = grid(&shifted, SR, 4).unwrap();
        assert!((g.downbeat_s - (0.3 + beat)).abs() < 0.005, "downbeat {}", g.downbeat_s);
    }

    #[test]
    fn starts_the_grid_within_the_first_bar() {
        let g = grid(&song(120.0, 0.0, 30.0), SR, 4).unwrap();
        assert!(g.downbeat_s < 0.005 || g.downbeat_s > 1.995, "downbeat {}", g.downbeat_s);
    }

    #[test]
    fn has_no_grid_without_a_beat() {
        assert_eq!(grid(&noise(SR as usize * 20, 0.2, 4), SR, 4), None);
    }
}
