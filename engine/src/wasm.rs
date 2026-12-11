//! JavaScript bindings.

use std::cell::RefCell;

use wasm_bindgen::prelude::*;

use crate::analysis::{self, Measurement};
use crate::chain::{self, MasterSettings, Reference};
use crate::compressor::Glue;
use crate::features;
use crate::genre::{self, Genres};
use crate::profile::{self, Style};
use crate::spectrum::BAND_CENTERS;
use crate::width::Width;
use crate::yamnet::Model;

#[wasm_bindgen]
#[derive(Clone, Copy)]
pub struct Analysis {
    pub integrated_lufs: f64,
    pub loudness_range_lu: f64,
    pub true_peak_dbtp: f64,
    pub sample_peak_dbfs: f64,
}

impl From<Measurement> for Analysis {
    fn from(m: Measurement) -> Self {
        Self {
            integrated_lufs: m.integrated_lufs,
            loudness_range_lu: m.loudness_range_lu,
            true_peak_dbtp: m.true_peak_dbtp,
            sample_peak_dbfs: m.sample_peak_dbfs,
        }
    }
}

#[wasm_bindgen]
pub fn analyze(left: &[f32], right: &[f32], sample_rate: u32) -> Result<Analysis, JsError> {
    analysis::measure(left, right, sample_rate).map(Into::into).map_err(|e| JsError::new(&e))
}

thread_local! {
    /// The genre classifier, once the page has fetched it.
    pub(crate) static GENRE_MODEL: RefCell<Option<Model>> = const { RefCell::new(None) };
}

/// Loads the genre classifier's weights (the file `scripts/yamnet/convert.py`
/// writes). Without it, styles come from the measured features alone.
#[wasm_bindgen]
pub fn load_genre_model(bytes: &[u8]) -> Result<(), JsError> {
    let model = Model::from_bytes(bytes).map_err(|e| JsError::new(&e))?;
    GENRE_MODEL.with(|m| *m.borrow_mut() = Some(model));
    Ok(())
}

/// Numbers per style in [`Listening::plans`]; `PLAN_FIELDS` in worker.ts.
const PLAN_FIELDS: usize = 7;

/// What auto mode heard in a mix, and the settings it suggests.
#[wasm_bindgen]
pub struct Listening {
    #[wasm_bindgen(readonly)]
    pub loudness: Analysis,
    /// Detected style: 0 acoustic, 1 pop, 2 rock, 3 beat-driven.
    #[wasm_bindgen(readonly)]
    pub style: u8,
    #[wasm_bindgen(readonly)]
    pub plr_db: f64,
    #[wasm_bindgen(readonly)]
    pub tilt_db_per_octave: f64,
    #[wasm_bindgen(readonly)]
    pub sub_db: f64,
    #[wasm_bindgen(readonly)]
    pub air_db: f64,
    #[wasm_bindgen(readonly)]
    pub pulse: f64,
    #[wasm_bindgen(readonly)]
    pub width_db: f64,
    #[wasm_bindgen(readonly)]
    pub bass_width_db: f64,
    /// Share of the genre evidence for the detected style, when the genre
    /// classifier picked it; NaN when the features did.
    #[wasm_bindgen(readonly)]
    pub genre_share: f64,
    genre: Option<String>,
    plans: Vec<f64>,
}

#[wasm_bindgen]
impl Listening {
    /// Suggested settings for each style, [`PLAN_FIELDS`] numbers per style
    /// (by style index): target LUFS, glue (0–2), mono bass Hz, multiband
    /// (0 or 1), width (0–2), and the low and high end of the style's usual
    /// tonal tilt in dB per octave.
    pub fn plans(&self) -> Vec<f64> {
        self.plans.clone()
    }

    /// The genre the mix sounds closest to ("heavy metal"), when the genre
    /// classifier picked the style and that genre has a name to show.
    pub fn genre(&self) -> Option<String> {
        self.genre.clone()
    }
}

