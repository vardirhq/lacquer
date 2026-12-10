//! Genre: which music genres a mix sounds like, from YAMNet's scores on
//! short passages spread across the track. This measures; `profile.rs`
//! decides what to do with it.

use crate::melspec::{MelSpec, PATCH_SAMPLES, SAMPLE_RATE};
use crate::profile::Style;
use crate::resample::Resampler;
use crate::yamnet::{Model, GENRE_COUNT};

/// Passages classified per track. On 58 test tracks, 32 evenly spaced
/// passages (about 31 s of audio) gave the same family as every passage did
/// 98% of the time.
pub const PASSAGES: usize = 32;
/// Loudness the classifier hears, in LUFS. Its answers shift with level,
/// and unmastered mixes are often 10 dB quieter than the releases it learned from.
const LISTEN_LUFS: f64 = -14.0;
/// Most the level is raised or lowered for the classifier, in dB.
const MAX_LEVEL_CHANGE_DB: f64 = 30.0;

/// One of the model's genre classes: its name to show (if it is a genre a
/// musician would name), and the family it suggests.
pub struct GenreClass {
    pub name: Option<&'static str>,
    pub family: Option<Style>,
}

const fn class(name: &'static str, family: Style) -> GenreClass {
    GenreClass { name: Some(name), family: Some(family) }
}
/// A class that counts toward a family but isn't a genre to name.
const fn hint(family: Style) -> GenreClass {
    GenreClass { name: None, family: Some(family) }
}
/// Regional, seasonal and mood classes: neither named nor counted.
const OTHER: GenreClass = GenreClass { name: None, family: None };

use Style::{Acoustic as A, Beat as B, Pop as P, Rock as R};

/// The model's classes, in its order (AudioSet classes 211 to 270).
#[rustfmt::skip]
pub const CLASSES: [GenreClass; GENRE_COUNT] = [
    class("pop", P), class("hip-hop", B), hint(B), class("rock", R), class("heavy metal", R),
    class("punk", R), class("grunge", R), class("progressive rock", R), class("rock and roll", R),
    class("psychedelic rock", R), class("R&B", P), class("soul", P), class("reggae", B), class("country", A),
    class("swing", A), class("bluegrass", A), OTHER, class("folk", A), OTHER, class("jazz", A),
    class("disco", B), class("classical", A), class("opera", A), class("electronic", B), class("house", B),
    class("techno", B), class("dubstep", B), class("drum and bass", B), class("electronica", B),
    class("electronic dance music", B), class("ambient", A), class("trance", B), OTHER, OTHER,
    class("flamenco", A), class("blues", A), OTHER, class("new age", A), hint(P), class("a cappella", A),
    OTHER, OTHER, OTHER, OTHER, OTHER, OTHER, OTHER, OTHER, OTHER, hint(P),
    hint(P), OTHER, OTHER, OTHER, OTHER, hint(A), OTHER, OTHER, hint(B), OTHER,
];

/// Average genre scores over a track.
#[derive(Debug, Clone, PartialEq)]
pub struct Genres {
    pub scores: [f32; GENRE_COUNT],
}

impl Genres {
    /// Each family's share of the genre evidence (by style index), summing to 1.
    pub fn family_shares(&self) -> [f64; 4] {
        let mut shares = [0.0; 4];
        for (score, class) in self.scores.iter().zip(&CLASSES) {
            if let Some(family) = class.family {
                shares[family as usize] += *score as f64;
            }
        }
        let total: f64 = shares.iter().sum();
        if total > 0.0 {
            shares.iter_mut().for_each(|s| *s /= total);
        }
        shares
    }

    /// The family with the largest share, and that share.
    pub fn family(&self) -> (Style, f64) {
        let shares = self.family_shares();
        let best = (0..4).max_by(|a, b| shares[*a].total_cmp(&shares[*b])).unwrap();
        (Style::from_index(best as u8), shares[best])
    }

    /// The strongest class with a name, in `family`: an index into [`CLASSES`].
    pub fn top_named(&self, family: Style) -> Option<usize> {
        (0..GENRE_COUNT)
            .filter(|&i| CLASSES[i].name.is_some() && CLASSES[i].family == Some(family))
            .max_by(|a, b| self.scores[*a].total_cmp(&self.scores[*b]))
    }
}

