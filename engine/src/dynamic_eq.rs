//! Cut temporary low-mid buildup or upper-mid harshness independently in
//! the centre and stereo difference. All detection is relative to the mix.
use crate::filters::zero_phase_lowpass;

const FRAMES_PER_SECOND: usize = 20;
const SECTION: usize = 3 * FRAMES_PER_SECOND;

fn energy(x: &[f32]) -> f64 {
    x.iter().map(|&v| (v as f64).powi(2)).sum()
}

fn bandpass(x: &[f32], rate: u32, lo: f64, hi: f64) -> Vec<f32> {
    let mut band = zero_phase_lowpass(x, rate, hi);
    for (v, low) in band.iter_mut().zip(zero_phase_lowpass(x, rate, lo)) {
        *v -= low;
    }
    band
}

/// Compare each 50 ms band's share of energy with its typical share and
/// the surrounding three seconds. Quiet tails and absent bands stay dry.
fn cuts(x: &[f32], band: &[f32], frame: usize, depth: f64) -> Vec<f32> {
    let powers: Vec<_> = x.chunks(frame).map(energy).collect();
    let gate = powers.iter().copied().fold(0.0, f64::max) * 0.0001;
    let levels: Vec<_> = powers
        .iter()
        .zip(band.chunks(frame))
        .map(|(&p, b)| {
            if p <= gate {
                return None;
            }
            Some(10.0 * (energy(b) / p).max(1e-8).log10())
        })
        .collect();
    let mut active: Vec<_> = levels.iter().flatten().copied().collect();
    if active.is_empty() {
        return vec![0.0; levels.len()];
    }
    let mid = active.len() / 2;
    let typical = *active.select_nth_unstable_by(mid, f64::total_cmp).1;
    levels
        .iter()
        .enumerate()
        .map(|(i, &value)| {
            let Some(db) = value else { return 0.0 };
            let local = &levels[i.saturating_sub(SECTION / 2)..(i + SECTION / 2).min(levels.len())];
            let mut sum = 0.0;
            let mut count = 0;
            for v in local.iter().flatten() {
                sum += v;
                count += 1;
            }
            let baseline = (0.55 * typical + 0.45 * sum / count as f64).max(-19.0);
            ((db - baseline - 3.0).max(0.0) * 0.38 * depth).min(2.5) as f32
        })
        .collect()
}

fn tame(x: &mut [f32], rate: u32, depth: f64, range: (f64, f64)) -> f32 {
    if range.1 >= rate as f64 * 0.48 {
        return 0.0;
    }
    let frame = (rate as usize / FRAMES_PER_SECOND).max(1);
    let band = bandpass(x, rate, range.0, range.1);
    let moves = cuts(x, &band, frame, depth);
    let attack = 1.0 - (-1.0 / (0.018 * rate as f32)).exp();
    let release = 1.0 - (-1.0 / (0.18 * rate as f32)).exp();
    let mut amount = 0.0;
    let mut peak = 0.0f32;
    for ((chunk, b), db) in x.chunks_mut(frame).zip(band.chunks(frame)).zip(moves) {
        let target = 1.0 - 10f32.powf(-db / 20.0);
        for (v, component) in chunk.iter_mut().zip(b) {
            amount += (target - amount) * if target > amount { attack } else { release };
            *v -= amount * component;
            peak = peak.max(amount);
        }
    }
    -20.0 * (1.0 - peak).log10()
}

/// Returns peak band attenuation in dB, mid then side. Apply deltas only
/// to keep untouched samples identical and side changes mono-compatible.
pub fn process(left: &mut [f32], right: &mut [f32], rate: u32, depth: f64) -> [f32; 2] {
    let mut peaks = [0.0; 2];
    if depth <= 0.0 {
        return peaks;
    }
    for (k, sign) in [1.0, -1.0].into_iter().enumerate() {
        let mut x: Vec<_> = left.iter().zip(right.iter()).map(|(l, r)| (l + sign * r) * 0.5).collect();
        if energy(&x) == 0.0 {
            continue;
        }
        let mud = tame(&mut x, rate, depth, (150.0, 420.0));
        peaks[k] = mud.max(tame(&mut x, rate, depth, (2400.0, 5600.0)));
        for ((l, r), v) in left.iter_mut().zip(right.iter_mut()).zip(x) {
            let delta = v - (*l + sign * *r) * 0.5;
            *l += delta;
            *r += sign * delta;
        }
    }
    peaks
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_signals::sine;

    #[test]
    fn only_the_component_with_a_burst_is_tamed() {
        let rate = 16000;
        let base = sine(900.0, 0.12, rate, 3.0);
        for freq in [250.0, 3300.0] {
            let burst = sine(freq, 0.3, rate, 0.4);
            let mut left = base.clone();
            let mut right = base.clone();
            for (i, v) in burst.iter().enumerate() {
                let gain = (i.min(burst.len() - 1 - i) as f32 / 400.0).min(1.0);
                left[16000 + i] += v * gain;
                right[16000 + i] -= v * gain;
            }
            // Give the side channel a steady baseline.
            for (i, v) in base.iter().enumerate() {
                left[i] += v * 0.5;
                right[i] -= v * 0.5;
            }
            let [mid, side] = process(&mut left, &mut right, rate, 1.0);
            assert!(mid < 0.01 && side > 1.0 && side <= 2.501, "{mid} {side}");
            for ((l, r), m) in left.iter().zip(&right).zip(&base) {
                assert!(((l + r) * 0.5 - m).abs() < 1e-5);
            }
        }
    }

    #[test]
    fn zero_depth_and_silence_are_transparent() {
        let mut a = vec![0.0; 12345];
        let mut b = a.clone();
        assert_eq!(process(&mut a, &mut b, 44100, 1.0), [0.0; 2]);
        a[300] = 0.2;
        let before = a.clone();
        process(&mut a, &mut b, 44100, 0.0);
        assert_eq!(a, before);
    }
}
