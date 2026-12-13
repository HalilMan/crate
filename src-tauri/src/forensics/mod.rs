pub mod bitdepth;
pub mod identity;
pub mod integrity;
pub mod spectral;

use anyhow::Result;
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub enum VerdictKind {
    Pass,
    Suspect,
    Fail,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ForensicsReport {
    pub verdict: VerdictKind,
    pub reason: Option<String>,
    pub codec: String,
    pub bit_depth: Option<u32>,
    pub sample_rate: Option<u32>,
    pub md5_valid: Option<bool>,
    pub zero_padded_ratio: Option<f64>,
    pub detected_cutoff_hz: Option<f32>,
    pub cliff_drop_db: Option<f32>,
    pub upper_floor_db: Option<f32>,
    pub spectrum_bins_db: Vec<f32>,
    pub max_freq_hz: f32,
}

impl ForensicsReport {
    pub fn recommended_quality_tier(&self) -> &'static str {
        let is_lossless = matches!(self.codec.as_str(), "flac" | "wav" | "alac" | "aiff");
        if !is_lossless {
            return "lossy_upgradeable";
        }
        match self.verdict {
            VerdictKind::Fail | VerdictKind::Suspect => "suspect",
            VerdictKind::Pass => {
                if self.bit_depth.unwrap_or(16) >= 24 || self.sample_rate.unwrap_or(44100) > 48000 {
                    "hires_verified"
                } else {
                    "cd_verified"
                }
            }
        }
    }
}

