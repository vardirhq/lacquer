//! Lacquer's audio engine. Pure Rust, compiled to WebAssembly for the browser.

#![warn(clippy::too_many_lines)]

pub mod analysis;
pub mod auto_tone;
pub mod beats;
pub mod chain;
pub mod character;
pub mod compressor;
pub mod dynamic_eq;
pub mod dynamics;
pub mod eq;
pub mod features;
pub mod filters;
pub mod flac;
pub mod flac_bits;
pub mod genre;
pub mod inspect;
pub mod level;
pub mod limiter;
pub mod melspec;
pub mod multiband;
pub mod oversample;
pub mod profile;
pub mod resample;
pub mod spectrum;
pub mod stems;
pub mod stereo;
pub mod stretch;
pub mod targets;
pub mod vocals;
pub(crate) mod wasm;
mod wasm_convert;
mod wasm_inspect;
mod wasm_level;
mod wasm_render;
mod wasm_stems;
mod wasm_stretch;
pub mod width;
pub mod yamnet;

#[cfg(test)]
pub(crate) mod test_signals {
    pub fn sine(freq: f32, amp: f32, sr: u32, seconds: f32) -> Vec<f32> {
        let n = (sr as f32 * seconds) as usize;
        (0..n).map(|i| amp * (2.0 * std::f32::consts::PI * freq * i as f32 / sr as f32).sin()).collect()
    }

    /// Deterministic white noise (xorshift) so tests are repeatable.
    pub fn noise(n: usize, amp: f32, seed: u32) -> Vec<f32> {
        let mut x = seed.wrapping_mul(2_654_435_761).max(1);
        (0..n)
            .map(|_| {
                x ^= x << 13;
                x ^= x >> 17;
                x ^= x << 5;
                amp * ((x as f32 / u32::MAX as f32) * 2.0 - 1.0)
            })
            .collect()
    }
}
