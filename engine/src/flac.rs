//! A FLAC encoder, so Convert can write lossless files smaller than WAV.
//!
//! Each block of 4096 samples is one frame. Each channel's subframe is a
//! constant (silence), or a fixed polynomial predictor (order 0 to 4, the
//! one with the fewest bits) whose residual is Rice coded, in up to 2^8
//! partitions with their own parameter; verbatim samples if that's smaller.
//! Stereo frames pick the cheapest of left/right, left/side, right/side and
//! mid/side. That is roughly what `flac -2` does: a little bigger than the
//! slowest settings, and fast. The STREAMINFO checksum (MD5) is left at zero,
//! which the format allows ("unknown").

use crate::flac_bits::{crc16, crc8, utf8_number, Bits};

/// Samples per frame (per channel).
pub const BLOCK: usize = 4096;
/// Most partitions a residual is split into: 2^MAX_PARTITION_ORDER.
const MAX_PARTITION_ORDER: u32 = 8;
/// Largest Rice parameter of the 5-bit coding method; 31 is the escape code.
const MAX_RICE: u32 = 30;
/// Fixed predictor coefficients for orders 0 to 4.
const FIXED: [&[i64]; 5] = [&[], &[1], &[2, -1], &[3, -3, 1], &[4, -6, 4, -1]];

/// Encodes integer samples (one slice per channel, 1 or 2, each the same length) at `bits` (16 or 24) bits.
pub fn encode(channels: &[&[i32]], sample_rate: u32, bits: u32) -> Vec<u8> {
    let n = channels.first().map_or(0, |c| c.len());
    let mut out = Bits::default();
    out.bytes.extend_from_slice(b"fLaC");
    stream_info(&mut out, channels.len() as u32, sample_rate, bits, n as u64);
    for (number, start) in (0..n).step_by(BLOCK).enumerate() {
        let end = (start + BLOCK).min(n);
        let block: Vec<&[i32]> = channels.iter().map(|c| &c[start..end]).collect();
        frame(&mut out, &block, bits, number as u64);
    }
    out.bytes
}

/// The one metadata block: STREAMINFO, marked last.
fn stream_info(out: &mut Bits, channels: u32, sample_rate: u32, bits: u32, samples: u64) {
    out.put(0x80, 8); // last block, type 0
    out.put(34, 24);
    out.put(BLOCK as u64, 16);
    out.put(BLOCK as u64, 16);
    out.put(0, 24); // smallest and largest frame: unknown
    out.put(0, 24);
    out.put(sample_rate as u64, 20);
    out.put(channels as u64 - 1, 3);
    out.put(bits as u64 - 1, 5);
    out.put(samples >> 32, 4);
    out.put(samples & 0xffff_ffff, 32);
    for _ in 0..4 {
        out.put(0, 32); // MD5 unknown
    }
}

/// Channel assignment codes: independent channels are `channels - 1`.
const LEFT_SIDE: u64 = 8;
const RIGHT_SIDE: u64 = 9;
const MID_SIDE: u64 = 10;

fn frame(out: &mut Bits, block: &[&[i32]], bits: u32, number: u64) {
    let (assignment, subframes) =
        if block.len() == 2 { stereo(block[0], block[1], bits) } else { mono(block[0], bits) };
    let start = out.bytes.len();
    out.put(0b11_1111_1111_1110, 14);
    out.put(0, 2); // reserved, fixed block size
    out.put(0b0111, 4); // block size - 1 follows in 16 bits
    out.put(0, 4); // sample rate from STREAMINFO
    out.put(assignment, 4);
    out.put(0, 4); // sample size from STREAMINFO, reserved bit
    utf8_number(out, number);
    out.put(block[0].len() as u64 - 1, 16);
    let crc = crc8(&out.bytes[start..]);
    out.put(crc as u64, 8);
    for s in subframes {
        s.write(out);
    }
    out.align();
    let crc = crc16(&out.bytes[start..]);
    out.put(crc as u64, 16);
}

fn mono(x: &[i32], bits: u32) -> (u64, Vec<Subframe>) {
    (0, vec![Subframe::best(x.iter().map(|&v| v as i64).collect(), bits)])
}

