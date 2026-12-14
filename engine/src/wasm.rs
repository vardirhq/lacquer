//! JavaScript bindings.

use std::cell::RefCell;

use wasm_bindgen::prelude::*;

use crate::analysis::{self, Measurement};
use crate::features;
use crate::genre::{self, Genres};
use crate::profile::{self, Style};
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
