//! Loudness and peak measurement (ITU-R BS.1770 / EBU R128).

use ebur128::{EbuR128, Mode};

/// Measurements of a stereo signal.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Measurement {
    /// Integrated loudness in LUFS. `-inf` for silence.
    pub integrated_lufs: f64,
    /// Loudness range in LU.
    pub loudness_range_lu: f64,
    /// Maximum true peak across channels, in dBTP.
    pub true_peak_dbtp: f64,
    /// Maximum sample peak across channels, in dBFS.
    pub sample_peak_dbfs: f64,
}

pub fn measure(left: &[f32], right: &[f32], sample_rate: u32) -> Result<Measurement, String> {
    if left.len() != right.len() {
        return Err("left and right channels have different lengths".into());
    }
    let mut meter = EbuR128::new(
        2,
        sample_rate,
        Mode::I | Mode::LRA | Mode::TRUE_PEAK | Mode::SAMPLE_PEAK,
    )
    .map_err(|e| format!("cannot create loudness meter: {e:?}"))?;
    meter
        .add_frames_planar_f32(&[left, right])
        .map_err(|e| format!("cannot measure audio: {e:?}"))?;

    let integrated_lufs = meter.loudness_global().unwrap_or(f64::NEG_INFINITY);
    let loudness_range_lu = meter.loudness_range().unwrap_or(0.0);
    let mut true_peak: f64 = 0.0;
    let mut sample_peak: f64 = 0.0;
    for ch in 0..2 {
        true_peak = true_peak.max(meter.true_peak(ch).unwrap_or(0.0));
        sample_peak = sample_peak.max(meter.sample_peak(ch).unwrap_or(0.0));
    }

    Ok(Measurement {
        integrated_lufs,
        loudness_range_lu,
        true_peak_dbtp: to_db(true_peak),
        sample_peak_dbfs: to_db(sample_peak),
    })
}

pub fn to_db(linear: f64) -> f64 {
    if linear > 0.0 {
        20.0 * linear.log10()
    } else {
        f64::NEG_INFINITY
    }
}

pub fn from_db(db: f64) -> f64 {
    10f64.powf(db / 20.0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_signals::sine;

    #[test]
    fn full_scale_1khz_sine_in_both_channels_reads_0_lufs() {
        // BS.1770: a 0 dBFS 1 kHz sine reads -3.01 LUFS in one channel,
        // so the same sine in both channels reads 0 LUFS.
        let s = sine(1000.0, 1.0, 48_000, 5.0);
        let m = measure(&s, &s, 48_000).unwrap();
        assert!(m.integrated_lufs.abs() < 0.1, "{m:?}");
        let silent = vec![0.0f32; s.len()];
        let mono = measure(&s, &silent, 48_000).unwrap();
        assert!((mono.integrated_lufs + 3.01).abs() < 0.1, "{mono:?}");
        assert!((m.sample_peak_dbfs).abs() < 0.01, "{m:?}");
    }

    #[test]
    fn silence_is_negative_infinity() {
        let s = vec![0.0f32; 48_000 * 2];
        let m = measure(&s, &s, 48_000).unwrap();
        assert!(m.integrated_lufs.is_infinite() && m.integrated_lufs < 0.0);
    }

    #[test]
    fn mismatched_channels_are_rejected() {
        assert!(measure(&[0.0; 10], &[0.0; 9], 48_000).is_err());
    }
}
