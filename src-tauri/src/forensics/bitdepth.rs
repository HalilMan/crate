/// Checks whether a declared 24-bit file is actually a 16-bit source zero-padded into 24 bits.
/// Returns `Some(true)` if fake zero-padded 24-bit is detected.
pub fn is_zero_padded_24bit(bit_depth: Option<u32>, lsb_zero_ratio: Option<f64>) -> bool {
    if bit_depth != Some(24) {
        return false;
    }
    match lsb_zero_ratio {
        Some(ratio) => ratio > 0.999,
        None => false,
    }
}
