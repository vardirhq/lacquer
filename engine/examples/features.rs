//! Prints a track's features as one CSV line. Reads interleaved stereo f32
//! (little-endian) at 44.1 kHz from a file, e.g. made with
//! `ffmpeg -i song.mp3 -f f32le -ac 2 -ar 44100 song.raw`.
use lacquer_engine::features::features;

fn main() {
    let path = std::env::args().nth(1).expect("usage: features <file.raw> [label]");
    let label = std::env::args().nth(2).unwrap_or_default();
    let bytes = std::fs::read(&path).expect("read");
    let samples: Vec<f32> = bytes.chunks_exact(4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect();
    let left: Vec<f32> = samples.iter().step_by(2).copied().collect();
    let right: Vec<f32> = samples.iter().skip(1).step_by(2).copied().collect();
    let f = features(&left, &right, 44_100).expect("features");
    println!(
        "{label},{:.1},{:.1},{:.1},{:.2},{:.1},{:.1},{:.1},{:.0},{:.2},{:.1},{:.1}",
        f.loudness.integrated_lufs,
        f.loudness.loudness_range_lu,
        f.plr_db,
        f.tilt_db_per_octave,
        f.sub_db,
        f.low_db,
        f.air_db,
        f.tempo_bpm,
        f.pulse,
        f.width_db,
        f.bass_width_db
    );
}