/// The share and name to report, if the genres decided the style.
pub(crate) fn genre_verdict(genres: Option<&Genres>, style: Style) -> (f64, Option<String>) {
    match genres.map(|g| (g, g.family())) {
        Some((g, (family, share))) if family == style && share >= profile::GENRE_TRUST => {
            let name = g.top_named(family).and_then(|i| genre::CLASSES[i].name).map(String::from);
            (share, name)
        }
        _ => (f64::NAN, None),
    }
}

/// Listens to a mix: measures it, describes it and picks a style.
#[wasm_bindgen]
pub fn listen(left: &[f32], right: &[f32], sample_rate: u32) -> Result<Listening, JsError> {
    let f = features::features(left, right, sample_rate).map_err(|e| JsError::new(&e))?;
    if !f.loudness.integrated_lufs.is_finite() {
        return Err(JsError::new("the file is silent or too short to measure"));
    }
    let lufs = f.loudness.integrated_lufs;
    let genres = GENRE_MODEL
        .with(|m| m.borrow().as_ref().and_then(|model| genre::classify(model, left, right, sample_rate, lufs)));
    let style = profile::detect(&f, genres.as_ref());
    let (genre_share, genre) = genre_verdict(genres.as_ref(), style);
    let mut plans = Vec::with_capacity(4 * PLAN_FIELDS);
    for i in 0..4 {
        let style = Style::from_index(i);
        let p = profile::plan(style, &f);
        let (lo, hi) = style.tilt_range();
        let (glue, multiband, width) = (p.glue as u8 as f64, p.multiband as u8 as f64, p.width as u8 as f64);
        plans.extend([p.target_lufs, glue, p.mono_bass_hz, multiband, width, lo, hi]);
    }
    Ok(Listening {
        loudness: f.loudness.into(),
        style: style as u8,
        plr_db: f.plr_db,
        tilt_db_per_octave: f.tilt_db_per_octave,
        sub_db: f.sub_db,
        air_db: f.air_db,
        pulse: f.pulse,
        width_db: f.width_db,
        bass_width_db: f.bass_width_db,
        genre_share,
        genre,
        plans,
    })
}

#[wasm_bindgen]
pub struct MasterResult {
    left: Vec<f32>,
    right: Vec<f32>,
    #[wasm_bindgen(readonly)]
    pub input: Analysis,
    #[wasm_bindgen(readonly)]
    pub output: Analysis,
    #[wasm_bindgen(readonly)]
    pub gain_db: f64,
    #[wasm_bindgen(readonly)]
    pub max_gain_reduction_db: f64,
    /// Glue compression: average and largest gain reduction, in dB.
    #[wasm_bindgen(readonly)]
    pub glue_average_db: f64,
    #[wasm_bindgen(readonly)]
    pub glue_max_db: f64,
    /// The ratio glue compressed at, after intensity (0 when off).
    #[wasm_bindgen(readonly)]
    pub glue_ratio: f64,
    /// Mono low end: crossover in Hz (0 when off), and how wide the bass was
    /// before, as side-to-mid level below the crossover in dB.
    #[wasm_bindgen(readonly)]
    pub bass_crossover_hz: f64,
    #[wasm_bindgen(readonly)]
    pub bass_width_before_db: f64,
    eq_mid: Vec<f64>,
    eq_side: Vec<f64>,
    multiband: Vec<f64>,
    width: Vec<f64>,
}

#[wasm_bindgen]
impl MasterResult {
    /// Copies the left channel into a new Float32Array.
    pub fn left(&self) -> Vec<f32> {
        self.left.clone()
    }
    /// Copies the right channel into a new Float32Array.
    pub fn right(&self) -> Vec<f32> {
        self.right.clone()
    }
    /// EQ on the mid signal (tone matching or auto tone), dB per band of
    /// `eq_band_centers()`. Empty when the tone was left as is.
    pub fn eq_mid(&self) -> Vec<f64> {
        self.eq_mid.clone()
    }
    /// Tone-matching EQ on the side signal, as `eq_mid`.
    pub fn eq_side(&self) -> Vec<f64> {
        self.eq_side.clone()
    }
    /// Multiband compression's average and largest reduction in dB, for the
    /// lows, mids and highs in turn (6 numbers). Empty when it was off.
    pub fn multiband(&self) -> Vec<f64> {
        self.multiband.clone()
    }
    /// Stereo width: dB the side signal was raised, and side-to-mid level
    /// above 300 Hz before and after, in dB (3 numbers). Empty when off.
    pub fn width(&self) -> Vec<f64> {
        self.width.clone()
    }
}

