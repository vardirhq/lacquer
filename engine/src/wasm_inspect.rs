//! JavaScript bindings for the Analyzer page.

use wasm_bindgen::prelude::*;

use crate::eq::levelled;
use crate::genre;
use crate::inspect::{genre_tone, inspect};
use crate::profile;
use crate::spectrum::BANDS;
use crate::targets::BY_STYLE;
use crate::wasm::{genre_verdict, Analysis, GENRE_MODEL};

/// What the Analyzer shows about a track, and the genre it is compared with.
#[wasm_bindgen]
pub struct Inspected {
    #[wasm_bindgen(readonly)]
    pub loudness: Analysis,
    #[wasm_bindgen(readonly)]
    pub plr_db: f64,
    #[wasm_bindgen(readonly)]
    pub crest_db: f64,
    #[wasm_bindgen(readonly)]
    pub width_db: f64,
    #[wasm_bindgen(readonly)]
    pub bass_width_db: f64,
    #[wasm_bindgen(readonly)]
    pub mono_loss_db: f64,
    #[wasm_bindgen(readonly)]
    pub correlation: f64,
    #[wasm_bindgen(readonly)]
    pub clipped_runs: u32,
    #[wasm_bindgen(readonly)]
    pub tempo_bpm: f64,
    #[wasm_bindgen(readonly)]
    pub pulse: f64,
    /// Detected style: 0 acoustic, 1 pop, 2 rock, 3 beat-driven.
    #[wasm_bindgen(readonly)]
    pub style: u8,
    genre: Option<String>,
    mid: Vec<f64>,
    side: Vec<f64>,
}

#[wasm_bindgen]
impl Inspected {
    /// The genre the track sounds closest to, when the classifier is sure.
    pub fn genre(&self) -> Option<String> {
        self.genre.clone()
    }

    /// The mid signal's 1/3-octave levels, levelled like the genre's curve.
    pub fn mid(&self) -> Vec<f64> {
        self.mid.clone()
    }

    /// Side level relative to the mid per 1/3-octave band, in dB.
    pub fn side(&self) -> Vec<f64> {
        self.side.clone()
    }
}

/// What released music in each style measures like, for the Analyzer to
/// compare with: [`STYLE_FIELDS`] numbers per style, by style index. The
/// number of releases measured; the 10th, 50th and 90th percentiles of
/// loudness (LUFS), peak-to-loudness ratio and width (dB); then the tonal
/// balance, levelled like [`Inspected::mid`]: every band's median, every
/// band's 25th percentile, every band's 75th.
#[wasm_bindgen]
pub fn style_ranges() -> Vec<f64> {
    let mut out = Vec::with_capacity(4 * STYLE_FIELDS);
    for (i, curve) in BY_STYLE.iter().enumerate() {
        let t = genre_tone(profile::Style::from_index(i as u8));
        out.push(curve.tracks as f64);
        out.extend(curve.lufs.iter().chain(&curve.plr).chain(&curve.width));
        out.extend(t.median.iter().chain(&t.p25).chain(&t.p75));
    }
    out
}

/// Numbers per style in [`style_ranges`]; `STYLE_FIELDS` in inspect-worker.ts.
const STYLE_FIELDS: usize = 1 + 9 + 3 * BANDS;

/// Measures everything the Analyzer shows.
#[wasm_bindgen(js_name = inspect)]
pub fn inspect_track(left: &[f32], right: &[f32], sample_rate: u32) -> Result<Inspected, JsError> {
    let m = inspect(left, right, sample_rate).map_err(|e| JsError::new(&e))?;
    let f = &m.features;
    let lufs = f.loudness.integrated_lufs;
    if !lufs.is_finite() {
        return Err(JsError::new("the file is silent or too short to measure"));
    }
    let genres = GENRE_MODEL
        .with(|g| g.borrow().as_ref().and_then(|model| genre::classify(model, left, right, sample_rate, lufs)));
    let style = profile::detect(f, genres.as_ref());
    let (_, genre) = genre_verdict(genres.as_ref(), style);
    Ok(Inspected {
        loudness: f.loudness.into(),
        plr_db: f.plr_db,
        crest_db: m.crest_db,
        width_db: f.width_db,
        bass_width_db: f.bass_width_db,
        mono_loss_db: m.mono_loss_db,
        correlation: m.correlation,
        clipped_runs: m.clipped_runs as u32,
        tempo_bpm: f.tempo_bpm,
        pulse: f.pulse,
        style: style as u8,
        genre,
        mid: levelled(&f.mid_bands).to_vec(),
        side: m.side_bands.to_vec(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn style_ranges_hold_every_style_in_order() {
        let r = style_ranges();
        assert_eq!(r.len(), 4 * STYLE_FIELDS);
        for (i, curve) in BY_STYLE.iter().enumerate() {
            let s = &r[i * STYLE_FIELDS..];
            assert_eq!(s[0], curve.tracks as f64);
            assert_eq!(s[1..4], curve.lufs);
            assert_eq!(s[7..10], curve.width);
        }
    }
}
