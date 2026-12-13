//! Time-stretching and pitch-shifting, for Studio's clips: a stereo phase
//! vocoder with identity phase locking (Laroche and Dolson) and a phase reset
//! on drum hits. Both channels share one phase evolution, worked out on their
//! sum, so the stereo image holds still. It runs in two bands: a long frame
//! below LOW_BAND_HZ, fine enough in frequency for bass notes, and a short one
//! above, sharp enough in time for drum hits. Pitch is shifted by stretching, then
//! resampling with the fine resampler back to the asked-for length.

use std::f32::consts::PI;
use std::sync::Arc;

use rustfft::{num_complex::Complex, Fft, FftPlanner};

use crate::resample::Resampler;

/// Frame lengths at 48 kHz, scaled with the rate: 85 ms in the low band, 21 ms in the high one.
const LONG: usize = 4096;
const SHORT: usize = 1024;
/// Frames overlap fourfold, as in Laroche and Dolson's phase locking.
const OVERLAP: usize = 4;
/// The bands cross over smoothly between these frequencies, in Hz.
const LOW_BAND_HZ: f32 = 250.0;
const HIGH_BAND_HZ: f32 = 500.0;
/// The rate the frame lengths are set for.
const BASE_RATE: f32 = 48_000.0;
/// A spectral peak is the loudest bin within this many bins either side.
const PEAK_REACH: usize = 2;
/// A frame starts a hit, and its phases are reset, when at least this share of its magnitude is new since the last
/// frame and the share is TRANSIENT_RISE times the recent average. Steady notes give a share near 0.
const HIT_SHARE: f32 = 0.15;
const TRANSIENT_RISE: f32 = 2.0;
/// How quickly the average flux follows, per frame.
const FLUX_FOLLOW: f32 = 0.05;
/// Ratios this close to 1 are left alone.
const UNITY: f64 = 1e-4;
/// The resampler's rates are whole numbers: the pitch ratio is expressed against this one.
const PITCH_BASE: u32 = 1 << 15;
/// Speeds and pitch ratios outside these are refused.
pub const MIN_RATIO: f64 = 0.25;
pub const MAX_RATIO: f64 = 4.0;

/// Wraps a phase into −π..π.
fn princarg(x: f32) -> f32 {
    x - 2.0 * PI * ((x + PI) / (2.0 * PI)).floor()
}

/// The bins in lo..hi louder than every bin within PEAK_REACH of them.
fn peaks(mag: &[f32], lo: usize, hi: usize) -> Vec<usize> {
    (lo..hi)
        .filter(|&k| {
            let (a, b) = (k.saturating_sub(PEAK_REACH).max(lo), (k + PEAK_REACH).min(hi - 1));
            mag[k] > 0.0 && (a..=b).all(|j| j == k || mag[k] >= mag[j])
        })
        .collect()
}

/// One band's running state: the FFTs, the window, and what the last frame heard and did.
struct Vocoder {
    size: usize,
    hop: usize,
    /// How much of each bin this band keeps, 0–1, and the bins it keeps any of: lo..hi.
    keep: Vec<f32>,
    lo: usize,
    hi: usize,
    forward: Arc<dyn Fft<f32>>,
    inverse: Arc<dyn Fft<f32>>,
    window: Vec<f32>,
    /// The channels' sum per bin in the last frame, and the angle each bin was turned by.
    last_sum: Vec<Complex<f32>>,
    last_turn: Vec<f32>,
    last_mag: Vec<f32>,
    flux_avg: f32,
    armed: bool,
    first: bool,
}

impl Vocoder {
    fn new(size: usize, keep: Vec<f32>) -> Self {
        let mut planner = FftPlanner::new();
        let window = (0..size).map(|i| 0.5 - 0.5 * (2.0 * PI * i as f32 / size as f32).cos()).collect();
        let bins = size / 2 + 1;
        let lo = keep.iter().position(|&k| k > 0.0).unwrap_or(bins);
        let hi = keep.iter().rposition(|&k| k > 0.0).map_or(lo, |k| k + 1);
        Self {
            size,
            hop: size / OVERLAP,
            keep,
            lo,
            hi,
            forward: planner.plan_fft_forward(size),
            inverse: planner.plan_fft_inverse(size),
            window,
            last_sum: vec![Complex::new(0.0, 0.0); bins],
            last_turn: vec![0.0; bins],
            last_mag: vec![0.0; bins],
            flux_avg: 0.0,
            armed: true,
            first: true,
        }
    }

