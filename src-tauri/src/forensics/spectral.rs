use rustfft::{num_complex::Complex, FftPlanner};
use serde::{Deserialize, Serialize};
use std::f32::consts::PI;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub enum SpectralVerdict {
    Pass,
    Suspect(String),
    Fail(String),
}

#[derive(Debug, Clone)]
pub struct SpectralAnalysis {
    pub verdict: SpectralVerdict,
    pub detected_cutoff_hz: Option<f32>,
    pub cliff_drop_db: Option<f32>,
    pub upper_floor_db: Option<f32>,
    pub spectrum_bins_db: Vec<f32>,
    pub max_freq_hz: f32,
}

const FFT_SIZE: usize = 4096;
const HOP_SIZE: usize = 2048;

fn blackman_harris_window(n: usize) -> Vec<f32> {
    let a0 = 0.35875_f32;
    let a1 = 0.48829_f32;
    let a2 = 0.14128_f32;
    let a3 = 0.01168_f32;
    (0..n)
        .map(|i| {
            let x = 2.0 * PI * (i as f32) / (n as f32);
            a0 - a1 * x.cos() + a2 * (2.0 * x).cos() - a3 * (3.0 * x).cos()
        })
        .collect()
}

fn band_power_db(power_slice: &[f64], ref_power: f64) -> f32 {
    if power_slice.is_empty() {
        return -120.0;
    }
    let mean_p = power_slice.iter().sum::<f64>() / (power_slice.len() as f64);
    let norm = (mean_p / ref_power).max(1e-14);
    (10.0 * norm.log10()) as f32
}