pub fn audit_audio_file(path: &Path) -> Result<ForensicsReport> {
    let decoded = integrity::decode_and_verify_integrity(path)?;

    if decoded.md5_valid == Some(false) {
        return Ok(ForensicsReport {
            verdict: VerdictKind::Fail,
            reason: Some("CORRUPT_FLAC_MD5: Decoded PCM does not match FLAC STREAMINFO MD5".to_string()),
            codec: decoded.codec,
            bit_depth: decoded.bit_depth,
            sample_rate: Some(decoded.sample_rate),
            md5_valid: Some(false),
            zero_padded_ratio: decoded.lsb_zero_ratio,
            detected_cutoff_hz: None,
            cliff_drop_db: None,
            upper_floor_db: None,
            spectrum_bins_db: vec![-90.0; 128],
            max_freq_hz: decoded.sample_rate as f32 / 2.0,
        });
    }

    if bitdepth::is_zero_padded_24bit(decoded.bit_depth, decoded.lsb_zero_ratio) {
        return Ok(ForensicsReport {
            verdict: VerdictKind::Fail,
            reason: Some("FAKE_24BIT_ZEROPADDED: 24-bit container has >99.9% zeroed bottom 8 bits".to_string()),
            codec: decoded.codec,
            bit_depth: decoded.bit_depth,
            sample_rate: Some(decoded.sample_rate),
            md5_valid: decoded.md5_valid,
            zero_padded_ratio: decoded.lsb_zero_ratio,
            detected_cutoff_hz: None,
            cliff_drop_db: None,
            upper_floor_db: None,
            spectrum_bins_db: vec![-90.0; 128],
            max_freq_hz: decoded.sample_rate as f32 / 2.0,
        });
    }

    let spec = spectral::analyze_spectrum(&decoded.mono_samples, decoded.sample_rate, &decoded.codec);
    let (verdict, reason) = match spec.verdict {
        spectral::SpectralVerdict::Pass => (VerdictKind::Pass, None),
        spectral::SpectralVerdict::Suspect(r) => (VerdictKind::Suspect, Some(r)),
        spectral::SpectralVerdict::Fail(r) => (VerdictKind::Fail, Some(r)),
    };

    Ok(ForensicsReport {
        verdict,
        reason,
        codec: decoded.codec,
        bit_depth: decoded.bit_depth,
        sample_rate: Some(decoded.sample_rate),
        md5_valid: decoded.md5_valid,
        zero_padded_ratio: decoded.lsb_zero_ratio,
        detected_cutoff_hz: spec.detected_cutoff_hz,
        cliff_drop_db: spec.cliff_drop_db,
        upper_floor_db: spec.upper_floor_db,
        spectrum_bins_db: spec.spectrum_bins_db,
        max_freq_hz: spec.max_freq_hz,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f32::consts::PI;

    fn write_wav_pcm(path: &Path, sample_rate: u32, bit_depth: u16, samples: &[i32]) {
        use std::io::Write;
        let mut f = std::fs::File::create(path).unwrap();
        let bytes_per_sample = (bit_depth / 8) as u32;
        let data_len = (samples.len() as u32) * bytes_per_sample;
        let riff_len = 36 + data_len;
        f.write_all(b"RIFF").unwrap();
        f.write_all(&riff_len.to_le_bytes()).unwrap();
        f.write_all(b"WAVE").unwrap();
        f.write_all(b"fmt ").unwrap();
        f.write_all(&16u32.to_le_bytes()).unwrap();
        f.write_all(&1u16.to_le_bytes()).unwrap(); // PCM
        f.write_all(&1u16.to_le_bytes()).unwrap(); // Mono
        f.write_all(&sample_rate.to_le_bytes()).unwrap();
        f.write_all(&(sample_rate * bytes_per_sample).to_le_bytes()).unwrap();
        f.write_all(&(bytes_per_sample as u16).to_le_bytes()).unwrap();
        f.write_all(&bit_depth.to_le_bytes()).unwrap();
        f.write_all(b"data").unwrap();
        f.write_all(&data_len.to_le_bytes()).unwrap();
        for &s in samples {
            if bit_depth == 16 {
                f.write_all(&(s as i16).to_le_bytes()).unwrap();
            } else {
                let le = s.to_le_bytes();
                f.write_all(&le[0..3]).unwrap();
            }
        }
    }

    fn synth_multitone_plus_noise(
        sr: u32,
        secs: f32,
        max_freq: f32,
        amplitude: f32,
        rolloff_gentle: bool,
    ) -> Vec<f32> {
        let n = (sr as f32 * secs) as usize;
        let mut out = vec![0.0_f64; n];
        // Dense harmonic comb every 250 Hz up to max_freq (f64 phase avoids f32 quantization floor)
        let mut freq = 250.0_f64;
        let mut k = 1u32;
        while freq <= max_freq as f64 {
            let weight = if rolloff_gentle {
                (-((freq - 12000.0).max(0.0)) / 3200.0).exp()
            } else {
                1.0
            };
            for (i, sample) in out.iter_mut().enumerate() {
                let t = i as f64 / sr as f64;
                *sample += (amplitude as f64)
                    * 0.04
                    * weight
                    * (2.0 * std::f64::consts::PI * freq * t + k as f64).sin();
            }
            freq += 250.0;
            k += 1;
        }
        out.into_iter().map(|v| v as f32).collect()
    }

    #[test]
    fn spectral_passes_genuine_cd_and_hires_and_rejects_fakes() {
        // 1. Clean 16/44.1 up to 21.5 kHz -> Pass
        let cd = synth_multitone_plus_noise(44100, 3.0, 21_500.0, 0.5, false);
        let r_cd = spectral::analyze_spectrum(&cd, 44100, "flac");
        assert_eq!(r_cd.verdict, spectral::SpectralVerdict::Pass);

        // 2. Clean 24/96 up to 44 kHz -> Pass
        let hires = synth_multitone_plus_noise(96000, 2.0, 44_000.0, 0.5, false);
        let r_hr = spectral::analyze_spectrum(&hires, 96000, "flac");
        assert_eq!(r_hr.verdict, spectral::SpectralVerdict::Pass);

        // 3. Upsampled 44.1 -> 96kHz (energy stops at 21 kHz in 96kHz container) -> Fail
        let fake_hr = synth_multitone_plus_noise(96000, 2.0, 21_000.0, 0.5, false);
        let r_fhr = spectral::analyze_spectrum(&fake_hr, 96000, "flac");
        assert!(
            matches!(r_fhr.verdict, spectral::SpectralVerdict::Fail(ref m) if m.contains("FAKE_HIRES_UPSAMPLE")),
            "expected FAKE_HIRES_UPSAMPLE, got {:?}",
            r_fhr
        );

        // 4. 128k MP3 transcode (stops at 15.2 kHz) -> Fail
        let fake_128 = synth_multitone_plus_noise(44100, 3.0, 15_200.0, 0.5, false);
        let r_128 = spectral::analyze_spectrum(&fake_128, 44100, "flac");
        assert!(matches!(r_128.verdict, spectral::SpectralVerdict::Fail(ref m) if m.contains("FAKE_LOSSLESS_TRANSCODE")));

        // 5. ~19.8kHz cutoff (possible 320k MP3 transcode or lossy-beat master) -> Suspect (1-click approvable)
        let fake_320 = synth_multitone_plus_noise(44100, 3.0, 19_000.0, 0.5, false);
        let r_320 = spectral::analyze_spectrum(&fake_320, 44100, "flac");
        assert!(matches!(r_320.verdict, spectral::SpectralVerdict::Suspect(ref m) if m.contains("SUSPECT_19_8KHZ_CUTOFF")));

        // 6. Warm acoustic gentle rolloff -> Must NOT false-positive
        let acoustic = synth_multitone_plus_noise(44100, 3.0, 21_500.0, 0.5, true);
        let r_ac = spectral::analyze_spectrum(&acoustic, 44100, "flac");
        assert_eq!(r_ac.verdict, spectral::SpectralVerdict::Pass);

        // 7. Dark bass-heavy mix (~ -54 dBFS air above 16 kHz, not dead digital silence) -> Pass
        let base = synth_multitone_plus_noise(44100, 3.0, 15_200.0, 0.5, false);
        let mut dark = base.clone();
        // Add subtle top-end air (~ -54 dB relative to 250..15k comb) across 17k..21.5k
        let mut hf = 17_000.0_f32;
        while hf <= 21_500.0 {
            for (i, sample) in dark.iter_mut().enumerate() {
                let t = i as f32 / 44100.0;
                *sample += 0.00018 * (2.0 * PI * hf * t).sin();
            }
            hf += 350.0;
        }
        let r_dark = spectral::analyze_spectrum(&dark, 44100, "flac");
        assert_eq!(r_dark.verdict, spectral::SpectralVerdict::Pass);
    }

    #[test]
    fn zero_padded_24bit_wav_is_detected() {
        let dir = std::env::temp_dir().join(format!("mm_forensics_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let wav_path = dir.join("fake24.wav");

        // 16-bit audio shifted left by 8 bits into 24-bit container (bottom 8 bits all zero)
        let floats = synth_multitone_plus_noise(44100, 1.5, 20_000.0, 0.4, false);
        let padded: Vec<i32> = floats
            .iter()
            .map(|&f| (((f * 30000.0) as i16) as i32) << 8)
            .collect();
        write_wav_pcm(&wav_path, 44100, 24, &padded);

        let report = audit_audio_file(&wav_path).unwrap();
        assert_eq!(report.verdict, VerdictKind::Fail);
        assert!(report.reason.unwrap().contains("FAKE_24BIT_ZEROPADDED"));

        let _ = std::fs::remove_dir_all(&dir);
    }
}
