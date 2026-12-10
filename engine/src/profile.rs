//! Auto mode's decisions: which broad style a mix belongs to, the settings
//! that suit it, and the automatic EQ.

use crate::compressor::Glue;
use crate::eq::Curve;
use crate::features::Features;
use crate::genre::Genres;
use crate::spectrum::{BANDS, BAND_CENTERS};
use crate::width::Width;

/// Broad families of music, which differ in the settings that suit them.
/// Lacquer places a mix in one from its genres (see `genre.rs`) or, when
/// those are unclear, from its measured features.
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

/// Share of the genre evidence the leading family needs before Lacquer
/// trusts the genre classifier over the rules in [`detect_by_features`]. On 58
/// tagged tracks, the classifier's picks above this share were right 75% of
/// the time, and the rules 48% on the same tracks.
pub const GENRE_TRUST: f64 = 0.5;

/// Picks the family a mix most likely belongs to: from its genres when the
/// classifier is clear about them, otherwise from the measured features.
pub fn detect(f: &Features, genres: Option<&Genres>) -> Style {
    match genres.map(Genres::family) {
        Some((family, share)) if share >= GENRE_TRUST => family,
        _ => detect_by_features(f),
    }
}

/// The family from dynamics, tone and beat strength alone.
pub fn detect_by_features(f: &Features) -> Style {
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
    pub multiband: bool,
    pub width: Width,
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
    // Acoustic recordings keep each instrument's natural dynamics.
    let multiband = style != Style::Acoustic;
    // Width is a taste choice with no measured "usual" range yet, so auto
    // mode keeps the mix's own image and leaves widening to the listener.
    let width = Width::AsMixed;
    Plan { style, target_lufs, glue, mono_bass_hz, multiband, width }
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
    use crate::analysis::Measurement;

    fn with(pulse: f64, sub: f64, air: f64, tilt: f64, plr: f64, lra: f64) -> Features {
        let loudness = Measurement {
            integrated_lufs: -14.0,
            loudness_range_lu: lra,
            true_peak_dbtp: -14.0 + plr,
            sample_peak_dbfs: -14.0 + plr,
        };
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
        assert_eq!(detect(&with(0.75, -10.0, -20.0, -2.0, 11.0, 5.0), None), Style::Beat);
        // Dense, bright, no steady pulse.
        assert_eq!(detect(&with(0.2, -18.0, -15.0, -1.2, 8.5, 2.0), None), Style::Rock);
        // Quiet, wide-ranging, no beat.
        assert_eq!(detect(&with(0.2, -30.0, -30.0, -4.5, 16.0, 12.0), None), Style::Acoustic);
        // None of the above.
        assert_eq!(detect(&with(0.3, -25.0, -30.0, -3.5, 12.0, 6.0), None), Style::Pop);
    }

    fn genres(pairs: &[(usize, f32)]) -> Genres {
        let mut scores = [0.0; crate::yamnet::GENRE_COUNT];
        for &(i, s) in pairs {
            scores[i] = s;
        }
        Genres { scores }
    }

    #[test]
    fn clear_genres_outrank_the_features() {
        // Metal has a strong pulse, so the features alone call it beat-driven.
        let metal_features = with(0.75, -10.0, -20.0, -2.0, 11.0, 5.0);
        let metal = genres(&[(4, 0.13), (3, 0.07), (23, 0.02)]);
        assert_eq!(detect(&metal_features, Some(&metal)), Style::Rock);
        // An unclear verdict (no family above half) leaves it to the features.
        let unsure = genres(&[(4, 0.03), (23, 0.03), (19, 0.03)]);
        assert_eq!(detect(&metal_features, Some(&unsure)), Style::Beat);
    }

    #[test]
    fn plans_suit_the_style() {
        let dynamic = with(0.2, -30.0, -30.0, -4.5, 16.0, 12.0);
        let p = plan(Style::Acoustic, &dynamic);
        assert_eq!((p.target_lufs, p.glue, p.mono_bass_hz, p.multiband), (-16.0, Glue::Off, 80.0, false));
        let p = plan(Style::Beat, &with(0.75, -10.0, -20.0, -2.0, 11.0, 5.0));
        assert_eq!((p.target_lufs, p.glue, p.mono_bass_hz, p.multiband), (-11.0, Glue::Gentle, 120.0, true));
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
}
