//! JavaScript bindings.

use wasm_bindgen::prelude::*;

use crate::analysis::{self, Measurement};
use crate::chain::{self, MasterSettings};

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
}

/// The most render passes `master` makes.
#[wasm_bindgen]
pub fn max_passes() -> u32 {
    chain::MAX_PASSES as u32
}

/// Masters a stereo signal. `on_pass`, if given, is called with the pass
/// number (from 1, at most `max_passes()`) as each render pass starts.
#[wasm_bindgen]
pub fn master(
    left: &[f32],
    right: &[f32],
    sample_rate: u32,
    target_lufs: f64,
    ceiling_db: f64,
    on_pass: Option<js_sys::Function>,
) -> Result<MasterResult, JsError> {
    let mut s = MasterSettings { target_lufs, ..Default::default() };
    s.limiter.ceiling_db = ceiling_db;
    let mut report = |pass: usize| {
        if let Some(f) = &on_pass {
            let _ = f.call1(&JsValue::NULL, &JsValue::from(pass as u32));
        }
    };
    let m = chain::master_with_progress(left, right, sample_rate, s, &mut report).map_err(|e| JsError::new(&e))?;
    Ok(MasterResult {
        left: m.left,
        right: m.right,
        input: m.report.input.into(),
        output: m.report.output.into(),
        gain_db: m.report.gain_db,
        max_gain_reduction_db: m.report.max_gain_reduction_db,
    })
}