pub fn analyze_spectrum(mono_samples: &[f32], sample_rate: u32, codec: &str) -> SpectralAnalysis {
    let nyquist = sample_rate as f32 / 2.0;
    let half_bins = FFT_SIZE / 2;

    if mono_samples.len() < FFT_SIZE {
        return SpectralAnalysis {
            verdict: SpectralVerdict::Pass,
            detected_cutoff_hz: None,
            cliff_drop_db: None,
            upper_floor_db: None,
            spectrum_bins_db: vec![-90.0; 128],
            max_freq_hz: nyquist,
        };
    }

    let window = blackman_harris_window(FFT_SIZE);
    let mut planner = FftPlanner::<f32>::new();
    let fft = planner.plan_fft_forward(FFT_SIZE);

    let slice_len = (FFT_SIZE * 4).min(mono_samples.len());
    let fracs = [0.15_f32, 0.35, 0.50, 0.70, 0.85];
    let mut avg_power = vec![0.0_f64; half_bins];
    let mut frames_counted = 0usize;

    for frac in fracs {
        let center = ((mono_samples.len() as f32) * frac) as usize;
        let start = center
            .saturating_sub(slice_len / 2)
            .min(mono_samples.len().saturating_sub(slice_len));
        let slice = &mono_samples[start..start + slice_len];

        // Skip near-silent intros/outros
        let rms: f32 =
            (slice.iter().map(|s| s * s).sum::<f32>() / slice.len().max(1) as f32).sqrt();
        if rms < 0.002 {
            continue;
        }

        let mut pos = 0usize;
        while pos + FFT_SIZE <= slice.len() {
            let mut buf: Vec<Complex<f32>> = (0..FFT_SIZE)
                .map(|i| Complex::new(slice[pos + i] * window[i], 0.0))
                .collect();
            fft.process(&mut buf);
            for (b, c) in buf.iter().take(half_bins).enumerate() {
                avg_power[b] += c.norm_sqr() as f64;
            }
            frames_counted += 1;
            pos += HOP_SIZE;
        }
    }

    if frames_counted == 0 {
        return SpectralAnalysis {
            verdict: SpectralVerdict::Pass,
            detected_cutoff_hz: None,
            cliff_drop_db: None,
            upper_floor_db: None,
            spectrum_bins_db: vec![-90.0; 128],
            max_freq_hz: nyquist,
        };
    }

    let hz_per_bin = sample_rate as f32 / FFT_SIZE as f32;
    let bin_for_hz = |hz: f32| -> usize {
        ((hz / hz_per_bin).round() as usize).min(half_bins - 1)
    };

    // Reference peak in 100Hz..10kHz
    let ref_lo = bin_for_hz(100.0);
    let ref_hi = bin_for_hz(10_000.0).max(ref_lo + 1);
    let ref_power = avg_power[ref_lo..ref_hi]
        .iter()
        .copied()
        .fold(1e-18_f64, f64::max);

    let spectrum_db: Vec<f32> = avg_power
        .iter()
        .map(|&p| {
            let norm = (p / ref_power).max(1e-14);
            (10.0 * norm.log10()) as f32
        })
        .collect();

    // Downsample to 128 UI bins for SpectrogramModal
    let mut ui_bins = Vec::with_capacity(128);
    for i in 0..128 {
        let b0 = (i * half_bins) / 128;
        let b1 = (((i + 1) * half_bins) / 128).max(b0 + 1).min(half_bins);
        let peak = spectrum_db[b0..b1]
            .iter()
            .copied()
            .fold(-120.0_f32, f32::max);
        ui_bins.push(peak);
    }

    let is_lossless = matches!(codec, "flac" | "wav" | "alac" | "aiff");
    if !is_lossless {
        return SpectralAnalysis {
            verdict: SpectralVerdict::Pass,
            detected_cutoff_hz: None,
            cliff_drop_db: None,
            upper_floor_db: None,
            spectrum_bins_db: ui_bins,
            max_freq_hz: nyquist,
        };
    }

    // Helper: detect brickwall cliff around [band_lo, band_hi] using true band-averaged power
    // Guards against acoustic false positives by requiring BOTH:
    //  1) Active energy below the cutoff (> -65 dBFS)
    //  2) Sharp steep drop (>= min_drop_db across the transition)
    //  3) Flat dead digital floor above cutoff (<= max_above_db)
    let check_cliff = |below_lo: f32,
                       below_hi: f32,
                       above_lo: f32,
                       above_hi: f32,
                       max_above_db: f32,
                       min_drop_db: f32|
     -> Option<(f32, f32)> {
        if above_lo >= nyquist - 250.0 {
            return None;
        }
        let b0 = bin_for_hz(below_lo);
        let b1 = bin_for_hz(below_hi).max(b0 + 1);
        let a0 = bin_for_hz(above_lo);
        let a1 = bin_for_hz(above_hi.min(nyquist - 150.0)).max(a0 + 1);
        let lvl_below = band_power_db(&avg_power[b0..b1], ref_power);
        let lvl_above = band_power_db(&avg_power[a0..a1], ref_power);
        let drop = lvl_below - lvl_above;
        if lvl_below > -65.0 && lvl_above <= max_above_db && drop >= min_drop_db {
            Some((drop, lvl_above))
        } else {
            None
        }
    };

    // 1. Fake Hi-Res (96kHz / 192kHz / 88.2kHz container with CD-level cutoff at ~22-24kHz)
    if sample_rate > 48_000 {
        if let Some((drop, floor)) =
            check_cliff(18_000.0, 21_200.0, 24_800.0, nyquist - 1000.0, -68.0, 26.0)
        {
            return SpectralAnalysis {
                verdict: SpectralVerdict::Fail(
                    "FAKE_HIRES_UPSAMPLE: Container is >48kHz, but spectrum brickwalls at ~22-24kHz".to_string(),
                ),
                detected_cutoff_hz: Some(22_500.0),
                cliff_drop_db: Some(drop),
                upper_floor_db: Some(floor),
                spectrum_bins_db: ui_bins,
                max_freq_hz: nyquist,
            };
        }
    }

    // 2. Fake Lossless (128kbps MP3 transcode ~16kHz brickwall with true dead digital floor <= -72 dBFS)
    if let Some((drop, floor)) =
        check_cliff(13_500.0, 15_400.0, 16_800.0, 21_500.0, -72.0, 30.0)
    {
        return SpectralAnalysis {
            verdict: SpectralVerdict::Fail(
                "FAKE_LOSSLESS_TRANSCODE: Sharp ~16kHz brickwall (likely 128k MP3 transcode)".to_string(),
            ),
            detected_cutoff_hz: Some(16_000.0),
            cliff_drop_db: Some(drop),
            upper_floor_db: Some(floor),
            spectrum_bins_db: ui_bins,
            max_freq_hz: nyquist,
        };
    }

    // 3. Suspect ~19.8kHz cutoff (possible 320k transcode OR underground/rap master built from lossy beat)
    // Return Suspect instead of hard Fail on <=48kHz FLACs so Smart mode or 1-click approve can handle it
    if let Some((drop, floor)) =
        check_cliff(17_200.0, 19_000.0, 20_700.0, 22_000.0, -62.0, 26.0)
    {
        return SpectralAnalysis {
            verdict: SpectralVerdict::Suspect(
                "SUSPECT_19_8KHZ_CUTOFF: Sharp ~19.8kHz cutoff (possible 320k transcode or lossy-beat master — review or approve)".to_string(),
            ),
            detected_cutoff_hz: Some(19_800.0),
            cliff_drop_db: Some(drop),
            upper_floor_db: Some(floor),
            spectrum_bins_db: ui_bins,
            max_freq_hz: nyquist,
        };
    }

    SpectralAnalysis {
        verdict: SpectralVerdict::Pass,
        detected_cutoff_hz: None,
        cliff_drop_db: None,
        upper_floor_db: None,
        spectrum_bins_db: ui_bins,
        max_freq_hz: nyquist,
    }
}
