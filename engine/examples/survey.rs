//! Measures one released track for the genre survey (`scripts/survey/`) and
//! prints the result as one JSON line: loudness, dynamics, width, the mid and
//! side 1/3-octave spectra, and what the genre classifier hears. Only these
//! numbers are kept, never audio.
//!
//! Reads interleaved stereo f32 (little-endian) at 44.1 kHz from stdin, e.g.
//! `ffmpeg -i song.mp3 -f f32le -ac 2 -ar 44100 - | survey <id>`.
use std::io::Read;

use lacquer_engine::analysis::to_db;
use lacquer_engine::features::features;
use lacquer_engine::genre::{self, Genres, CLASSES};
use lacquer_engine::spectrum::{balance, Bands};
use lacquer_engine::yamnet::Model;

const SAMPLE_RATE: u32 = 44_100;

fn main() {
    let id = std::env::args().nth(1).expect("usage: survey <id> < audio.f32");
    let mut bytes = Vec::new();
    std::io::stdin().read_to_end(&mut bytes).expect("read stdin");
    let samples: Vec<f32> = bytes.as_chunks::<4>().0.iter().map(|b| f32::from_le_bytes(*b)).collect();
    let left: Vec<f32> = samples.iter().step_by(2).copied().collect();
    let right: Vec<f32> = samples.iter().skip(1).step_by(2).copied().collect();
    match measure(&id, &left, &right) {
        Ok(line) => println!("{line}"),
        Err(e) => eprintln!("{id}: {e}"),
    }
}

fn measure(id: &str, left: &[f32], right: &[f32]) -> Result<String, String> {
    let f = features(left, right, SAMPLE_RATE)?;
    let model_path = concat!(env!("CARGO_MANIFEST_DIR"), "/../web/src/models/yamnet-genres.bin");
    let model = Model::from_bytes(&std::fs::read(model_path).map_err(|e| e.to_string())?)?;
    let genres =
        genre::classify(&model, left, right, SAMPLE_RATE, f.loudness.integrated_lufs).ok_or("too short to classify")?;
    let b = balance(left, right, SAMPLE_RATE);
    let l = &f.loudness;
    let scalars = [
        ("lufs", l.integrated_lufs),
        ("lra", l.loudness_range_lu),
        ("true_peak", l.true_peak_dbtp),
        ("plr", f.plr_db),
        ("crest", crest_db(left, right)),
        ("tilt", f.tilt_db_per_octave),
        ("width", f.width_db),
        ("bass_width", f.bass_width_db),
        ("tempo", f.tempo_bpm),
        ("pulse", f.pulse),
    ];
    let fields: Vec<String> = scalars.iter().map(|(k, v)| format!("\"{k}\":{}", num(*v))).collect();
    Ok(format!(
        "{{\"id\":\"{}\",{},{},\"mid\":{},\"side\":{}}}",
        id.replace('"', ""),
        fields.join(","),
        genre_json(&genres),
        bands_json(&b.mid),
        bands_json(&b.side),
    ))
}

/// A JSON number to 3 decimals, or `null` when it isn't finite (the bass
/// width of a mono track is minus infinity).
fn num(x: f64) -> String {
    if x.is_finite() {
        format!("{x:.3}")
    } else {
        "null".into()
    }
}

/// Sample peak over RMS of both channels, in dB: the crest factor that
/// listening studies tie to audible limiting.
fn crest_db(left: &[f32], right: &[f32]) -> f64 {
    let all = left.iter().chain(right);
    let n = (left.len() + right.len()).max(1) as f64;
    let (peak, sum_sq) = all.fold((0f64, 0f64), |(p, s), &x| (p.max(x.abs() as f64), s + (x as f64).powi(2)));
    to_db(peak) - to_db((sum_sq / n).sqrt().max(1e-12))
}

/// The family the classifier picks, its share, every family's share, and the
/// three named genres it hears most, with their scores.
fn genre_json(g: &Genres) -> String {
    let (family, share) = g.family();
    let shares: Vec<String> = g.family_shares().iter().map(|s| num(*s)).collect();
    let mut named: Vec<(usize, f32)> =
        g.scores.iter().copied().enumerate().filter(|(i, _)| CLASSES[*i].name.is_some()).collect();
    named.sort_by(|a, b| b.1.total_cmp(&a.1));
    let top: Vec<String> =
        named.iter().take(3).map(|(i, s)| format!("[\"{}\",{s:.4}]", CLASSES[*i].name.unwrap_or(""))).collect();
    format!(
        "\"family\":\"{family:?}\",\"family_share\":{},\"family_shares\":[{}],\"top_genres\":[{}]",
        num(share),
        shares.join(","),
        top.join(",")
    )
}

fn bands_json(bands: &Bands) -> String {
    let v: Vec<String> = bands.iter().map(|x| num(*x)).collect();
    format!("[{}]", v.join(","))
}