fn stereo(l: &[i32], r: &[i32], bits: u32) -> (u64, Vec<Subframe>) {
    let left = Subframe::best(l.iter().map(|&v| v as i64).collect(), bits);
    let right = Subframe::best(r.iter().map(|&v| v as i64).collect(), bits);
    let side = Subframe::best(l.iter().zip(r).map(|(&a, &b)| a as i64 - b as i64).collect(), bits + 1);
    let mid = Subframe::best(l.iter().zip(r).map(|(&a, &b)| (a as i64 + b as i64) >> 1).collect(), bits);
    let options = [
        (left.cost + right.cost, 1),
        (left.cost + side.cost, LEFT_SIDE),
        (right.cost + side.cost, RIGHT_SIDE),
        (mid.cost + side.cost, MID_SIDE),
    ];
    let (_, pick) = options.into_iter().min_by_key(|&(cost, _)| cost).unwrap_or((0, 1));
    let pair = match pick {
        LEFT_SIDE => [left, side],
        RIGHT_SIDE => [side, right],
        MID_SIDE => [mid, side],
        _ => [left, right],
    };
    (pick, pair.into())
}

enum Kind {
    Constant,
    Verbatim,
    Fixed { order: usize, residual: Vec<i64>, partition_order: u32, params: Vec<u32> },
}

/// One channel of one frame, coded the cheapest way found.
struct Subframe {
    /// Samples shifted right by `wasted`, the low bits every sample leaves at zero.
    samples: Vec<i64>,
    bits: u32,
    wasted: u32,
    kind: Kind,
    /// Size in bits, to compare choices.
    cost: u64,
}

impl Subframe {
    fn best(samples: Vec<i64>, bits: u32) -> Self {
        let n = samples.len() as u64;
        if samples.iter().all(|&v| v == samples[0]) {
            return Self { samples, bits, wasted: 0, kind: Kind::Constant, cost: 8 + bits as u64 };
        }
        // A 16-bit recording kept at 24 bits leaves the low 8 bits at zero: store it without them.
        let wasted = samples.iter().fold(0i64, |acc, &v| acc | v).trailing_zeros().min(bits - 1);
        let samples: Vec<i64> = samples.iter().map(|&v| v >> wasted).collect();
        let bits = bits - wasted;
        let flag = if wasted > 0 { wasted as u64 } else { 0 };
        let mut best = Self { kind: Kind::Verbatim, cost: 8 + flag + n * bits as u64, samples, bits, wasted };
        for order in 0..FIXED.len().min(best.samples.len()) {
            let residual = predict(&best.samples, order);
            let (partition_order, params, rice_bits) = rice_plan(&residual, order, best.samples.len());
            let cost = 8 + flag + order as u64 * bits as u64 + 6 + rice_bits;
            if cost < best.cost {
                best.kind = Kind::Fixed { order, residual, partition_order, params };
                best.cost = cost;
            }
        }
        best
    }

    fn write(&self, out: &mut Bits) {
        // The type byte's last bit flags wasted bits; their count follows, less one, in unary.
        let header = |out: &mut Bits, kind: u64| {
            out.put(kind | (self.wasted > 0) as u64, 8);
            if self.wasted > 0 {
                out.unary(self.wasted as u64 - 1);
            }
        };
        match &self.kind {
            Kind::Constant => {
                out.put(0, 8);
                out.signed(self.samples[0], self.bits);
            }
            Kind::Verbatim => {
                header(out, 0b0000_0010);
                self.samples.iter().for_each(|&v| out.signed(v, self.bits));
            }
            Kind::Fixed { order, residual, partition_order, params } => {
                header(out, 0b0001_0000 | (*order as u64) << 1);
                self.samples[..*order].iter().for_each(|&v| out.signed(v, self.bits));
                out.put(0b01, 2); // Rice coding with 5-bit parameters
                out.put(*partition_order as u64, 4);
                write_rice(out, residual, *order, self.samples.len(), *partition_order, params);
            }
        }
    }
}

/// The residual of a fixed predictor of `order`, from sample `order` on.
fn predict(x: &[i64], order: usize) -> Vec<i64> {
    let c = FIXED[order];
    (order..x.len()).map(|i| x[i] - c.iter().enumerate().map(|(j, &k)| k * x[i - 1 - j]).sum::<i64>()).collect()
}