/// Classifies a track measured at `lufs`. `None` if it is shorter than one
/// passage or silent.
pub fn classify(model: &Model, left: &[f32], right: &[f32], sample_rate: u32, lufs: f64) -> Option<Genres> {
    let passage_s = PATCH_SAMPLES as f64 / SAMPLE_RATE as f64;
    let duration_s = left.len().min(right.len()) as f64 / sample_rate as f64;
    if duration_s < passage_s || !lufs.is_finite() {
        return None;
    }
    // Short tracks get fewer passages, overlapping by at most half.
    let count = PASSAGES.min((2.0 * duration_s / passage_s) as usize).max(1);
    let change_db = (LISTEN_LUFS - lufs).clamp(-MAX_LEVEL_CHANGE_DB, MAX_LEVEL_CHANGE_DB);
    let gain = 10f64.powf(change_db / 20.0) as f32;
    let resampler = Resampler::new(sample_rate, SAMPLE_RATE);
    let mel = MelSpec::new();
    let mut scores = [0.0f32; GENRE_COUNT];
    for n in 0..count {
        let start = if count > 1 { (duration_s - passage_s) * n as f64 / (count - 1) as f64 } else { 0.0 };
        let samples = resampler.mono(left, right, start, PATCH_SAMPLES, gain);
        for (total, s) in scores.iter_mut().zip(model.genre_scores(&mel.patch(&samples))) {
            *total += s / count as f32;
        }
    }
    Some(Genres { scores })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::yamnet::tests::model;

    fn genres(pairs: &[(usize, f32)]) -> Genres {
        let mut scores = [0.0; GENRE_COUNT];
        for &(i, s) in pairs {
            scores[i] = s;
        }
        Genres { scores }
    }

    #[test]
    fn every_named_class_has_a_family() {
        assert!(CLASSES.iter().all(|c| c.name.is_none() || c.family.is_some()));
        assert_eq!(CLASSES[4].name, Some("heavy metal"));
        assert_eq!(CLASSES[27].name, Some("drum and bass"));
        assert_eq!(CLASSES[21].name, Some("classical"));
    }

    #[test]
    fn shares_add_up_and_pick_the_strongest_family() {
        // Heavy metal and rock against a little electronic and some regional music.
        let g = genres(&[(4, 0.13), (3, 0.07), (23, 0.05), (40, 0.5)]);
        let shares = g.family_shares();
        assert!((shares.iter().sum::<f64>() - 1.0).abs() < 1e-9);
        let (family, share) = g.family();
        assert_eq!(family, Style::Rock);
        assert!((share - 0.8).abs() < 1e-6);
        assert_eq!(g.top_named(Style::Rock), Some(4));
    }

    #[test]
    fn hints_count_but_are_never_named() {
        let g = genres(&[(49, 0.2), (0, 0.05)]);
        assert_eq!(g.family().0, Style::Pop);
        assert_eq!(g.top_named(Style::Pop), Some(0));
    }

    #[test]
    fn too_short_or_silent_tracks_are_not_classified() {
        let m = model();
        let short = vec![0.1f32; 40_000];
        assert!(classify(&m, &short, &short, 44_100, -20.0).is_none());
        let long = vec![0.0f32; 441_000];
        assert!(classify(&m, &long, &long, 44_100, f64::NEG_INFINITY).is_none());
    }

    #[test]
    fn classifies_a_steady_electronic_beat_as_beat_driven() {
        // Kick on every beat at 128 BPM, offbeat hi-hat, a sustained synth chord.
        let rate = 44_100;
        let tau = 2.0 * std::f64::consts::PI;
        let beat = 60.0 / 128.0;
        let x: Vec<f32> = (0..rate as usize * 20)
            .map(|i| {
                let t = i as f64 / rate as f64;
                let b = t % beat;
                let kick = 0.7 * (-b * 18.0).exp() * (tau * (50.0 + 80.0 * (-b * 40.0).exp()) * t).sin();
                let hat_t = (t + beat / 2.0) % beat;
                let hat = 0.08 * (tau * 8000.0 * t).sin() * (tau * 9100.0 * t).sin() * (-hat_t * 80.0).exp();
                let chord = 0.06 * [220.0, 261.63, 329.63].iter().map(|f| 2.0 * ((f * t) % 1.0) - 1.0).sum::<f64>();
                (kick + hat + chord) as f32
            })
            .collect();
        let g = classify(&model(), &x, &x, rate, -12.0).expect("classified");
        assert_eq!(g.family().0, Style::Beat, "shares {:?}", g.family_shares());
    }
}
