//! The spectrogram going into the stems model (Demucs v4) and the inverse of
//! what comes out, framed exactly as Demucs frames them (`HTDemucs._spec` and
//! `_ispec`), so the exported network sees what it was trained on.
//!
//! One segment is a stereo stretch of `len` samples at 44.1 kHz. Its
//! spectrogram has [`BINS`] bins (the Nyquist bin dropped) and
//! `len / HOP` frames rounded up, laid out as
//! `[left re, left im, right re, right im][bin][frame]`. The model returns one
//! such spectrogram per source; [`add_inverse`] turns it back into audio.

use rustfft::{num_complex::Complex, FftPlanner};

/// FFT size and hop of Demucs v4.
pub const NFFT: usize = 4096;
pub const HOP: usize = NFFT / 4;
/// Bins kept: Demucs drops the Nyquist bin.
pub const BINS: usize = NFFT / 2;
/// Demucs mirrors this many extra samples onto each end of a segment, so its frames line up with the time branch.
const PAD: usize = HOP / 2 * 3;

/// Frames in a segment of `len` samples.
pub fn frames(len: usize) -> usize {
    len.div_ceil(HOP)
}

/// Periodic Hann window, as `torch.hann_window`.
fn hann() -> Vec<f32> {
    (0..NFFT).map(|n| 0.5 - 0.5 * (2.0 * std::f64::consts::PI * n as f64 / NFFT as f64).cos() as f32).collect()
}

/// `x` with `left` and `right` samples mirrored on (excluding the edge sample), as `F.pad(mode="reflect")`.
fn reflect(x: &[f32], left: usize, right: usize) -> Vec<f32> {
    let n = x.len() as isize;
    (-(left as isize)..n + right as isize)
        .map(|i| {
            let i = if i < 0 { -i } else { i };
            let i = if i >= n { 2 * (n - 1) - i } else { i };
            x[i.clamp(0, n - 1) as usize]
        })
        .collect()
}

/// One channel's spectrogram, written into `out` as re then im planes of `[bin][frame]`.
fn channel(x: &[f32], out: &mut [f32], fft: &dyn rustfft::Fft<f32>, window: &[f32]) {
    let le = frames(x.len());
    let padded = reflect(x, PAD, PAD + le * HOP - x.len());
    // torch.stft(center=True) mirrors another half FFT on each side.
    let centred = reflect(&padded, NFFT / 2, NFFT / 2);
    let scale = 1.0 / (NFFT as f32).sqrt();
    let plane = BINS * le;
    let mut buf = vec![Complex::new(0.0f32, 0.0); NFFT];
    for t in 0..le {
        // Demucs keeps frames 2 .. 2 + le of the le + 4 torch computes.
        let start = (t + 2) * HOP;
        for (n, b) in buf.iter_mut().enumerate() {
            *b = Complex::new(centred[start + n] * window[n], 0.0);
        }
        fft.process(&mut buf);
        for (k, v) in buf[..BINS].iter().enumerate() {
            out[k * le + t] = v.re * scale;
            out[plane + k * le + t] = v.im * scale;
        }
    }
}

/// The model's spectrogram input for one stereo segment (`left` and `right` the same length).
pub fn spectrogram(left: &[f32], right: &[f32]) -> Vec<f32> {
    let le = frames(left.len());
    let plane = BINS * le;
    let mut out = vec![0.0; 4 * plane];
    let fft = FftPlanner::<f32>::new().plan_fft_forward(NFFT);
    let window = hann();
    let (l, r) = out.split_at_mut(2 * plane);
    channel(left, l, fft.as_ref(), &window);
    channel(right, r, fft.as_ref(), &window);
    out
}

