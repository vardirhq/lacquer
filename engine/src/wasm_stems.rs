//! JavaScript bindings for the stems model's spectrogram (see `stems.rs`).

use wasm_bindgen::prelude::*;

use crate::stems;

/// The model's spectrogram input for one stereo segment.
#[wasm_bindgen]
pub fn stems_spectrogram(left: &[f32], right: &[f32]) -> Result<Vec<f32>, JsError> {
    if left.len() != right.len() || left.is_empty() {
        return Err(JsError::new("Both channels need the same, non-zero length."));
    }
    Ok(stems::spectrogram(left, right))
}

/// Every source's audio for one segment: the model's time-branch output (`wave`, `[source][channel][sample]`) plus
/// the inverse of its spectrogram output (`spec`, `[source][channel × re/im][bin][frame]`).
#[wasm_bindgen]
pub fn stems_inverse(spec: &[f32], wave: &[f32], sources: usize) -> Result<Vec<f32>, JsError> {
    let len = wave.len() / sources.max(1) / 2;
    let per = 4 * stems::BINS * stems::frames(len);
    if sources == 0 || len == 0 || wave.len() != sources * 2 * len || spec.len() != sources * per {
        return Err(JsError::new("The spectrogram and the audio don't match."));
    }
    let mut out = wave.to_vec();
    for (s, chunk) in out.chunks_mut(2 * len).enumerate() {
        stems::add_inverse(&spec[s * per..(s + 1) * per], chunk);
    }
    Ok(out)
}
