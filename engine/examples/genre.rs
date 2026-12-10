//! Prints the genre family and strongest named genre the classifier hears in
//! a track, as one CSV line. Reads interleaved stereo f32 (little-endian) at
//! 44.1 kHz, like `features`, and the model file the site serves.
use lacquer_engine::{features::features, genre, profile, yamnet::Model};

fn main() {
    let path = std::env::args().nth(1).expect("usage: genre <file.raw> [label]");
    let label = std::env::args().nth(2).unwrap_or_default();
    let model_path = concat!(env!("CARGO_MANIFEST_DIR"), "/../web/src/models/yamnet-genres.bin");
    let model = Model::from_bytes(&std::fs::read(model_path).expect("model")).expect("model");
    let bytes = std::fs::read(&path).expect("read");
    let samples: Vec<f32> = bytes.as_chunks::<4>().0.iter().map(|b| f32::from_le_bytes(*b)).collect();
    let left: Vec<f32> = samples.iter().step_by(2).copied().collect();
    let right: Vec<f32> = samples.iter().skip(1).step_by(2).copied().collect();
    let f = features(&left, &right, 44_100).expect("features");
    let started = std::time::Instant::now();
    let g = genre::classify(&model, &left, &right, 44_100, f.loudness.integrated_lufs).expect("long enough");
    let ms = started.elapsed().as_millis();
    let (family, share) = g.family();
    let named = g.top_named(family).and_then(|i| genre::CLASSES[i].name).unwrap_or("");
    let chosen = profile::detect(&f, Some(&g));
    println!("{label},{family:?},{share:.2},{named},{chosen:?},{:?},{ms}", profile::detect_by_features(&f));
}
