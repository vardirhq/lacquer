//! JavaScript binding for Convert's FLAC encoder (see `flac.rs`).

use wasm_bindgen::prelude::*;

use crate::flac;

/// A FLAC file of integer samples at `bits` (16 or 24) bits. Give an empty `right` for mono.
#[wasm_bindgen]
pub fn flac_encode(left: &[i32], right: &[i32], sample_rate: u32, bits: u32) -> Result<Vec<u8>, JsError> {
    if bits != 16 && bits != 24 {
        return Err(JsError::new("FLAC is written at 16 or 24 bits."));
    }
    if !right.is_empty() && right.len() != left.len() {
        return Err(JsError::new("Both channels need the same length."));
    }
    if !(1..=655_350).contains(&sample_rate) {
        return Err(JsError::new("That sample rate can't be stored in FLAC."));
    }
    let channels: Vec<&[i32]> = if right.is_empty() { vec![left] } else { vec![left, right] };
    Ok(flac::encode(&channels, sample_rate, bits))
}
