//! The mastering chain: tone (matching a reference, or the automatic EQ),
//! mono low end, stereo width, multiband compression, glue compression, then
//! gain to a loudness target and the true-peak limiter.

use crate::analysis::{from_db, measure, to_db, Measurement};
use crate::auto_tone;
use crate::character::Character;
use crate::compressor::{self, compress, Glue, GlueReport};
use crate::eq::{self, Curve};
use crate::limiter::{limit, LimiterSettings};
use crate::multiband::{self, MultibandReport};
use crate::profile::Style;
use crate::spectrum;
use crate::stereo::{mono_low_end, BassReport};
use crate::width::{widen, Width, WidthReport};

#[derive(Debug, Clone, Copy)]
pub struct MasterSettings {
    /// Integrated loudness target in LUFS (-14 suits most streaming services).
    pub target_lufs: f64,
    pub character: Character,
    pub adaptive: bool,
    pub dynamic_eq: bool,
    pub saturation: bool,
    pub limiter: LimiterSettings,
    /// How strongly to match a reference's tonal balance (0–1).
    pub tone_strength: f64,
    pub glue: Glue,
    /// Make everything below this frequency mono. `None` leaves the bass as is.
    pub mono_bass_hz: Option<f64>,
    /// Widen the stereo image above the low end, within a safe limit.
    pub width: Width,
    /// Tame each band's loudest moments (lows, mids, highs) on its own.
    pub multiband: bool,
    /// Without a reference: correct the mix's tonal tilt if it is far from
    /// what is usual for this style. `None` leaves the tone as is.
    pub auto_tone: Option<Style>,
    /// How hard the EQ and the compressors work: 1 as designed, 0 not at
    /// all, up to [`MAX_INTENSITY`]. Loudness, ceiling and mono bass are
    /// separate choices and don't change with it.
    pub intensity: f64,
}

/// The most intensity can be turned up: half as much again as designed.
pub const MAX_INTENSITY: f64 = 1.5;

/// A finished track whose tonal balance the mix should move toward.
#[derive(Clone, Copy)]
pub struct Reference<'a> {
    pub left: &'a [f32],
    pub right: &'a [f32],
    pub sample_rate: u32,
}

impl Default for MasterSettings {
    fn default() -> Self {
        Self {
            target_lufs: -14.0,
            character: Character::Balanced,
            adaptive: false,
            dynamic_eq: false,
            saturation: false,
            limiter: LimiterSettings::default(),
            tone_strength: 1.0,
            glue: Glue::Gentle,
            mono_bass_hz: Some(120.0),
            width: Width::AsMixed,
            multiband: true,
            auto_tone: None,
            intensity: 1.0,
        }
    }
}

/// What the chain did, for display to the user.
#[derive(Debug, Clone, Copy)]
pub struct Report {
    pub input: Measurement,
    pub dynamic_db: [f32; 2],
    pub output: Measurement,
    pub gain_db: f64,
    pub max_gain_reduction_db: f64,
    /// The EQ applied: tone matching to a reference, or the automatic EQ.
    pub eq: Option<Curve>,
    pub glue: GlueReport,
    /// The ratio glue compressed at, after intensity; `None` when off.
    pub glue_ratio: Option<f64>,
    /// Mono low end, if it was on.
    pub bass: Option<BassReport>,
    /// Stereo widening, if it was on.
    pub width: Option<WidthReport>,
    /// Multiband compression, if it was on.
    pub multiband: Option<MultibandReport>,
}

pub struct Mastered {
    pub left: Vec<f32>,
    pub right: Vec<f32>,
    pub report: Report,
}

/// Limiting lowers loudness and the limiter's true-peak control has a small
/// margin, so the chain renders, measures and corrects over a few passes.
pub const MAX_PASSES: usize = 6;
/// How close to the loudness target is close enough, in LU.
const LOUDNESS_TOLERANCE: f64 = 0.1;

pub fn master(left: &[f32], right: &[f32], sample_rate: u32, s: MasterSettings) -> Result<Mastered, String> {
    master_with_progress(left, right, sample_rate, s, None, &mut |_| {})
}

