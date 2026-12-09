//! JavaScript bindings.

use wasm_bindgen::prelude::*;

use crate::analysis::{self, Measurement};
use crate::chain::{self, MasterSettings, Reference};
use crate::compressor::Glue;
use crate::spectrum::BAND_CENTERS;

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
    /// Mono low end: crossover in Hz (0 when off), and how wide the bass was
    /// before, as side-to-mid level below the crossover in dB.
    #[wasm_bindgen(readonly)]
    pub bass_crossover_hz: f64,
    #[wasm_bindgen(readonly)]
    pub bass_width_before_db: f64,
    eq_mid: Vec<f64>,
    eq_side: Vec<f64>,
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
    /// Tone-matching EQ on the mid signal, dB per band of `eq_band_centers()`.
    /// Empty when no reference was used.
    pub fn eq_mid(&self) -> Vec<f64> {
        self.eq_mid.clone()
    }
    /// Tone-matching EQ on the side signal, as `eq_mid`.
    pub fn eq_side(&self) -> Vec<f64> {
        self.eq_side.clone()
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
/// the master is made mono (0 = off). `on_pass`, if given, is called with the pass number (from 1, at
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
    on_pass: Option<js_sys::Function>,
) -> Result<MasterResult, JsError> {
    let mut s = MasterSettings { target_lufs, tone_strength, glue: Glue::from_index(glue), mono_bass_hz: (mono_bass_hz > 0.0).then_some(mono_bass_hz), ..Default::default() };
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
    let m = chain::master_with_progress(left, right, sample_rate, s, reference, &mut report).map_err(|e| JsError::new(&e))?;
    Ok(MasterResult {
        left: m.left,
        right: m.right,
        input: m.report.input.into(),
        output: m.report.output.into(),
        gain_db: m.report.gain_db,
        max_gain_reduction_db: m.report.max_gain_reduction_db,
        glue_average_db: m.report.glue.average_db,
        glue_max_db: m.report.glue.max_db,
        bass_crossover_hz: m.report.bass.map_or(0.0, |b| b.crossover_hz),
        bass_width_before_db: m.report.bass.map_or(f64::NEG_INFINITY, |b| b.width_before_db),
        eq_mid: m.report.eq.map(|c| c.mid.to_vec()).unwrap_or_default(),
        eq_side: m.report.eq.map(|c| c.side.to_vec()).unwrap_or_default(),
    })
}
