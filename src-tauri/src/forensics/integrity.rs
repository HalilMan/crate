use anyhow::{Context, Result};
use md5::{Digest, Md5};
use std::fs::File;
use std::io::{Read, SeekFrom};
use std::path::Path;
use std::time::{Duration, Instant};
use symphonia::core::audio::SampleBuffer;
use symphonia::core::codecs::{DecoderOptions, CODEC_TYPE_NULL};
use symphonia::core::errors::Error as SymphoniaError;
use symphonia::core::formats::FormatOptions;
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::MetadataOptions;
use symphonia::core::probe::Hint;

#[derive(Debug, Clone)]
pub struct DecodedAudio {
    pub codec: String,
    pub sample_rate: u32,
    pub channels: usize,
    pub bit_depth: Option<u32>,
    /// Mono-mixed samples normalized in [-1.0, 1.0] for FFT spectral analysis
    pub mono_samples: Vec<f32>,
    /// Raw 24-bit integer LSBs checked for zero-padding (stored as sample & 0xFF)
    pub lsb_zero_ratio: Option<f64>,
    /// Embedded FLAC STREAMINFO MD5 check (None if non-FLAC or MD5 all zeros)
    pub md5_valid: Option<bool>,
}

/// Reads the 16-byte MD5 signature from a FLAC STREAMINFO block if present and non-zero.
fn read_flac_streaminfo_md5(path: &Path) -> Option<[u8; 16]> {
    let mut f = File::open(path).ok()?;
    let mut header = [0u8; 42];
    f.read_exact(&mut header).ok()?;
    if &header[0..4] != b"fLaC" {
        return None;
    }
    // Metadata block 0 must be STREAMINFO (type 0) -> bytes 4..8 block header, 8..42 STREAMINFO (34 bytes),
    // last 16 bytes of STREAMINFO (offset 26..42) are the MD5 signature.
    let block_type = header[4] & 0x7F;
    if block_type != 0 {
        return None;
    }
    let mut md5 = [0u8; 16];
    md5.copy_from_slice(&header[26..42]);
    if md5.iter().all(|&b| b == 0) {
        None
    } else {
        Some(md5)
    }
}

