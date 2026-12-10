//! YAMNet, cut down to its music genres: a MobileNet v1 that reads a 0.96 s
//! log-mel patch and scores 60 AudioSet genre classes. Google trained it on
//! AudioSet and released it under Apache-2.0; `scripts/yamnet/convert.py`
//! folds its batch norms, keeps only the genre outputs and stores the weights
//! as 8-bit numbers (one scale per channel). Its scores match TensorFlow's to
//! a correlation of 0.997 on real music.

use crate::melspec::{MEL_BANDS, PATCH_FRAMES};
use crate::resample::dot;

/// Genre classes the model scores (AudioSet classes 211 to 270).
pub const GENRE_COUNT: usize = 60;
const MAGIC: &[u8; 4] = b"LQYN";
const VERSION: u32 = 1;
/// The first convolution's outputs.
const FIRST_FILTERS: usize = 32;
/// The 13 depthwise-separable layers: (stride, output channels).
const LAYERS: [(usize, usize); 13] = [
    (1, 64),
    (2, 128),
    (1, 128),
    (2, 256),
    (1, 256),
    (2, 512),
    (1, 512),
    (1, 512),
    (1, 512),
    (1, 512),
    (1, 512),
    (2, 1024),
    (1, 1024),
];

/// Weights for one tensor, one row per output channel, and its bias.
struct Tensor {
    weights: Vec<f32>,
    bias: Vec<f32>,
}

/// A depthwise 3×3 convolution then a pointwise one, each with ReLU.
struct Separable {
    stride: usize,
    depthwise: Tensor,
    pointwise: Tensor,
}

pub struct Model {
    first: Tensor,
    layers: Vec<Separable>,
    classifier: Tensor,
}

/// Activations: channels × height × width, channel by channel.
struct Planes {
    data: Vec<f32>,
    channels: usize,
    height: usize,
    width: usize,
}

impl Model {
    /// Reads the file written by `scripts/yamnet/convert.py`.
    pub fn from_bytes(bytes: &[u8]) -> Result<Self, String> {
        if bytes.len() < 8 || &bytes[..4] != MAGIC {
            return Err("not a Lacquer genre model".into());
        }
        if u32::from_le_bytes(bytes[4..8].try_into().unwrap()) != VERSION {
            return Err("unsupported genre model version".into());
        }
        let mut reader = Reader { bytes, at: 8 };
        let first = reader.tensor(FIRST_FILTERS, 9)?;
        let mut channels = FIRST_FILTERS;
        let mut layers = Vec::with_capacity(LAYERS.len());
        for (stride, out) in LAYERS {
            let depthwise = reader.tensor(channels, 9)?;
            let pointwise = reader.tensor(out, channels)?;
            layers.push(Separable { stride, depthwise, pointwise });
            channels = out;
        }
        let classifier = reader.tensor(GENRE_COUNT, channels)?;
        if reader.at != bytes.len() {
            return Err("genre model has trailing data".into());
        }
        Ok(Self { first, layers, classifier })
    }

    /// Scores (0–1) for each genre class, for one log-mel patch.
    pub fn genre_scores(&self, patch: &[f32]) -> [f32; GENRE_COUNT] {
        assert_eq!(patch.len(), PATCH_FRAMES * MEL_BANDS);
        let input = Planes { data: patch.to_vec(), channels: 1, height: PATCH_FRAMES, width: MEL_BANDS };
        let mut x = conv3x3(&input, &self.first, 2, |_| 0);
        for layer in &self.layers {
            x = conv3x3(&x, &layer.depthwise, layer.stride, |c| c);
            x = pointwise(&x, &layer.pointwise);
        }
        let area = x.height * x.width;
        let embedding: Vec<f32> = x.data.chunks(area).map(|plane| plane.iter().sum::<f32>() / area as f32).collect();
        let mut scores = [0.0; GENRE_COUNT];
        for (o, s) in scores.iter_mut().enumerate() {
            let row = &self.classifier.weights[o * x.channels..(o + 1) * x.channels];
            let logit: f32 = self.classifier.bias[o] + row.iter().zip(&embedding).map(|(w, e)| w * e).sum::<f32>();
            *s = 1.0 / (1.0 + (-logit).exp());
        }
        scores
    }
}

/// Padding before the input for TensorFlow's "same" convolutions.
fn pad_before(size: usize, stride: usize) -> usize {
    let out = size.div_ceil(stride);
    ((out - 1) * stride + 3).saturating_sub(size) / 2
}

