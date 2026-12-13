//! JavaScript bindings for the stems: the models' spectrograms (see `stems.rs` and `vocals.rs`), resampling, and the
//! beat grid.

use wasm_bindgen::prelude::*;

use crate::beats;
use crate::resample::Resampler;
use crate::stems;
use crate::vocals;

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

/// The vocals model's input for one stereo segment.
#[wasm_bindgen]
pub fn vocals_spectrogram(left: &[f32], right: &[f32]) -> Result<Vec<f32>, JsError> {
    if left.len() != right.len() || left.is_empty() {
        return Err(JsError::new("Both channels need the same, non-zero length."));
    }
    Ok(vocals::spectrogram(left, right))
}

/// A segment's vocals (`len` samples per channel, left then right), from its spectrogram and the model's mask.
#[wasm_bindgen]
pub fn vocals_audio(spec: &[f32], mask: &[f32], freq_indices: &[u32], len: usize) -> Result<Vec<f32>, JsError> {
    let frames = vocals::frames(len);
    let rows = 2 * vocals::BINS as u32;
    if spec.len() != 4 * vocals::BINS * frames
        || mask.len() != freq_indices.len() * frames * 2
        || freq_indices.iter().any(|&i| i >= rows)
    {
        return Err(JsError::new("The spectrogram, the mask and the bands don't match."));
    }
    Ok(vocals::inverse(&vocals::apply_mask(spec, mask, freq_indices), len))
}

/// `x`, sampled at `in_rate`, at `out_rate` instead, through the fine resampler. The same length in time.
#[wasm_bindgen]
pub fn stems_resample(x: &[f32], in_rate: u32, out_rate: u32) -> Result<Vec<f32>, JsError> {
    if in_rate == 0 || out_rate == 0 {
        return Err(JsError::new("Sample rates must be above zero."));
    }
    if in_rate == out_rate {
        return Ok(x.to_vec());
    }
    Ok(Resampler::fine(in_rate, out_rate).channel(x))
}

/// The song's beat grid as `[bpm, first bar start in seconds, steadiness 0–1]`, or empty if it has no steady beat.
#[wasm_bindgen]
pub fn stems_grid(mono: &[f32], sample_rate: u32, beats_per_bar: usize) -> Vec<f64> {
    beats::grid(mono, sample_rate, beats_per_bar).map_or_else(Vec::new, |g| vec![g.bpm, g.downbeat_s, g.steadiness])
}