/// Signed to unsigned, interleaving: 0, −1, 1, −2, 2…
fn zigzag(r: i64) -> u64 {
    ((r << 1) ^ (r >> 63)) as u64
}

/// Bits to Rice code `values` with parameter `k`.
fn rice_cost(values: &[u64], k: u32) -> u64 {
    values.iter().map(|&u| (u >> k) + 1 + k as u64).sum()
}

/// The best parameter for one partition, and its cost in bits.
fn best_param(values: &[u64]) -> (u32, u64) {
    let mean = values.iter().sum::<u64>() / values.len().max(1) as u64;
    let guess = (64 - mean.leading_zeros()).min(MAX_RICE);
    (guess.saturating_sub(1)..=(guess + 1).min(MAX_RICE))
        .map(|k| (k, rice_cost(values, k)))
        .min_by_key(|&(_, c)| c)
        .unwrap_or((0, 0))
}

/// Ranges of the residual each partition covers (the first is shorter by the warm-up samples).
fn partitions(order: usize, block: usize, partition_order: u32) -> impl Iterator<Item = (usize, usize)> {
    let size = block >> partition_order;
    (0..1usize << partition_order).map(move |p| (if p == 0 { 0 } else { p * size - order }, (p + 1) * size - order))
}

/// The cheapest partition order, each partition's parameter, and the bits it all takes.
fn rice_plan(residual: &[i64], order: usize, block: usize) -> (u32, Vec<u32>, u64) {
    let values: Vec<u64> = residual.iter().map(|&r| zigzag(r)).collect();
    let mut best = (0, vec![], u64::MAX);
    for po in 0..=MAX_PARTITION_ORDER {
        if !block.is_multiple_of(1 << po) || (block >> po) <= order {
            break;
        }
        let (mut params, mut bits) = (vec![], 0);
        for (a, b) in partitions(order, block, po) {
            let (k, c) = best_param(&values[a..b]);
            params.push(k);
            bits += 5 + c;
        }
        if bits < best.2 {
            best = (po, params, bits);
        }
    }
    best
}

fn write_rice(out: &mut Bits, residual: &[i64], order: usize, block: usize, po: u32, params: &[u32]) {
    for ((a, b), &k) in partitions(order, block, po).zip(params) {
        out.put(k as u64, 5);
        for &r in &residual[a..b] {
            let u = zigzag(r);
            out.unary(u >> k);
            out.put(u & ((1u64 << k) - 1), k);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_signals::{noise, sine};

    fn ints(x: &[f32], bits: u32) -> Vec<i32> {
        let max = (1i64 << (bits - 1)) as f32 - 1.0;
        x.iter().map(|&v| (v * max).round() as i32).collect()
    }

    #[test]
    fn music_like_audio_is_smaller_than_wav() {
        let l = ints(&sine(440.0, 0.5, 44_100, 2.0), 16);
        let r = ints(&sine(441.0, 0.5, 44_100, 2.0), 16);
        let flac = encode(&[&l, &r], 44_100, 16);
        assert!(flac.len() < l.len() * 4 / 2, "{} bytes", flac.len());
        assert_eq!(&flac[..4], b"fLaC");
    }

    #[test]
    fn sixteen_bit_audio_at_24_bits_costs_no_more() {
        let l = ints(&sine(440.0, 0.5, 44_100, 1.0), 16);
        let wide: Vec<i32> = l.iter().map(|&v| v << 8).collect();
        let (a, b) = (encode(&[&l], 44_100, 16), encode(&[&wide], 44_100, 24));
        assert!(b.len() < a.len() + 200, "{} against {}", b.len(), a.len());
    }

    #[test]
    fn noise_and_silence_still_encode() {
        let x = ints(&noise(10_000, 0.9, 3), 24);
        let silent = vec![0; 10_000];
        let flac = encode(&[&x, &silent], 48_000, 24);
        // Noise can't be compressed much; it must not grow far beyond verbatim.
        assert!(flac.len() < 10_000 * 3 + 2_000, "{} bytes", flac.len());
    }
}