/// Decodes the audio file completely via Symphonia, checking frame integrity,
/// FLAC MD5 checksum, and 24-bit zero-padding statistics.
pub fn decode_and_verify_integrity(path: &Path) -> Result<DecodedAudio> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let expected_flac_md5 = if ext == "flac" {
        read_flac_streaminfo_md5(path)
    } else {
        None
    };

    let file = File::open(path).with_context(|| format!("open audio file {:?}", path))?;
    let mss = MediaSourceStream::new(Box::new(file), Default::default());

    let mut hint = Hint::new();
    if !ext.is_empty() {
        hint.with_extension(&ext);
    }

    let probed = symphonia::default::get_probe()
        .format(
            &hint,
            mss,
            &FormatOptions::default(),
            &MetadataOptions::default(),
        )
        .context("unsupported or corrupt audio container")?;

    let mut format = probed.format;
    let track = format
        .tracks()
        .iter()
        .find(|t| t.codec_params.codec != CODEC_TYPE_NULL)
        .ok_or_else(|| anyhow::anyhow!("no playable audio track found"))?
        .clone();

    let track_id = track.id;
    let sample_rate = track.codec_params.sample_rate.unwrap_or(44100);
    let channels = track.codec_params.channels.map(|c| c.count()).unwrap_or(2);
    let bit_depth = track.codec_params.bits_per_sample;

    let mut decoder = symphonia::default::get_codecs()
        .make(&track.codec_params, &DecoderOptions::default())
        .context("create audio decoder")?;

    let mut md5_hasher = expected_flac_md5.map(|_| Md5::new());
    let mut mono_samples: Vec<f32> = Vec::new();
    let mut non_silent_24: u64 = 0;
    let mut zero_lsb_24: u64 = 0;

    let mut sample_buf_f32: Option<SampleBuffer<f32>> = None;
    let mut sample_buf_i32: Option<SampleBuffer<i32>> = None;

    const MAX_RESETS: u32 = 16;
    const DECODE_DEADLINE: Duration = Duration::from_secs(20);
    let decode_started = Instant::now();
    let mut reset_count: u32 = 0;

    loop {
        if decode_started.elapsed() > DECODE_DEADLINE {
            return Err(anyhow::anyhow!(
                "DSP_DECODE_TIMEOUT: audio decode exceeded 20s deadline"
            ));
        }

        let packet = match format.next_packet() {
            Ok(p) => p,
            Err(SymphoniaError::IoError(e)) if e.kind() == std::io::ErrorKind::UnexpectedEof => {
                break;
            }
            Err(SymphoniaError::ResetRequired) => {
                reset_count += 1;
                if reset_count > MAX_RESETS {
                    return Err(anyhow::anyhow!(
                        "DSP_DECODE_RESET_LOOP: exceeded {} codec resets",
                        MAX_RESETS
                    ));
                }
                decoder.reset();
                continue;
            }
            Err(e) => return Err(anyhow::anyhow!("container read error: {}", e)),
        };

        if packet.track_id() != track_id {
            continue;
        }

        let decoded = decoder.decode(&packet).context("corrupt audio frame")?;
        let spec = *decoded.spec();
        let ch_count = spec.channels.count().max(1);
        let frames = decoded.frames();

        // Update FLAC MD5 & 24-bit LSB check using i32 samples (Symphonia scales i32 to 32-bit MSBs or native?
        // Note: copy_interleaved_ref::<i32> shifts 16-bit/24-bit samples up to 32-bit MSB in Symphonia!
        // So for 24-bit PCM in Symphonia i32: original 24-bit value is `(s >> 8)`.
        // For 16-bit PCM in Symphonia i32: original 16-bit value is `(s >> 16)`.)
        if md5_hasher.is_some() || bit_depth == Some(24) {
            if sample_buf_i32
                .as_ref()
                .map(|b| b.capacity() < frames * ch_count)
                .unwrap_or(true)
            {
                sample_buf_i32 = Some(SampleBuffer::<i32>::new(frames as u64, spec));
            }
            let buf_i = sample_buf_i32.as_mut().unwrap();
            buf_i.copy_interleaved_ref(decoded.clone());
            let ints = buf_i.samples();

            if bit_depth == Some(24) {
                for &s in ints {
                    let s24 = s >> 8;
                    if s24.abs() > 256 {
                        non_silent_24 += 1;
                        if (s24 & 0xFF) == 0 {
                            zero_lsb_24 += 1;
                        }
                    }
                }
            }

            if let Some(hasher) = md5_hasher.as_mut() {
                match bit_depth.unwrap_or(16) {
                    16 => {
                        let mut bytes = Vec::with_capacity(ints.len() * 2);
                        for &s in ints {
                            let s16 = (s >> 16) as i16;
                            bytes.extend_from_slice(&s16.to_le_bytes());
                        }
                        hasher.update(&bytes);
                    }
                    24 => {
                        let mut bytes = Vec::with_capacity(ints.len() * 3);
                        for &s in ints {
                            let s24 = s >> 8;
                            let le = s24.to_le_bytes();
                            bytes.extend_from_slice(&le[0..3]);
                        }
                        hasher.update(&bytes);
                    }
                    _ => {}
                }
            }
        }

        if sample_buf_f32
            .as_ref()
            .map(|b| b.capacity() < frames * ch_count)
            .unwrap_or(true)
        {
            sample_buf_f32 = Some(SampleBuffer::<f32>::new(frames as u64, spec));
        }
        let buf_f = sample_buf_f32.as_mut().unwrap();
        buf_f.copy_interleaved_ref(decoded);
        let floats = buf_f.samples();
        for frame in floats.chunks_exact(ch_count) {
            let sum: f32 = frame.iter().copied().sum();
            mono_samples.push(sum / ch_count as f32);
        }
    }

    let md5_valid = match (expected_flac_md5, md5_hasher) {
        (Some(exp), Some(hasher)) if matches!(bit_depth, Some(16) | Some(24)) => {
            let actual: [u8; 16] = hasher.finalize().into();
            Some(actual == exp)
        }
        _ => None,
    };

    let lsb_zero_ratio = if bit_depth == Some(24) && non_silent_24 >= 4096 {
        Some(zero_lsb_24 as f64 / non_silent_24 as f64)
    } else {
        None
    };

    // Keep unused import warning away if Seek isn't used elsewhere
    let _ = SeekFrom::Start(0);

    Ok(DecodedAudio {
        codec: ext,
        sample_rate,
        channels,
        bit_depth,
        mono_samples,
        lsb_zero_ratio,
        md5_valid,
    })
}
