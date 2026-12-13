//! The spectrogram going into the vocals model (Mel-Band RoFormer) and the
//! inverse of its result, framed exactly as `torch.stft` and `torch.istft`
//! frame them with the model's settings (a 2048-point FFT every 441 samples,
//! periodic Hann window, centred with mirrored ends, not normalised), so the
//! exported network sees what it was trained on.
//!
//! A segment's spectrogram is laid out as `[left re, left im, right re,
//! right im][bin][frame]`, with [`BINS`] bins and `len / HOP + 1` frames. The
//! network returns a complex mask for each of its bands' frequencies (bands
//! overlap, so a frequency can have several); [`apply_mask`] averages them per
//! frequency, as the model does, and multiplies the song's spectrogram by it.

use rustfft::{num_complex::Complex, FftPlanner};

pub const NFFT: usize = 2048;
pub const HOP: usize = 441;
pub const BINS: usize = NFFT / 2 + 1;

/// Frames in a segment of `len` samples (`torch.stft` with `center=True`).
pub fn frames(len: usize) -> usize {
    len / HOP + 1
}

/// Periodic Hann window, as `torch.hann_window`.
fn hann() -> Vec<f32> {
    (0..NFFT).map(|n| (0.5 - 0.5 * (2.0 * std::f64::consts::PI * n as f64 / NFFT as f64).cos()) as f32).collect()
}

/// Sample `i` of `x` with its ends mirrored (excluding the edge sample), as `torch.stft`'s reflect padding.
fn mirrored(x: &[f32], i: isize) -> f32 {
    let n = x.len() as isize;
    let i = if i < 0 { -i } else { i };
    let i = if i >= n { 2 * (n - 1) - i } else { i };
    x[i.clamp(0, n - 1) as usize]
}

/// One channel's spectrogram, written into `out` as re then im planes of `[bin][frame]`.
fn channel(x: &[f32], out: &mut [f32], fft: &dyn rustfft::Fft<f32>, window: &[f32]) {
    let le = frames(x.len());
    let plane = BINS * le;
    let mut buf = vec![Complex::new(0.0f32, 0.0); NFFT];
    for t in 0..le {
        let start = (t * HOP) as isize - (NFFT / 2) as isize;
        for (n, b) in buf.iter_mut().enumerate() {
            *b = Complex::new(mirrored(x, start + n as isize) * window[n], 0.0);
        }
        fft.process(&mut buf);
        for (k, v) in buf[..BINS].iter().enumerate() {
            out[k * le + t] = v.re;
            out[plane + k * le + t] = v.im;
        }
    }
}

/// The model's input for one stereo segment (`left` and `right` the same length).
pub fn spectrogram(left: &[f32], right: &[f32]) -> Vec<f32> {
    let plane = BINS * frames(left.len());
    let mut out = vec![0.0; 4 * plane];
    let fft = FftPlanner::<f32>::new().plan_fft_forward(NFFT);
    let window = hann();
    let (l, r) = out.split_at_mut(2 * plane);
    channel(left, l, fft.as_ref(), &window);
    channel(right, r, fft.as_ref(), &window);
    out
}

/// `spec` times the network's mask. `mask` is `[index][frame][re, im]` for each entry of `freq_indices`, which
/// name a row of the model's interleaved layout (`bin * 2 + channel`); where bands overlap, their masks are averaged.
pub fn apply_mask(spec: &[f32], mask: &[f32], freq_indices: &[u32]) -> Vec<f32> {
    let le = spec.len() / (4 * BINS);
    let plane = BINS * le;
    let mut sum = vec![Complex::new(0.0f32, 0.0); 2 * BINS * le];
    let mut count = vec![0u32; 2 * BINS];
    for (j, &row) in freq_indices.iter().enumerate() {
        count[row as usize] += 1;
        let at = row as usize * le;
        for t in 0..le {
            let m = (j * le + t) * 2;
            sum[at + t] += Complex::new(mask[m], mask[m + 1]);
        }
    }
    let mut out = vec![0.0; spec.len()];
    for row in 0..2 * BINS {
        let (k, c) = (row / 2, row % 2);
        let n = count[row].max(1) as f32;
        for t in 0..le {
            let (re, im) = (c * 2 * plane + k * le + t, c * 2 * plane + plane + k * le + t);
            let v = Complex::new(spec[re], spec[im]) * (sum[row * le + t] / n);
            out[re] = v.re;
            out[im] = v.im;
        }
    }
    out
}