/// Adds the inverse of one channel's spectrogram (re and im planes of `[bin][frame]`) to `out`.
fn add_channel(re: &[f32], im: &[f32], out: &mut [f32], ifft: &dyn rustfft::Fft<f32>, window: &[f32]) {
    let len = out.len();
    let le = frames(len);
    // Demucs adds two empty frames on each side and inverts le + 4 frames; frame f starts at f * HOP - NFFT / 2.
    let total = (le + 3) * HOP + NFFT;
    let mut sum = vec![0.0f32; total];
    let mut energy = vec![0.0f32; total];
    let scale = (NFFT as f32).sqrt() / NFFT as f32;
    let mut buf = vec![Complex::new(0.0f32, 0.0); NFFT];
    for f in 0..le + 4 {
        let start = f * HOP;
        for (n, w) in window.iter().enumerate() {
            energy[start + n] += w * w;
        }
        let Some(t) = f.checked_sub(2).filter(|&t| t < le) else { continue };
        buf.fill(Complex::new(0.0, 0.0));
        for k in 0..BINS {
            buf[k] = Complex::new(re[k * le + t], im[k * le + t]);
            if k > 0 {
                buf[NFFT - k] = buf[k].conj();
            }
        }
        ifft.process(&mut buf);
        for (n, w) in window.iter().enumerate() {
            sum[start + n] += buf[n].re * scale * w;
        }
    }
    // Skip torch's half-FFT centring, then Demucs's own padding.
    let first = NFFT / 2 + PAD;
    for (i, o) in out.iter_mut().enumerate() {
        let j = first + i;
        if energy[j] > 1e-11 {
            *o += sum[j] / energy[j];
        }
    }
}

/// Adds the audio of one source's spectrogram (as [`spectrogram`] lays it out) to `out`, its two channels back to back.
pub fn add_inverse(spec: &[f32], out: &mut [f32]) {
    let len = out.len() / 2;
    let plane = BINS * frames(len);
    let ifft = FftPlanner::<f32>::new().plan_fft_inverse(NFFT);
    let window = hann();
    let (left, right) = out.split_at_mut(len);
    add_channel(&spec[..plane], &spec[plane..2 * plane], left, ifft.as_ref(), &window);
    add_channel(&spec[2 * plane..3 * plane], &spec[3 * plane..], right, ifft.as_ref(), &window);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_signals::sine;

    const SR: u32 = 44_100;

    fn faded(mut x: Vec<f32>) -> Vec<f32> {
        let n = x.len();
        let fade = 2048;
        for i in 0..fade {
            let g = i as f32 / fade as f32;
            x[i] *= g;
            x[n - 1 - i] *= g;
        }
        x
    }

    #[test]
    fn frames_round_up() {
        assert_eq!(frames(343_980), 336);
        assert_eq!(frames(1024), 1);
        assert_eq!(frames(1025), 2);
    }

    #[test]
    fn inverse_restores_the_signal() {
        let left = faded(sine(440.0, 0.5, SR, 1.0));
        let right = faded(sine(3000.0, 0.3, SR, 1.0));
        let spec = spectrogram(&left, &right);
        assert_eq!(spec.len(), 4 * BINS * frames(left.len()));
        let mut out = vec![0.0; 2 * left.len()];
        add_inverse(&spec, &mut out);
        // Demucs drops the two outer frames on each side, so the first and last 1.5k samples come only partly back
        // (the model's time branch covers them); measure inside.
        let n = left.len();
        let inside = |x: &[f32], y: &[f32]| (4096..n - 4096).map(|i| (x[i] - y[i]).abs()).fold(0.0f32, f32::max);
        let err = inside(&left, &out[..n]).max(inside(&right, &out[n..]));
        assert!(err < 1e-4, "largest error {err}");
    }

    #[test]
    fn inverse_adds_to_what_is_there() {
        let x = faded(sine(1000.0, 0.25, SR, 0.5));
        let spec = spectrogram(&x, &x);
        let mut out = vec![1.0; 2 * x.len()];
        add_inverse(&spec, &mut out);
        let mid = x.len() / 2;
        assert!((out[mid] - 1.0 - x[mid]).abs() < 1e-4);
    }

    #[test]
    fn a_sine_lands_in_its_bin_at_the_normalised_level() {
        // Bin 100 is exactly 100 * 44100 / 4096 Hz. A sine of amplitude A peaks at A * sqrt(NFFT) / 4.
        let freq = 100.0 * SR as f32 / NFFT as f32;
        let x = sine(freq, 0.5, SR, 1.0);
        let spec = spectrogram(&x, &x);
        let le = frames(x.len());
        let t = le / 2;
        let mag = |k: usize| spec[k * le + t].hypot(spec[BINS * le + k * le + t]);
        let peak = (0..BINS).max_by(|&a, &b| mag(a).total_cmp(&mag(b))).unwrap();
        assert_eq!(peak, 100);
        let expected = 0.5 * (NFFT as f32).sqrt() / 4.0;
        assert!((mag(100) - expected).abs() / expected < 0.01, "{} vs {expected}", mag(100));
    }
}