    /// Whether this frame starts a hit: a large share of its magnitude is new, well above the recent average.
    fn hit(&mut self, mag: &[f32]) -> bool {
        let rise: f32 = mag.iter().zip(&self.last_mag).map(|(m, l)| (m - l).max(0.0)).sum();
        let flux = rise / mag.iter().sum::<f32>().max(1e-9);
        let hit = self.armed && flux > HIT_SHARE && flux > TRANSIENT_RISE * self.flux_avg;
        self.armed = if hit { false } else { self.armed || flux < self.flux_avg };
        self.flux_avg += FLUX_FOLLOW * (flux - self.flux_avg);
        self.last_mag.copy_from_slice(mag);
        hit
    }

    /// The angle to turn each bin by, `hop_in` input samples after the last frame. Each peak's phase moves on at
    /// its own frequency for the output's hop; the bins around it turn with it, keeping their phase relative to it
    /// as it was heard. On a hit, nothing turns, so the hit comes out as it went in.
    fn turns(&mut self, sum: &[Complex<f32>], mag: &[f32], hop_in: usize) -> Vec<f32> {
        let reset = self.hit(mag) | self.first;
        self.first = false;
        let mut turn = vec![0.0; mag.len()];
        let peaks = if reset { Vec::new() } else { peaks(mag, self.lo, self.hi) };
        if !peaks.is_empty() {
            let ratio = self.hop as f32 / hop_in as f32;
            let angles: Vec<f32> = peaks
                .iter()
                .map(|&k| {
                    let (now, before) = (sum[k].arg(), self.last_sum[k].arg());
                    let expected = 2.0 * PI * k as f32 * hop_in as f32 / self.size as f32;
                    let heard = expected + princarg(now - before - expected);
                    princarg(before + self.last_turn[k] + heard * ratio - now)
                })
                .collect();
            let mut p = 0;
            for (k, t) in turn.iter_mut().enumerate().take(self.hi).skip(self.lo) {
                // Each bin goes with the nearer of the peaks around it.
                while p + 1 < peaks.len() && peaks[p + 1].abs_diff(k) < peaks[p].abs_diff(k) {
                    p += 1;
                }
                *t = angles[p];
            }
        }
        self.last_sum.copy_from_slice(sum);
        self.last_turn.copy_from_slice(&turn);
        turn
    }

    /// Both channels' windowed spectrum around `centre`, in one FFT: left in the real part, right in the imaginary.
    fn spectrum(&self, left: &[f32], right: &[f32], centre: i64) -> Vec<Complex<f32>> {
        let start = centre - self.size as i64 / 2;
        // A negative index wraps to a huge one, which `get` reads as silence.
        let at = |x: &[f32], i: usize| x.get((start + i as i64) as usize).copied().unwrap_or(0.0);
        let mut z: Vec<Complex<f32>> =
            (0..self.size).map(|i| Complex::new(at(left, i), at(right, i)) * self.window[i]).collect();
        self.forward.process(&mut z);
        z
    }

    /// One frame: reads both channels around `centre` and adds the stretched frame into `out`.
    fn frame(&mut self, left: &[f32], right: &[f32], centre: i64, hop_in: usize, out: &mut [Complex<f32>]) {
        let n = self.size;
        let mut z = self.spectrum(left, right, centre);
        // The channels' sum is (Z_k + conj Z_{N−k})/2 + (Z_k − conj Z_{N−k})/2i, in this band.
        let mut sum = vec![Complex::new(0.0, 0.0); n / 2 + 1];
        for k in self.lo..self.hi {
            let (a, b) = (z[k], z[(n - k) % n].conj());
            sum[k] = ((a + b) * 0.5 + (a - b) * Complex::new(0.0, -0.5)) * self.keep[k];
        }
        let mag: Vec<f32> = sum.iter().map(|c| c.norm()).collect();
        let turn = self.turns(&sum, &mag, hop_in);
        // Turning a bin of both channels by the same angle keeps their phase difference: the image holds still.
        let mut last = (f32::NAN, Complex::new(1.0, 0.0));
        for k in 1..n / 2 {
            if turn[k] != last.0 {
                last = (turn[k], Complex::from_polar(1.0, turn[k]));
            }
            let t = last.1 * self.keep[k];
            z[k] *= t;
            z[n - k] *= t.conj();
        }
        z[0] *= self.keep[0];
        z[n / 2] *= self.keep[n / 2];
        self.inverse.process(&mut z);
        for (o, (y, w)) in out.iter_mut().zip(z.iter().zip(&self.window)) {
            *o += y * *w;
        }
    }
}