/// One channel's audio from re and im planes of `[bin][frame]`, `len` samples long (`torch.istft`, `center=True`).
fn inverse_channel(re: &[f32], im: &[f32], len: usize, ifft: &dyn rustfft::Fft<f32>, window: &[f32]) -> Vec<f32> {
    let le = frames(len);
    let total = (le - 1) * HOP + NFFT;
    let mut sum = vec![0.0f32; total];
    let mut energy = vec![0.0f32; total];
    let mut buf = vec![Complex::new(0.0f32, 0.0); NFFT];
    for t in 0..le {
        for k in 0..BINS {
            buf[k] = Complex::new(re[k * le + t], im[k * le + t]);
            if k > 0 && k < NFFT / 2 {
                buf[NFFT - k] = buf[k].conj();
            }
        }
        ifft.process(&mut buf);
        let start = t * HOP;
        for (n, w) in window.iter().enumerate() {
            sum[start + n] += buf[n].re / NFFT as f32 * w;
            energy[start + n] += w * w;
        }
    }
    (0..len)
        .map(|i| {
            let j = i + NFFT / 2;
            if energy[j] > 1e-11 {
                sum[j] / energy[j]
            } else {
                0.0
            }
        })
        .collect()
}

/// A stereo segment of `len` samples from its spectrogram, the left channel then the right.
pub fn inverse(spec: &[f32], len: usize) -> Vec<f32> {
    let plane = BINS * frames(len);
    let ifft = FftPlanner::<f32>::new().plan_fft_inverse(NFFT);
    let window = hann();
    let mut out = inverse_channel(&spec[..plane], &spec[plane..2 * plane], len, ifft.as_ref(), &window);
    out.extend(inverse_channel(&spec[2 * plane..3 * plane], &spec[3 * plane..], len, ifft.as_ref(), &window));
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_signals::{noise, sine};

    #[test]
    fn inverse_restores_the_signal() {
        let left = noise(44_100, 0.3, 1);
        let right = sine(997.0, 0.5, 44_100, 1.0);
        let out = inverse(&spectrogram(&left, &right), left.len());
        let err = left.iter().chain(&right).zip(&out).map(|(a, b)| (a - b).abs()).fold(0.0f32, f32::max);
        assert!(err < 1e-4, "largest error {err}");
    }

    #[test]
    fn a_sine_lands_in_its_bin_unnormalised() {
        // Bin 100 is 100 * 44100 / 2048 Hz; a sine of amplitude A peaks at A * NFFT / 4 through a Hann window.
        let x = sine(100.0 * 44_100.0 / NFFT as f32, 0.5, 44_100, 1.0);
        let spec = spectrogram(&x, &x);
        let le = frames(x.len());
        let t = le / 2;
        let mag = |k: usize| spec[k * le + t].hypot(spec[BINS * le + k * le + t]);
        let peak = (0..BINS).max_by(|&a, &b| mag(a).total_cmp(&mag(b))).unwrap();
        assert_eq!(peak, 100);
        assert!((mag(100) / (0.5 * NFFT as f32 / 4.0) - 1.0).abs() < 0.01, "{}", mag(100));
    }

    #[test]
    fn masks_of_overlapping_bands_are_averaged() {
        let x = sine(1000.0, 0.5, 44_100, 0.1);
        let spec = spectrogram(&x, &x);
        let le = frames(x.len());
        // Every row once with a mask of 1, and row 0 (bin 0, left) a second time with 0: it averages to 0.5.
        let mut indices: Vec<u32> = (0..2 * BINS as u32).collect();
        indices.push(0);
        let mut mask = vec![0.0; indices.len() * le * 2];
        for j in 0..2 * BINS {
            for t in 0..le {
                mask[(j * le + t) * 2] = 1.0;
            }
        }
        let out = apply_mask(&spec, &mask, &indices);
        let right_plane = 2 * BINS * le;
        assert_eq!(out[right_plane + 50 * le + 3], spec[right_plane + 50 * le + 3]);
        assert!((out[3] - 0.5 * spec[3]).abs() < 1e-6);
    }
}