/// Like [`master`], with an optional tone reference, calling `on_pass` with
/// the pass number (from 1) as each render pass starts, so a UI can show
/// progress.
pub fn master_with_progress(
    left: &[f32],
    right: &[f32],
    sample_rate: u32,
    s: MasterSettings,
    reference: Option<Reference>,
    on_pass: &mut dyn FnMut(usize),
) -> Result<Mastered, String> {
    let input = measure(left, right, sample_rate)?;
    if !input.integrated_lufs.is_finite() {
        return Err("the file is silent or too short to measure".into());
    }
    let depth = (s.intensity * s.character.depth()).clamp(0.0, MAX_INTENSITY);
    let s = MasterSettings { intensity: depth, ..s };
    let (mut left, mut right, eq) = tone(left, right, sample_rate, &s, reference)?;
    let bass = s.mono_bass_hz.map(|hz| mono_low_end(&mut left, &mut right, sample_rate, hz));
    let width = widen(&mut left, &mut right, sample_rate, s.width);
    let dynamic_db =
        if s.dynamic_eq { crate::dynamic_eq::process(&mut left, &mut right, sample_rate, depth) } else { [0.0; 2] };
    let multiband = s.multiband.then(|| multiband::compress(&mut left, &mut right, sample_rate, s.intensity));
    // Glue's threshold follows the track's own levels, so it runs once,
    // before the gain and limiting passes.
    let glue = compress(&mut left, &mut right, sample_rate, s.glue, s.intensity, s.character.attack_scale());
    if s.saturation {
        crate::character::saturate(&mut left, &mut right, sample_rate, depth);
    }
    let r = match loudness_passes(&left, &right, sample_rate, &s, on_pass)? {
        Some(r) => r,
        None => gain_cut(&left, &right, sample_rate, s.limiter.ceiling_db)?,
    };
    Ok(Mastered {
        report: Report {
            input,
            dynamic_db,
            output: r.output,
            gain_db: r.gain_db,
            max_gain_reduction_db: r.gain_reduction_db,
            eq,
            glue,
            glue_ratio: compressor::ratio(s.glue, s.intensity),
            bass,
            width,
            multiband,
        },
        left: r.left,
        right: r.right,
    })
}

type Toned = (Vec<f32>, Vec<f32>, Option<Curve>);

/// The tone stage: matching to a reference if one is given, otherwise the
/// automatic EQ if it is on. Returns the EQ curve it used.
fn tone(
    left: &[f32],
    right: &[f32],
    sample_rate: u32,
    s: &MasterSettings,
    reference: Option<Reference>,
) -> Result<Toned, String> {
    let curve = match (reference, s.auto_tone) {
        (Some(r), _) if s.tone_strength * s.intensity > 0.0 => {
            if measure(r.left, r.right, r.sample_rate)?.integrated_lufs.is_infinite() {
                return Err("the reference track is silent".into());
            }
            let mix = spectrum::balance(left, right, sample_rate);
            let strength = s.tone_strength * s.intensity;
            Some(eq::match_curve(&mix, &spectrum::balance(r.left, r.right, r.sample_rate), strength))
        }
        (None, Some(style)) => {
            Some(auto_tone::curve(style, &spectrum::balance(left, right, sample_rate)).scaled(s.intensity))
        }
        _ => None,
    };
    Ok(match curve {
        Some(c) if c.mid.iter().chain(&c.side).any(|g| *g != 0.0) => {
            let (l, r) = eq::apply(left, right, sample_rate, &c);
            (l, r, curve)
        }
        _ => (left.to_vec(), right.to_vec(), curve),
    })
}

/// One rendered candidate from the gain and limiting passes.
pub(crate) struct Rendered {
    pub left: Vec<f32>,
    pub right: Vec<f32>,
    pub output: Measurement,
    pub gain_db: f64,
    pub gain_reduction_db: f64,
}

