//! JavaScript binding for loudness matching (see `level.rs`).

use wasm_bindgen::prelude::*;

use crate::level;
use crate::wasm::Analysis;

/// A track brought to a loudness target, with what was done to it.
#[wasm_bindgen]
pub struct LevelResult {
    left: Vec<f32>,
    right: Vec<f32>,
    #[wasm_bindgen(readonly)]
    pub input: Analysis,
    #[wasm_bindgen(readonly)]
    pub output: Analysis,
    #[wasm_bindgen(readonly)]
    pub gain_db: f64,
    #[wasm_bindgen(readonly)]
    pub limited_db: f64,
}

#[wasm_bindgen]
impl LevelResult {
    /// Copies the left channel into a new Float32Array.
    pub fn left(&self) -> Vec<f32> {
        self.left.clone()
    }
    /// Copies the right channel into a new Float32Array.
    pub fn right(&self) -> Vec<f32> {
        self.right.clone()
    }
}

/// Brings a track to `target_lufs` with gain, limiting true peaks to `ceiling_db` dBTP only where needed.
#[wasm_bindgen]
pub fn match_level(
    left: &[f32],
    right: &[f32],
    sample_rate: u32,
    target_lufs: f64,
    ceiling_db: f64,
) -> Result<LevelResult, JsError> {
    let m = level::match_loudness(left, right, sample_rate, target_lufs, ceiling_db).map_err(|e| JsError::new(&e))?;
    Ok(LevelResult {
        left: m.left,
        right: m.right,
        input: m.input.into(),
        output: m.output.into(),
        gain_db: m.gain_db,
        limited_db: m.limited_db,
    })
}
