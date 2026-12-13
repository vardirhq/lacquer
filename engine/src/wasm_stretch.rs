//! JavaScript binding for Studio's time-stretch and pitch-shift (see `stretch.rs`).

use wasm_bindgen::prelude::*;

use crate::stretch::{self, MAX_RATIO, MIN_RATIO};

/// `left` and `right` played at `speed` and shifted by `semitones`, as one array: the left channel, then the right.
#[wasm_bindgen]
pub fn stretch_clip(
    left: &[f32],
    right: &[f32],
    sample_rate: f32,
    speed: f64,
    semitones: f64,
) -> Result<Vec<f32>, JsError> {
    let pitch = 2f64.powf(semitones / 12.0);
    let ok = |r: f64| (MIN_RATIO..=MAX_RATIO).contains(&r);
    if !ok(speed) || !ok(pitch) || !ok(pitch / speed) {
        return Err(JsError::new("Speed and pitch must each stay within a factor of 4."));
    }
    if left.len() != right.len() || !(8_000.0..=384_000.0).contains(&sample_rate) {
        return Err(JsError::new("Both channels need the same length, at a sample rate the Studio plays."));
    }
    let (mut l, r) = stretch::shift(left, right, sample_rate, speed, semitones);
    l.extend_from_slice(&r);
    Ok(l)
}