/// Applies gain toward the target and limits, measuring after each pass and
/// correcting the gain and the limiter's internal ceiling. Returns the last
/// pass whose true peak respects the ceiling.
pub(crate) fn loudness_passes(
    left: &[f32],
    right: &[f32],
    sample_rate: u32,
    s: &MasterSettings,
    on_pass: &mut dyn FnMut(usize),
) -> Result<Option<Rendered>, String> {
    let ceiling = s.limiter.ceiling_db;
    let input = measure(left, right, sample_rate)?;
    let (target, budget) =
        if s.adaptive { s.character.delivery(s.target_lufs) } else { (s.target_lufs, f64::INFINITY) };
    let mut max_gain = ceiling + budget - input.true_peak_dbtp;
    let mut gain_db = (target - input.integrated_lufs).min(max_gain);
    let mut limiter_ceiling = ceiling;
    let mut best = None;
    for pass in 1..=MAX_PASSES {
        on_pass(pass);
        let g = from_db(gain_db) as f32;
        let mut l: Vec<f32> = left.iter().map(|x| x * g).collect();
        let mut r: Vec<f32> = right.iter().map(|x| x * g).collect();
        let gain_reduction_db =
            limit(&mut l, &mut r, sample_rate, LimiterSettings { ceiling_db: limiter_ceiling, ..s.limiter });
        let output = measure(&l, &r, sample_rate)?;
        let loudness_error = target - output.integrated_lufs;
        let peak_excess = output.true_peak_dbtp - ceiling;
        if gain_reduction_db > budget {
            // The oversampled limiter and the verification meter can disagree slightly.
            max_gain = gain_db - (gain_reduction_db - budget) - 0.01;
        } else if peak_excess <= 0.0 {
            // Keep it, in case the loudness target can't be reached exactly.
            best = Some(Rendered { left: l, right: r, output, gain_db, gain_reduction_db });
            if loudness_error.abs() < LOUDNESS_TOLERANCE || (gain_db >= max_gain && loudness_error > 0.0) {
                break;
            }
        } else {
            // Overshoot by a little more than measured, to converge quickly.
            limiter_ceiling -= peak_excess + 0.02;
        }
        gain_db = (gain_db + loudness_error).min(max_gain);
    }
    Ok(best)
}

