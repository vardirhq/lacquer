//! Master render bindings for the audio worker.
use crate::chain::{self, MasterSettings, Reference};
use crate::character::Character;
use crate::compressor::Glue;
use crate::profile::{nominal, Style};
use crate::spectrum::BAND_CENTERS;
use crate::wasm::Analysis;
use crate::width::Width;
use wasm_bindgen::prelude::*;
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
    pub dynamic_mid_db: f32,
    #[wasm_bindgen(readonly)]
    pub dynamic_side_db: f32,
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
/// compression. Zero target selects adaptive loudness. Without a reference,
/// auto tone uses the supplied style.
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
    auto_tone: bool,
    style: u8,
    character: u8,
    dynamic_eq: bool,
    saturation: bool,
    intensity: f64,
    width: u8,
    on_pass: Option<js_sys::Function>,
) -> Result<MasterResult, JsError> {
    let style = Style::from_index(style);
    let adaptive = target_lufs == 0.0;
    let mut s = MasterSettings {
        target_lufs: if adaptive { nominal(style) } else { target_lufs },
        character: Character::from_index(character),
        adaptive,
        dynamic_eq,
        saturation,
        tone_strength,
        glue: Glue::from_index(glue),
        mono_bass_hz: (mono_bass_hz > 0.0).then_some(mono_bass_hz),
        multiband,
        auto_tone: auto_tone.then_some(style),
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
        dynamic_mid_db: m.report.dynamic_db[0],
        dynamic_side_db: m.report.dynamic_db[1],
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