/// One band of the stretch, through frames of `size` keeping `keep` of each bin; `out_len` samples long.
fn band(left: &[f32], right: &[f32], ratio: f64, out_len: usize, v: &mut Vocoder) -> Vec<Complex<f32>> {
    let (size, hop) = (v.size, v.hop);
    let frames = (out_len + size) / hop + 1;
    let mut buf = vec![Complex::new(0.0, 0.0); frames * hop + size];
    let mut last = 0i64;
    for m in 0..frames {
        let centre = (m as f64 * hop as f64 / ratio).round() as i64;
        let hop_in = (centre - last).max(1) as usize;
        last = centre;
        v.frame(left, right, centre, hop_in, &mut buf[m * hop..m * hop + size]);
    }
    // Hann² frames overlapping fourfold sum to 3/8 × 4 = 1.5; the inverse FFT adds a factor of `size`.
    let scale = 1.0 / (size as f32 * 0.375 * OVERLAP as f32);
    buf[size / 2..size / 2 + out_len].iter().map(|c| c * scale).collect()
}

/// How much of each of a frame's bins the low band keeps: all below LOW_BAND_HZ, none above HIGH_BAND_HZ, and a
/// raised-cosine crossover between. The high band keeps the rest, so the two always add up to the whole.
fn low_share(size: usize, sample_rate: f32) -> Vec<f32> {
    (0..=size / 2)
        .map(|k| {
            let f = k as f32 * sample_rate / size as f32;
            let x = ((f - LOW_BAND_HZ) / (HIGH_BAND_HZ - LOW_BAND_HZ)).clamp(0.0, 1.0);
            0.5 + 0.5 * (PI * x).cos()
        })
        .collect()
}

/// `left` and `right` played `ratio` times as long, at the same pitch. Time maps straight across: a hit `t` seconds
/// in lands `ratio × t` seconds in.
pub fn stretch(left: &[f32], right: &[f32], sample_rate: f32, ratio: f64) -> (Vec<f32>, Vec<f32>) {
    let len = left.len().min(right.len());
    if (ratio - 1.0).abs() < UNITY || len == 0 {
        return (left[..len].to_vec(), right[..len].to_vec());
    }
    let out_len = (len as f64 * ratio).round() as usize;
    // Frame lengths follow the rate, to the nearest power of two.
    let scaled = |n: usize| (n as f32 * sample_rate / BASE_RATE).log2().round().exp2() as usize;
    let (long, short) = (scaled(LONG), scaled(SHORT));
    let low = low_share(long, sample_rate);
    let high = low_share(short, sample_rate).iter().map(|s| 1.0 - s).collect();
    let a = band(left, right, ratio, out_len, &mut Vocoder::new(long, low));
    let b = band(left, right, ratio, out_len, &mut Vocoder::new(short, high));
    a.iter().zip(&b).map(|(x, y)| (x.re + y.re, x.im + y.im)).unzip()
}

/// `left` and `right` played at `speed` (2 is twice as fast) and shifted by `semitones`, each independently.
pub fn shift(left: &[f32], right: &[f32], sample_rate: f32, speed: f64, semitones: f64) -> (Vec<f32>, Vec<f32>) {
    let len = left.len().min(right.len());
    let pitch = 2f64.powf(semitones / 12.0);
    let (l, r) = stretch(left, right, sample_rate, pitch / speed);
    if (pitch - 1.0).abs() < UNITY {
        return (l, r);
    }
    let out_len = (len as f64 / speed).round() as usize;
    let fine = Resampler::fine((pitch * PITCH_BASE as f64).round() as u32, PITCH_BASE);
    let fit = |mut x: Vec<f32>| {
        x.resize(out_len, 0.0);
        x
    };
    (fit(fine.channel(&l)), fit(fine.channel(&r)))
}