/// Fallback if no pass met the ceiling (practically unreachable): a plain
/// gain cut below the ceiling.
pub(crate) fn gain_cut(left: &[f32], right: &[f32], sample_rate: u32, ceiling: f64) -> Result<Rendered, String> {
    let peak = measure(left, right, sample_rate)?.true_peak_dbtp;
    let cut = from_db((ceiling - peak).min(0.0) - 0.1) as f32;
    let l: Vec<f32> = left.iter().map(|x| x * cut).collect();
    let r: Vec<f32> = right.iter().map(|x| x * cut).collect();
    let output = measure(&l, &r, sample_rate)?;
    Ok(Rendered { left: l, right: r, output, gain_db: to_db(cut as f64), gain_reduction_db: 0.0 })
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
        assert!(m.report.output.true_peak_dbtp <= -1.0, "{:?}", m.report);
    }

    /// The case that failed in the browser test: 44.1 kHz audio with
    /// square-edged transients, whose true peaks sit well above the samples.
    #[test]
    fn transients_stay_under_the_true_peak_ceiling() {
        let sr = 44_100;
        let n = sr as usize * 8;
        let noise_l = noise(n, 0.03, 3);
        let noise_r = noise(n, 0.03, 4);
        let make = |nz: &[f32]| -> Vec<f32> {
            (0..n)
                .map(|i| {
                    if i % 11_025 < 50 {
                        0.9
                    } else {
                        nz[i] + 0.1 * (2.0 * std::f32::consts::PI * 110.0 * i as f32 / sr as f32).sin()
                    }
                })
                .collect()
        };
        let (l, r) = (make(&noise_l), make(&noise_r));
        for ceiling in [-1.0, -0.3, -2.0] {
            let mut s = MasterSettings::default();
            s.limiter.ceiling_db = ceiling;
            let m = master(&l, &r, sr, s).unwrap();
            assert!(m.report.output.true_peak_dbtp <= ceiling, "ceiling {ceiling}: {:?}", m.report);
            assert!((m.report.output.integrated_lufs - -14.0).abs() < 0.3, "{:?}", m.report);
        }
    }

    #[test]
    fn reports_each_pass() {
        let l = noise(48_000 * 3, 0.05, 5);
        let mut passes = Vec::new();
        master_with_progress(&l, &l, 48_000, MasterSettings::default(), None, &mut |p| passes.push(p)).unwrap();
        assert!(!passes.is_empty() && passes.len() <= MAX_PASSES);
        assert_eq!(passes, (1..=passes.len()).collect::<Vec<_>>());
    }

    #[test]
    fn reference_moves_tone_and_still_meets_targets() {
        let sr = 48_000;
        let bright = noise(sr as usize * 6, 0.2, 2);
        let mut y = 0.0f32;
        let dark: Vec<f32> = noise(sr as usize * 6, 0.2, 3)
            .iter()
            .map(|&v| {
                y += 0.15 * (v - y);
                y
            })
            .collect();
        let reference = Reference { left: &bright, right: &bright, sample_rate: sr };
        let m =
            master_with_progress(&dark, &dark, sr, MasterSettings::default(), Some(reference), &mut |_| {}).unwrap();
        let curve = m.report.eq.expect("an EQ curve");
        assert!(curve.mid[26] > curve.mid[11], "8 kHz boosted relative to 250 Hz: {:?}", curve.mid);
        assert!((m.report.output.integrated_lufs - -14.0).abs() < 0.3, "{:?}", m.report);
        assert!(m.report.output.true_peak_dbtp <= -1.0, "{:?}", m.report);
        // No reference, no EQ.
        assert!(master(&dark, &dark, sr, MasterSettings::default()).unwrap().report.eq.is_none());
    }

    #[test]
    fn silent_reference_is_an_error() {
        let l = noise(48_000 * 2, 0.1, 1);
        let silent = vec![0.0f32; 48_000 * 2];
        let r = Reference { left: &silent, right: &silent, sample_rate: 48_000 };
        assert!(master_with_progress(&l, &l, 48_000, MasterSettings::default(), Some(r), &mut |_| {}).is_err());
    }

    #[test]
    fn glue_setting_controls_compression() {
        // Loud and quiet halves, so there is something to even out.
        let sr = 48_000;
        let mut l = noise(sr as usize * 3, 0.02, 6);
        l.extend(noise(sr as usize * 3, 0.2, 7));
        let run = |glue| {
            let s = MasterSettings { glue, ..Default::default() };
            master(&l, &l, sr, s).unwrap().report
        };
        let (off, gentle, firm) = (run(Glue::Off), run(Glue::Gentle), run(Glue::Firm));
        assert_eq!(off.glue, GlueReport::default());
        assert!(gentle.glue.max_db > 0.3 && firm.glue.max_db > gentle.glue.max_db, "{gentle:?} {firm:?}");
        for r in [off, gentle, firm] {
            assert!((r.output.integrated_lufs - -14.0).abs() < 0.3, "{r:?}");
            assert!(r.output.true_peak_dbtp <= -1.0, "{r:?}");
        }
        // Compression narrows the loudness range.
        assert!(firm.output.loudness_range_lu < off.output.loudness_range_lu, "{off:?} {firm:?}");
    }

    #[test]
    fn mono_bass_setting_narrows_only_the_low_end() {
        let sr = 48_000;
        let n = sr as usize * 4;
        // Wide bass (uncorrelated noise, low-passed) on top of a mono mix.
        let lp = |x: Vec<f32>| {
            let mut y = 0.0f32;
            x.into_iter()
                .map(|v| {
                    y += 0.01 * (v - y);
                    y * 4.0
                })
                .collect::<Vec<_>>()
        };
        let (bl, br) = (lp(noise(n, 0.3, 11)), lp(noise(n, 0.3, 12)));
        let mid = noise(n, 0.05, 13);
        let l: Vec<f32> = mid.iter().zip(&bl).map(|(m, b)| m + b).collect();
        let r: Vec<f32> = mid.iter().zip(&br).map(|(m, b)| m + b).collect();
        let on = master(&l, &r, sr, MasterSettings::default()).unwrap().report;
        let off = master(&l, &r, sr, MasterSettings { mono_bass_hz: None, ..Default::default() }).unwrap().report;
        let bass = on.bass.expect("bass report");
        assert_eq!(bass.crossover_hz, 120.0);
        assert!(bass.width_before_db > -6.0, "{bass:?}");
        assert!(off.bass.is_none());
        assert!((on.output.integrated_lufs - -14.0).abs() < 0.3 && on.output.true_peak_dbtp <= -1.0, "{on:?}");
    }

    #[test]
    fn auto_tone_brightens_a_dull_mix() {
        let sr = 48_000;
        // Noise through two one-pole low-passes: very dark.
        let dark: Vec<f32> = {
            let (mut a, mut b) = (0.0f32, 0.0f32);
            noise(sr as usize * 4, 0.5, 21)
                .into_iter()
                .map(|v| {
                    a += 0.08 * (v - a);
                    b += 0.08 * (a - b);
                    b * 3.0
                })
                .collect()
        };
        let tilt_of = |l: &[f32]| crate::features::tilt(&spectrum::balance(l, l, sr).mid);
        let before = tilt_of(&dark);
        let m =
            master(&dark, &dark, sr, MasterSettings { auto_tone: Some(Style::Rock), ..Default::default() }).unwrap();
        let eq = m.report.eq.expect("auto EQ reported");
        assert!(eq.mid[27] > 2.0, "{:?}", eq.mid);
        assert!(tilt_of(&m.left) > before + 0.5, "{before} -> {}", tilt_of(&m.left));
        assert!((m.report.output.integrated_lufs - -14.0).abs() < 0.3 && m.report.output.true_peak_dbtp <= -1.0);

        // Without auto tone, no EQ.
        assert!(master(&dark, &dark, sr, MasterSettings::default()).unwrap().report.eq.is_none());
    }

    #[test]
    fn multiband_setting_is_reported_and_meets_targets() {
        let sr = 48_000;
        let mut l = noise(sr as usize * 3, 0.05, 31);
        l.extend(noise(sr as usize, 0.3, 32));
        let on = master(&l, &l, sr, MasterSettings::default()).unwrap().report;
        let off = master(&l, &l, sr, MasterSettings { multiband: false, ..Default::default() }).unwrap().report;
        assert!(off.multiband.is_none());
        let bands = on.multiband.expect("multiband report");
        assert!(bands.iter().any(|b| b.max_db > 0.5), "{bands:?}");
        for r in [on, off] {
            assert!((r.output.integrated_lufs - -14.0).abs() < 0.3 && r.output.true_peak_dbtp <= -1.0, "{r:?}");
        }
    }

    #[test]
    fn silence_is_an_error() {
        let s = vec![0.0f32; 48_000];
        assert!(master(&s, &s, 48_000, MasterSettings::default()).is_err());
    }

    #[test]
    fn intensity_scales_eq_and_compression_but_not_loudness() {
        let sr = 48_000;
        // Dark, with loud and quiet halves: something for the EQ and both
        // compressors to do.
        let (mut a, mut b) = (0.0f32, 0.0f32);
        let mut x = noise(sr as usize * 3, 0.1, 41);
        x.extend(noise(sr as usize * 3, 0.8, 42));
        let dark: Vec<f32> = x
            .into_iter()
            .map(|v| {
                a += 0.08 * (v - a);
                b += 0.08 * (a - b);
                b * 2.0
            })
            .collect();
        let run = |intensity| {
            let s = MasterSettings { auto_tone: Some(Style::Rock), intensity, ..Default::default() };
            master(&dark, &dark, sr, s).unwrap().report
        };
        let (none, half, full) = (run(0.0), run(0.5), run(1.0));
        let top = |r: &Report| r.eq.map_or(0.0, |c| c.mid[27]);
        assert_eq!(top(&none), 0.0);
        assert!((top(&half) - top(&full) / 2.0).abs() < 1e-9 && top(&full) > 1.0, "{} {}", top(&half), top(&full));
        assert_eq!(none.glue, GlueReport::default());
        assert!(half.glue.max_db < full.glue.max_db, "{:?} {:?}", half.glue, full.glue);
        // Gentle is 2:1; at half intensity its slope halves, to 4:3.
        assert_eq!(full.glue_ratio, Some(2.0));
        assert!((half.glue_ratio.unwrap() - 4.0 / 3.0).abs() < 1e-9);
        for r in [none, half, full, run(MAX_INTENSITY), run(9.0)] {
            assert!((r.output.integrated_lufs - -14.0).abs() < 0.3 && r.output.true_peak_dbtp <= -1.0, "{r:?}");
        }
    }

    #[test]
    fn width_setting_widens_and_still_meets_targets() {
        let sr = 48_000;
        let n = sr as usize * 4;
        let centre = noise(n, 0.1, 51);
        let (a, b) = (noise(n, 0.03, 52), noise(n, 0.03, 53));
        let l: Vec<f32> = centre.iter().zip(&a).map(|(c, x)| c + x).collect();
        let r: Vec<f32> = centre.iter().zip(&b).map(|(c, x)| c + x).collect();
        let run = |width| master(&l, &r, sr, MasterSettings { width, ..Default::default() }).unwrap().report;
        let (off, wider) = (run(Width::AsMixed), run(Width::Wider));
        assert!(off.width.is_none());
        let w = wider.width.expect("width report");
        assert!((w.applied_db - 2.0).abs() < 1e-9 && w.after_db > w.before_db, "{w:?}");
        for r in [off, wider] {
            assert!((r.output.integrated_lufs - -14.0).abs() < 0.3 && r.output.true_peak_dbtp <= -1.0, "{r:?}");
        }
    }
}
