//! Auto tone: an EQ that moves a mix part of the way toward the tonal
//! balance of released music in its genre family. The targets come from the
//! genre survey (`targets.rs`, measured on thousands of releases).
//!
//! It aims at the broad shape only: both curves are levelled and smoothed
//! (`eq::smooth`), and each band's move shrinks where releases in
//! the genre disagree, because there the genre has no one sound to aim for.

use crate::eq::{level_difference, smooth, Curve};
use crate::profile::Style;
use crate::spectrum::{Balance, Bands, BAND_CENTERS};
use crate::targets::BY_STYLE;

/// Share of the distance to the genre's median balance the EQ covers. With
/// `SMOOTHING`, it moves a typical released track by 1 to 1.5 dB per band
/// (tuned on the 7,962 survey clips): clearly audible, but the mix keeps its
/// own character.
pub const AMOUNT: f64 = 0.4;
/// Smoothing passes (see `eq::smooth`): eight keep shapes about two
/// octaves wide, as mastering EQ is, rather than one genre's average detail.
const SMOOTHING: usize = 8;
/// Bands where the middle half of releases lie within this many dB of each
/// other get the full `AMOUNT`; a band twice as spread gets half. Releases
/// agree within about 6 dB through the midrange; acoustic music's low end
/// spreads over 20 dB.
const AGREED_SPREAD_DB: f64 = 6.0;
/// Most auto tone moves any band, in dB.
pub const MAX_DB: f64 = 3.0;
/// Bands below this are only ever cut: a boost would add rumble.
const NO_BOOST_BELOW_HZ: f64 = 40.0;
/// Bands above this are left alone: the survey's MP3s are cut off there.
const TOP_HZ: f64 = 16_000.0;
/// A low band this far short of the genre is missing, not quiet (a solo
/// voice or guitar has no deep bass to bring up), so it isn't boosted.
const ABSENT_DB: f64 = 18.0;
/// Up to here, a missing band is left alone. Higher up, a large shortfall is
/// a dull mix, and is brightened.
const LOW_END_HZ: f64 = 200.0;

/// The EQ that moves `mix` toward the median balance of `style` releases.
pub fn curve(style: Style, mix: &Balance) -> Curve {
    let target = BY_STYLE[style as usize];
    let raw = level_difference(&mix.mid, &target.median);
    // A missing low band counts as matching, so its shortfall doesn't spread
    // into the neighbouring bands when smoothed.
    let absent = |b: usize| BAND_CENTERS[b] <= LOW_END_HZ && raw[b] > ABSENT_DB;
    let diff = smooth(std::array::from_fn(|b| if absent(b) { 0.0 } else { raw[b] }), SMOOTHING);
    let mid: Bands = std::array::from_fn(|b| {
        let f = BAND_CENTERS[b];
        if f > TOP_HZ || absent(b) {
            return 0.0;
        }
        let trust = (AGREED_SPREAD_DB / (target.p75[b] - target.p25[b])).min(1.0);
        let g = (diff[b] * AMOUNT * trust).clamp(-MAX_DB, MAX_DB);
        if f < NO_BOOST_BELOW_HZ {
            g.min(0.0)
        } else {
            g
        }
    });
    // The side gets the same EQ, so the stereo image keeps its balance.
    Curve { mid, side: mid }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn balance_of(mid: Bands) -> Balance {
        Balance { mid, side: mid.map(|v| v - 10.0) }
    }

    fn bands_moved(c: &Curve, db: f64) -> usize {
        c.mid.iter().filter(|g| g.abs() >= db).count()
    }

    fn band(hz: f64) -> usize {
        BAND_CENTERS.iter().position(|f| *f == hz).unwrap()
    }

    #[test]
    fn a_mix_shaped_like_its_genre_is_left_alone() {
        for style in [Style::Acoustic, Style::Pop, Style::Rock, Style::Beat] {
            let c = curve(style, &balance_of(BY_STYLE[style as usize].median));
            assert!(c.mid.iter().all(|g| g.abs() < 0.01), "{style:?}: {:?}", c.mid);
        }
    }

    #[test]
    fn moves_part_way_toward_the_genre_where_releases_agree() {
        // 4 dB too much over two octaves around 2 kHz, a midrange region
        // where acoustic releases agree within 6 dB.
        let mut mid = BY_STYLE[Style::Acoustic as usize].median;
        for g in &mut mid[band(1000.0)..=band(4000.0)] {
            *g += 4.0;
        }
        let c = curve(Style::Acoustic, &balance_of(mid));
        let centre = c.mid[band(2000.0)];
        assert!((-1.8..-1.0).contains(&centre), "about AMOUNT of 4 dB: {:?}", c.mid);
        assert!(c.mid[band(125.0)].abs() < 0.3, "far bands barely move: {:?}", c.mid);
        assert_eq!(c.side, c.mid);
    }

    #[test]
    fn a_narrow_bump_is_mostly_left_alone() {
        // One genre's average detail is not a target: a bump a third of an
        // octave wide moves far less than a broad one.
        let mut mid = BY_STYLE[Style::Acoustic as usize].median;
        mid[band(2000.0)] += 4.0;
        let c = curve(Style::Acoustic, &balance_of(mid));
        assert!(c.mid.iter().all(|g| g.abs() < 0.6), "{:?}", c.mid);
    }

    #[test]
    fn moves_less_where_releases_disagree() {
        // The same 4 dB excess at 63 Hz, where acoustic releases spread over
        // 20 dB, moves far less than in the midrange.
        let mut mid = BY_STYLE[Style::Acoustic as usize].median;
        for hz in [50.0, 63.0, 80.0] {
            mid[band(hz)] += 4.0;
        }
        let c = curve(Style::Acoustic, &balance_of(mid));
        assert!((-0.8..-0.2).contains(&c.mid[band(63.0)]), "{:?}", c.mid);
    }

    #[test]
    fn leaves_missing_bass_alone_and_stays_within_its_limits() {
        // A thin solo recording: nothing below 160 Hz, and very dark.
        let mut mid = BY_STYLE[Style::Acoustic as usize].median;
        for (b, f) in BAND_CENTERS.iter().enumerate() {
            if *f < 160.0 {
                mid[b] -= 30.0;
            }
            if *f > 2000.0 {
                mid[b] -= 15.0;
            }
        }
        let c = curve(Style::Acoustic, &balance_of(mid));
        assert!(c.mid.iter().all(|g| g.abs() <= MAX_DB), "{:?}", c.mid);
        assert!(c.mid[band(31.5)] <= 0.0 && c.mid[band(20_000.0)] == 0.0, "{:?}", c.mid);
        // The missing low end is not boosted; the dull treble is.
        assert!(c.mid[band(63.0)] == 0.0 && c.mid[band(100.0)] == 0.0, "{:?}", c.mid);
        assert!(c.mid[band(6300.0)] > 2.0, "{:?}", c.mid);
        assert!(bands_moved(&c, 1.0) >= 5);
    }
}
