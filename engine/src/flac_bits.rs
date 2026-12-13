//! The bit-level pieces of the FLAC encoder (`flac.rs`): a big-endian bit
//! writer, the two checksums FLAC frames carry, and the coded frame number.

/// Writes bits most significant first, as FLAC stores them.
#[derive(Default)]
pub struct Bits {
    pub bytes: Vec<u8>,
    acc: u64,
    /// Bits waiting in `acc` (fewer than 8 between calls).
    n: u32,
}

impl Bits {
    /// The low `count` bits of `value` (at most 32).
    pub fn put(&mut self, value: u64, count: u32) {
        debug_assert!(count <= 32);
        if count == 0 {
            return;
        }
        self.acc = (self.acc << count) | (value & ((1u64 << count) - 1));
        self.n += count;
        while self.n >= 8 {
            self.n -= 8;
            self.bytes.push((self.acc >> self.n) as u8);
        }
        self.acc &= (1u64 << self.n) - 1;
    }

    /// A signed value in `count` bits, two's complement.
    pub fn signed(&mut self, value: i64, count: u32) {
        self.put(value as u64, count);
    }

    /// `q` zeros, then a one.
    pub fn unary(&mut self, mut q: u64) {
        while q >= 32 {
            self.put(0, 32);
            q -= 32;
        }
        self.put(1, q as u32 + 1);
    }

    /// Pads with zeros to the next byte.
    pub fn align(&mut self) {
        if self.n > 0 {
            self.put(0, 8 - self.n);
        }
    }
}

/// CRC-8, polynomial x^8 + x^2 + x + 1, over a frame header.
pub fn crc8(data: &[u8]) -> u8 {
    let mut crc = 0u8;
    for &b in data {
        crc ^= b;
        for _ in 0..8 {
            crc = if crc & 0x80 != 0 { (crc << 1) ^ 0x07 } else { crc << 1 };
        }
    }
    crc
}

/// CRC-16, polynomial x^16 + x^15 + x^2 + 1, over a whole frame.
pub fn crc16(data: &[u8]) -> u16 {
    let mut crc = 0u16;
    for &b in data {
        crc ^= (b as u16) << 8;
        for _ in 0..8 {
            crc = if crc & 0x8000 != 0 { (crc << 1) ^ 0x8005 } else { crc << 1 };
        }
    }
    crc
}

/// A frame number coded as UTF-8 extended to 36 bits, as FLAC frame headers hold it.
pub fn utf8_number(bits: &mut Bits, v: u64) {
    if v < 0x80 {
        bits.put(v, 8);
        return;
    }
    // Continuation bytes carry 6 bits each; the first byte the rest.
    let extra = (1..=6).find(|&k| v < 1u64 << (6 * k + 6 - k)).unwrap_or(6) as u32;
    let lead_ones = 0xffu64 << (7 - extra) & 0xff;
    bits.put(lead_ones | (v >> (6 * extra)), 8);
    for i in (0..extra).rev() {
        bits.put(0x80 | ((v >> (6 * i)) & 0x3f), 8);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn checksums_match_known_values() {
        // Check values of CRC-8/SMBUS and CRC-16/UMTS (FLAC's) for "123456789".
        assert_eq!(crc8(b"123456789"), 0xf4);
        assert_eq!(crc16(b"123456789"), 0xfee8);
    }

    #[test]
    fn frame_numbers_are_utf8() {
        for (v, want) in [(0x24u64, vec![0x24u8]), (0xa9, vec![0xc2, 0xa9]), (0x20ac, vec![0xe2, 0x82, 0xac])] {
            let mut b = Bits::default();
            utf8_number(&mut b, v);
            assert_eq!(b.bytes, want, "{v:#x}");
        }
    }
}