/// Centre frequencies (Hz) of the bands the EQ curves are given in.
#[wasm_bindgen]
pub fn eq_band_centers() -> Vec<f64> {
    BAND_CENTERS.to_vec()
}

/// The most render passes `master` makes.
#[wasm_bindgen]
pub fn max_passes() -> u32 {
    chain::MAX_PASSES as u32
}

/// Masters a stereo signal. With a reference track (both channels given),
/// the mix's tonal balance is first moved toward it by `tone_strength`
/// (0–1). `glue` is 0 (off), 1 (gentle) or 2 (firm). Below `mono_bass_hz`
/// the master is made mono (0 = off); `multiband` turns on multiband
/// compression. Without a reference, `auto_tone` (a
/// style index, or -1 for off) corrects a tonal tilt unusual for that style.
/// `on_pass`, if given, is called with the pass number (from 1, at
/// most `max_passes()`) as each render pass starts.
#[wasm_bindgen]
#[allow(clippy::too_many_arguments)]
pub fn master(
    left: &[f32],
    right: &[f32],
    sample_rate: u32,
    target_lufs: f64,
    ceiling_db: f64,
    reference_left: Option<Vec<f32>>,
    reference_right: Option<Vec<f32>>,
    reference_rate: u32,
    tone_strength: f64,
    glue: u8,
    mono_bass_hz: f64,
    multiband: bool,
    auto_tone: i32,
    intensity: f64,
    width: u8,
    on_pass: Option<js_sys::Function>,
) -> Result<MasterResult, JsError> {
    let mut s = MasterSettings {
        target_lufs,
        tone_strength,
        glue: Glue::from_index(glue),
        mono_bass_hz: (mono_bass_hz > 0.0).then_some(mono_bass_hz),
        multiband,
        auto_tone: (auto_tone >= 0).then(|| Style::from_index(auto_tone as u8)),
        intensity,
        width: Width::from_index(width),
        ..Default::default()
    };
    s.limiter.ceiling_db = ceiling_db;
    let reference = match (&reference_left, &reference_right) {
        (Some(l), Some(r)) => Some(Reference { left: l, right: r, sample_rate: reference_rate }),
        _ => None,
    };
    let mut report = |pass: usize| {
        if let Some(f) = &on_pass {
            let _ = f.call1(&JsValue::NULL, &JsValue::from(pass as u32));
        }
    };
    let m = chain::master_with_progress(left, right, sample_rate, s, reference, &mut report)
        .map_err(|e| JsError::new(&e))?;
    Ok(MasterResult {
        left: m.left,
        right: m.right,
        input: m.report.input.into(),
        output: m.report.output.into(),
        gain_db: m.report.gain_db,
        max_gain_reduction_db: m.report.max_gain_reduction_db,
        glue_average_db: m.report.glue.average_db,
        glue_max_db: m.report.glue.max_db,
        glue_ratio: m.report.glue_ratio.unwrap_or(0.0),
        bass_crossover_hz: m.report.bass.map_or(0.0, |b| b.crossover_hz),
        bass_width_before_db: m.report.bass.map_or(f64::NEG_INFINITY, |b| b.width_before_db),
        eq_mid: m.report.eq.map(|c| c.mid.to_vec()).unwrap_or_default(),
        eq_side: m.report.eq.map(|c| c.side.to_vec()).unwrap_or_default(),
        multiband: m
            .report
            .multiband
            .map(|b| b.iter().flat_map(|r| [r.average_db, r.max_db]).collect())
            .unwrap_or_default(),
        width: m.report.width.map(|w| vec![w.applied_db, w.before_db, w.after_db]).unwrap_or_default(),
    })
}