/// A 3×3 convolution with ReLU: output channel `o` reads input plane `source(o)`.
fn conv3x3(x: &Planes, t: &Tensor, stride: usize, source: impl Fn(usize) -> usize) -> Planes {
    let (h, w) = (x.height.div_ceil(stride), x.width.div_ceil(stride));
    let (top, left) = (pad_before(x.height, stride), pad_before(x.width, stride));
    let channels = t.bias.len();
    let mut data = vec![0.0; channels * h * w];
    for (o, out) in data.chunks_mut(h * w).enumerate() {
        let plane = &x.data[source(o) * x.height * x.width..][..x.height * x.width];
        let k = &t.weights[o * 9..o * 9 + 9];
        for r in 0..h {
            for c in 0..w {
                let mut sum = t.bias[o];
                for i in 0..3 {
                    let y = (r * stride + i).wrapping_sub(top);
                    if y >= x.height {
                        continue;
                    }
                    for j in 0..3 {
                        let z = (c * stride + j).wrapping_sub(left);
                        if z < x.width {
                            sum += k[i * 3 + j] * plane[y * x.width + z];
                        }
                    }
                }
                out[r * w + c] = sum.max(0.0);
            }
        }
    }
    Planes { data, channels, height: h, width: w }
}

/// A 1×1 convolution with ReLU: mixes channels at each position.
fn pointwise(x: &Planes, t: &Tensor) -> Planes {
    let area = x.height * x.width;
    let channels = t.bias.len();
    // Each position's channels side by side, so every output is one long dot
    // product, which vectorises well even where there are only a few positions.
    let mut columns = vec![0.0; area * x.channels];
    for (c, plane) in x.data.chunks(area).enumerate() {
        for (p, v) in plane.iter().enumerate() {
            columns[p * x.channels + c] = *v;
        }
    }
    let mut data = vec![0.0; channels * area];
    for (o, out) in data.chunks_mut(area).enumerate() {
        let row = &t.weights[o * x.channels..(o + 1) * x.channels];
        for (v, column) in out.iter_mut().zip(columns.chunks(x.channels)) {
            *v = (t.bias[o] + dot(row, column)).max(0.0);
        }
    }
    Planes { data, channels, height: x.height, width: x.width }
}

struct Reader<'a> {
    bytes: &'a [u8],
    at: usize,
}

impl Reader<'_> {
    fn take(&mut self, n: usize) -> Result<&[u8], String> {
        let end = self.at + n;
        let slice = self.bytes.get(self.at..end).ok_or("genre model is truncated")?;
        self.at = end;
        Ok(slice)
    }

    fn floats(&mut self, n: usize) -> Result<Vec<f32>, String> {
        Ok(self.take(4 * n)?.as_chunks::<4>().0.iter().map(|b| f32::from_le_bytes(*b)).collect())
    }

    /// `rows` scales, `rows × per_row` int8 weights, then `rows` biases.
    fn tensor(&mut self, rows: usize, per_row: usize) -> Result<Tensor, String> {
        let scales = self.floats(rows)?;
        let quantised = self.take(rows * per_row)?;
        let weights = quantised.iter().enumerate().map(|(i, &q)| q as i8 as f32 * scales[i / per_row]).collect();
        let bias = self.floats(rows)?;
        Ok(Tensor { weights, bias })
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::melspec::{MelSpec, PATCH_SAMPLES};

    const MODEL_PATH: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../web/src/models/yamnet-genres.bin");

    /// The model file the site serves.
    pub fn model() -> Model {
        Model::from_bytes(&std::fs::read(MODEL_PATH).expect("model file")).expect("model")
    }

    #[test]
    fn rejects_other_files() {
        assert!(Model::from_bytes(b"RIFF....").is_err());
        let mut bytes = std::fs::read(MODEL_PATH).unwrap();
        bytes.pop();
        assert!(Model::from_bytes(&bytes).is_err());
    }

    #[test]
    fn same_padding_matches_tensorflow() {
        assert_eq!(pad_before(96, 2), 0);
        assert_eq!(pad_before(96, 1), 1);
        assert_eq!(pad_before(3, 2), 1);
    }

    #[test]
    fn matches_the_reference_implementation() {
        // A kick on every half second, a chord and a ticking hi-hat; scores
        // from the NumPy port of YAMNet, which matched TensorFlow.
        let tau = 2.0 * std::f64::consts::PI;
        let x: Vec<f32> = (0..PATCH_SAMPLES)
            .map(|i| {
                let t = i as f64 / 16_000.0;
                let kick = 0.6 * (-(t % 0.5) * 20.0).exp() * (tau * 55.0 * t).sin();
                let chord = 0.1 * [220.0, 277.18, 329.63].iter().map(|f| (tau * f * t).sin()).sum::<f64>();
                let hat = 0.05 * (tau * 6000.0 * t).sin() * (-(t % 0.25) * 60.0).exp();
                (kick + chord + hat) as f32
            })
            .collect();
        let scores = model().genre_scores(&MelSpec::new().patch(&x));
        for (class, want) in REFERENCE {
            assert!((scores[class] - want).abs() < 0.05 * want + 2e-4, "class {class}: {} vs {want}", scores[class]);
        }
    }

    const REFERENCE: [(usize, f32); 4] = [(23, 0.01328), (28, 0.00749), (25, 0.00226), (24, 0.0022)];
}
