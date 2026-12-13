//! Sample-rate conversion through a windowed-sinc low-pass. `mono` reads
//! stereo and writes a mono passage, to feed the genre classifier, which
//! listens at 16 kHz; `channel` converts a whole channel, for the stems.

/// Sinc zero crossings on each side of the kernel: sets how steep the
/// low-pass is. 16 keeps aliasing well below what the classifier can hear.
const ZERO_CROSSINGS: f64 = 16.0;
/// Fraction of the output Nyquist frequency that passes.
const PASS: f64 = 0.95;
/// For audio people listen to: a steeper filter that passes up to 21.4 kHz at 44.1 kHz.
const FINE_ZERO_CROSSINGS: f64 = 32.0;
const FINE_PASS: f64 = 0.97;
/// Most precomputed filter phases. Common rate pairs need fewer (160 for
/// 44.1 to 16 kHz) and are exact; others round the position to 1/2048 sample.
const MAX_PHASES: usize = 2048;

/// A polyphase low-pass for one pair of rates: one row of filter taps for
/// each fractional position between input samples.
pub struct Resampler {
    in_rate: f64,
    step: f64,
    phases: usize,
    /// Taps on each side of the centre.
    half: usize,
    coefs: Vec<f32>,
}

impl Resampler {
    pub fn new(in_rate: u32, out_rate: u32) -> Self {
        Self::with_filter(in_rate, out_rate, ZERO_CROSSINGS, PASS)
    }

    /// A converter for audio to listen to, rather than to analyse: slower, with a sharper, wider filter.
    pub fn fine(in_rate: u32, out_rate: u32) -> Self {
        Self::with_filter(in_rate, out_rate, FINE_ZERO_CROSSINGS, FINE_PASS)
    }

    fn with_filter(in_rate: u32, out_rate: u32, zero_crossings: f64, pass: f64) -> Self {
        let g = gcd(in_rate, out_rate);
        let phases = ((out_rate / g) as usize).min(MAX_PHASES);
        let (in_rate, out_rate) = (in_rate as f64, out_rate as f64);
        // Cut-off in cycles per input sample; never above the input's own Nyquist.
        let cutoff = (pass * 0.5 * out_rate / in_rate).min(0.5 * pass);
        let reach = zero_crossings / (2.0 * cutoff);
        let half = reach.ceil() as usize;
        let mut coefs = Vec::with_capacity(phases * 2 * half);
        for phase in 0..phases {
            let frac = phase as f64 / phases as f64;
            for k in 0..2 * half {
                // Distance from the output position to input sample base - half + 1 + k.
                let d = frac + half as f64 - 1.0 - k as f64;
                let x = 2.0 * cutoff * d;
                let sinc = if x == 0.0 { 1.0 } else { (std::f64::consts::PI * x).sin() / (std::f64::consts::PI * x) };
                coefs.push((2.0 * cutoff * sinc * blackman(d / reach)) as f32);
            }
        }
        Self { in_rate, step: in_rate / out_rate, phases, half, coefs }
    }

    /// `len` output samples of the mono mix of `left` and `right`, starting
    /// `start` seconds in and multiplied by `gain`. Outside the input is silence.
    pub fn mono(&self, left: &[f32], right: &[f32], start: f64, len: usize, gain: f32) -> Vec<f32> {
        let n = left.len().min(right.len());
        let first = (start * self.in_rate).round() as i64;
        self.convert(|i| 0.5 * gain * (left[i] + right[i]), n, first, len)
    }

    /// The whole of `x` at the output rate, lined up from its first sample.
    pub fn channel(&self, x: &[f32]) -> Vec<f32> {
        let len = (x.len() as f64 / self.step).round() as usize;
        self.convert(|i| x[i], x.len(), 0, len)
    }

    /// `len` output samples of the `n`-sample input `at`, from input sample `first`.
    fn convert(&self, at: impl Fn(usize) -> f32, n: usize, first: i64, len: usize) -> Vec<f32> {
        let taps = 2 * self.half;
        // The input this passage reads, from `origin` on, zero outside the track.
        let origin = first - self.half as i64;
        let span = (len as f64 * self.step).ceil() as usize + taps + 1;
        let input: Vec<f32> = (origin..origin + span as i64)
            .map(|i| if (0..n as i64).contains(&i) { at(i as usize) } else { 0.0 })
            .collect();
        (0..len)
            .map(|k| {
                let t = k as f64 * self.step;
                let mut base = t.floor() as usize;
                let mut phase = ((t - base as f64) * self.phases as f64).round() as usize;
                if phase == self.phases {
                    (base, phase) = (base + 1, 0);
                }
                // Input index base - half + 1 + j is input[base + 1 + j] relative to origin.
                let window = &input[base + 1..base + 1 + taps];
                dot(window, &self.coefs[phase * taps..(phase + 1) * taps])
            })
            .collect()
    }
}