#[cfg(test)]
mod tests {
    use super::*;

    const RATE: f32 = 48_000.0;

    /// A faded sine of `secs` seconds.
    fn sine(freq: f32, secs: f32) -> Vec<f32> {
        let n = (secs * RATE) as usize;
        let fade = (0.05 * RATE) as usize;
        (0..n)
            .map(|i| {
                let edge = (i.min(n - 1 - i) as f32 / fade as f32).min(1.0);
                0.5 * edge * (2.0 * PI * freq * i as f32 / RATE).sin()
            })
            .collect()
    }

    /// Frequency from upward zero crossings over the middle half.
    fn frequency(x: &[f32]) -> f32 {
        let mid = &x[x.len() / 4..3 * x.len() / 4];
        let ups: Vec<usize> = (1..mid.len()).filter(|&i| mid[i - 1] < 0.0 && mid[i] >= 0.0).collect();
        (ups.len() - 1) as f32 * RATE / (ups[ups.len() - 1] - ups[0]) as f32
    }

    fn rms(x: &[f32]) -> f32 {
        (x.iter().map(|v| v * v).sum::<f32>() / x.len() as f32).sqrt()
    }

    #[test]
    fn stretching_keeps_the_pitch_and_the_level() {
        let x = sine(440.0, 2.0);
        let (l, r) = stretch(&x, &x, RATE, 1.3);
        assert_eq!(l.len(), (x.len() as f64 * 1.3).round() as usize);
        assert!((frequency(&l) - 440.0).abs() < 0.5, "{}", frequency(&l));
        let (a, b) = (rms(&x[24_000..72_000]), rms(&l[30_000..90_000]));
        assert!((20.0 * (b / a).log10()).abs() < 0.5, "{a} {b}");
        assert!(l.iter().zip(&r).all(|(a, b)| (a - b).abs() < 1e-4));
    }

    #[test]
    fn hits_land_where_time_maps_them() {
        // A click every half second, stretched by 1.5, lands every 0.75 s.
        let mut x = vec![0.0f32; (4.0 * RATE) as usize];
        for k in 1..8 {
            let at = (k as f32 * 0.5 * RATE) as usize;
            for (i, v) in x[at..at + 48].iter_mut().enumerate() {
                *v = (2.0 * PI * i as f32 / 48.0).sin() * 0.8;
            }
        }
        let (l, _) = stretch(&x, &x, RATE, 1.5);
        for k in 2..7 {
            let expect = (k as f32 * 0.75 * RATE) as usize;
            let window = &l[expect - 4_800..expect + 4_800];
            let peak = (0..window.len()).max_by(|&a, &b| window[a].abs().total_cmp(&window[b].abs())).unwrap();
            let off_ms = (peak as f32 - 4_800.0) / RATE * 1000.0;
            assert!(off_ms.abs() < 3.0, "click {k} is {off_ms} ms off");
        }
    }

    #[test]
    fn a_silent_side_stays_silent() {
        let x = sine(330.0, 1.5);
        let quiet = vec![0.0; x.len()];
        let (l, r) = stretch(&x, &quiet, RATE, 0.8);
        assert!(rms(&r) < rms(&l) * 1e-3, "{} {}", rms(&r), rms(&l));
    }

    #[test]
    fn an_octave_up_doubles_the_frequency_at_the_same_length() {
        let x = sine(220.0, 2.0);
        let (l, _) = shift(&x, &x, RATE, 1.0, 12.0);
        assert_eq!(l.len(), x.len());
        assert!((frequency(&l) - 440.0).abs() < 1.0, "{}", frequency(&l));
        let (l, _) = shift(&x, &x, RATE, 1.25, -2.0);
        assert_eq!(l.len(), (x.len() as f64 / 1.25).round() as usize);
        let want = 220.0 * 2f32.powf(-2.0 / 12.0);
        assert!((frequency(&l) - want).abs() < 1.0, "{} vs {want}", frequency(&l));
    }

    #[test]
    fn unity_leaves_the_audio_alone() {
        let x = sine(1000.0, 0.5);
        let (l, _) = shift(&x, &x, RATE, 1.0, 0.0);
        assert_eq!(l, x);
    }
}