fn gcd(a: u32, b: u32) -> u32 {
    if b == 0 {
        a
    } else {
        gcd(b, a % b)
    }
}

/// Dot product in eight running sums, which the compiler turns into SIMD.
pub fn dot(a: &[f32], b: &[f32]) -> f32 {
    let mut lanes = [0.0f32; 8];
    let (a8, a_rest) = a.as_chunks::<8>();
    let (b8, b_rest) = b.as_chunks::<8>();
    for (x, y) in a8.iter().zip(b8) {
        for i in 0..8 {
            lanes[i] += x[i] * y[i];
        }
    }
    let tail: f32 = a_rest.iter().zip(b_rest).map(|(x, y)| x * y).sum();
    lanes.iter().sum::<f32>() + tail
}

/// Blackman window over [-1, 1], zero outside.
fn blackman(x: f64) -> f64 {
    if x.abs() >= 1.0 {
        return 0.0;
    }
    let p = std::f64::consts::PI * (x + 1.0);
    0.42 - 0.5 * p.cos() + 0.08 * (2.0 * p).cos()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_signals::sine;

    fn rms(x: &[f32]) -> f32 {
        (x.iter().map(|v| v * v).sum::<f32>() / x.len() as f32).sqrt()
    }

    /// Strongest frequency in `x` at `rate`, by brute-force DFT over 10 Hz steps.
    fn peak_hz(x: &[f32], rate: f32) -> f32 {
        let power = |f: f32| {
            let (mut re, mut im) = (0.0f32, 0.0f32);
            for (i, v) in x.iter().enumerate() {
                let p = 2.0 * std::f32::consts::PI * f * i as f32 / rate;
                re += v * p.cos();
                im += v * p.sin();
            }
            re * re + im * im
        };
        (1..800).map(|k| k as f32 * 10.0).max_by(|a, b| power(*a).total_cmp(&power(*b))).unwrap()
    }

    #[test]
    fn keeps_a_tone_in_the_passband() {
        let x = sine(1000.0, 0.5, 44_100, 1.0);
        let out = Resampler::new(44_100, 16_000).mono(&x, &x, 0.1, 8000, 1.0);
        assert!((rms(&out) - 0.5 / 2f32.sqrt()).abs() < 0.01, "rms {}", rms(&out));
        assert_eq!(peak_hz(&out, 16_000.0), 1000.0);
    }

    #[test]
    fn removes_what_the_new_rate_cannot_hold() {
        // 11 kHz would alias down to 5 kHz at 16 kHz.
        let x = sine(11_000.0, 0.5, 48_000, 1.0);
        let out = Resampler::new(48_000, 16_000).mono(&x, &x, 0.1, 8000, 1.0);
        assert!(rms(&out) < 0.005, "rms {}", rms(&out));
    }

    #[test]
    fn reads_rates_below_the_output_too() {
        let x = sine(1000.0, 0.5, 8_000, 1.0);
        let out = Resampler::new(8_000, 16_000).mono(&x, &x, 0.1, 8000, 2.0);
        assert!((rms(&out) - 1.0 / 2f32.sqrt()).abs() < 0.02, "rms {}", rms(&out));
    }

    #[test]
    fn mixes_to_mono_and_pads_with_silence() {
        let left = vec![0.5f32; 16_000];
        let right = vec![-0.5f32; 16_000];
        let out = Resampler::new(16_000, 16_000).mono(&left, &right, 0.5, 100, 1.0);
        assert!(out.iter().all(|v| v.abs() < 1e-6));
        let past_end = Resampler::new(16_000, 16_000).mono(&left, &left, 2.0, 100, 1.0);
        assert!(past_end.iter().all(|v| *v == 0.0));
    }

    #[test]
    fn converts_a_whole_channel_in_time_and_back() {
        // A 1 kHz tone, faded in and out, to 48 kHz and back: the same length, in time, nearly unchanged.
        let n = 44_100;
        let x: Vec<f32> = sine(1000.0, 0.5, 44_100, 1.0)
            .iter()
            .enumerate()
            .map(|(i, v)| v * (std::f32::consts::PI * i as f32 / n as f32).sin())
            .collect();
        let up = Resampler::fine(44_100, 48_000).channel(&x);
        assert_eq!(up.len(), 48_000);
        let back = Resampler::fine(48_000, 44_100).channel(&up);
        assert_eq!(back.len(), n);
        let err: Vec<f32> = x.iter().zip(&back).map(|(a, b)| a - b).collect();
        assert!(rms(&err) < 1e-4 * rms(&x), "error {}", rms(&err) / rms(&x));
    }
}
