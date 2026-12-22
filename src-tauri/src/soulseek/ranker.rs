use crate::missing::diff::{fuzzy_similarity, normalize_title};
use crate::soulseek::client::SlskdSearchResponse;
use crate::soulseek::query::{extract_distinctive_artist_token, is_supported_audio_ext};
use chrono::Utc;
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::OnceLock;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct PeerReputation {
    pub username: String,
    pub avg_speed_bps: i64,
    pub completed_count: i64,
    pub stall_count: i64,
    pub fake_count: i64,
    #[serde(default)]
    pub reject_count: i64,
    #[serde(default)]
    pub cooldown_until: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RankedCandidate {
    pub username: String,
    pub filename: String,
    pub directory: String,
    pub size: i64,
    pub codec: String,
    pub bit_depth: Option<i64>,
    pub sample_rate: Option<i64>,
    pub bitrate_kbps: Option<i64>,
    pub duration_sec: Option<i64>,
    pub has_free_slot: bool,
    pub queue_length: i64,
    pub upload_speed_bps: i64,
    pub score: f64,
    pub is_outlier_suspect: bool,
    pub is_lossy: bool,
    #[serde(default)]
    pub title_similarity: f64,
    #[serde(default)]
    pub duration_diff_sec: Option<i64>,
    #[serde(default)]
    pub is_fallback_match: bool,
    #[serde(default)]
    pub quality_tier: u8,
    #[serde(default)]
    pub peer_fake_count: i64,
    #[serde(default)]
    pub artist_match: bool,
    #[serde(default)]
    pub peer_reject_count: i64,
    #[serde(default)]
    pub peer_on_cooldown: bool,
    #[serde(default)]
    pub peer_unreliable: bool,
}

pub fn truncate_candidates_preserving_artist(candidates: &mut Vec<RankedCandidate>, cap: usize) {
    if candidates.len() <= cap {
        return;
    }
    let mut artist_matched: Vec<RankedCandidate> = Vec::new();
    let mut others: Vec<RankedCandidate> = Vec::new();
    for c in candidates.drain(..) {
        if c.artist_match {
            artist_matched.push(c);
        } else {
            others.push(c);
        }
    }
    artist_matched.truncate(cap);
    let rem = cap.saturating_sub(artist_matched.len());
    artist_matched.extend(others.into_iter().take(rem));
    *candidates = artist_matched;
}

#[derive(Debug, Clone)]
pub struct RankResult {
    pub swarm_ceiling_label: String,
    pub candidates: Vec<RankedCandidate>,
}

fn file_ext(path: &str) -> String {
    path.rsplit('.')
        .next()
        .unwrap_or("")
        .to_ascii_lowercase()
}

fn parent_dir(path: &str) -> String {
    if let Some((dir, _)) = path.rsplit_once(['\\', '/']) {
        dir.to_string()
    } else {
        String::new()
    }
}

fn leading_track_num_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"^(?:[dD](?:isc|isk)?\s*\d+\s*[-_.\s]+)?(?:\d{1,2}\s*[-–]\s*)?\d{1,3}(?:\s*[-–._]\s*|\s+)").unwrap()
    })
}

pub fn strip_leading_track_num(stem: &str) -> String {
    let trimmed = stem.trim();
    let stripped = leading_track_num_regex().replace(trimmed, "");
    let s = stripped.trim();
    if s.is_empty() {
        trimmed.to_string()
    } else {
        s.to_string()
    }
}

pub fn is_various_artists(artist: &str) -> bool {
    let na = normalize_title(artist);
    matches!(
        na.as_str(),
        "various artists"
            | "various"
            | "va"
            | "soundtrack"
            | "original soundtrack"
            | "ost"
            | "compilation"
    )
}

pub fn has_word_sequence(haystack_norm: &str, needle_norm: &str) -> bool {
    let hay_words: Vec<&str> = haystack_norm.split_whitespace().collect();
    let needle_words: Vec<&str> = needle_norm.split_whitespace().collect();
    if needle_words.is_empty() || hay_words.len() < needle_words.len() {
        return false;
    }
    hay_words
        .windows(needle_words.len())
        .any(|w| w == needle_words.as_slice())
}

pub fn path_matches_artist(dir: &str, filename_stem: &str, target_artist: &str) -> bool {
    let na = normalize_title(target_artist);
    if na.is_empty() || na == "soulseek direct" || is_various_artists(&na) {
        return true;
    }

    let mut norm_segments: Vec<String> = dir
        .split(['\\', '/'])
        .map(normalize_title)
        .filter(|s| !s.is_empty())
        .collect();
    let stem_norm = normalize_title(filename_stem);
    if !stem_norm.is_empty() {
        norm_segments.push(stem_norm);
    }

    if norm_segments.is_empty() {
        return false;
    }

    let combined_spaced = norm_segments.join(" ");
    let all_words: Vec<&str> = combined_spaced.split_whitespace().collect();

    // Short artist names (<= 3 normalized chars, e.g. "Pz'" -> "pz", "SZA", "U2", "JID")
    // MUST match on whole path-segment or whole-word boundary — never inside "Clipz" or "Top Zero".
    if na.len() <= 3 {
        return norm_segments.iter().any(|seg| seg == &na)
            || all_words.iter().any(|w| *w == na.as_str());
    }

    if has_word_sequence(&combined_spaced, &na) {
        return true;
    }

    let na_collapsed = na.replace(' ', "");
    if na_collapsed.len() >= 5 {
        let combined_collapsed = combined_spaced.replace(' ', "");
        if combined_collapsed.contains(&na_collapsed) {
            return true;
        }
    }

    if let Some(tok) = extract_distinctive_artist_token(target_artist) {
        if tok.len() >= 4 && all_words.iter().any(|w| *w == tok.as_str()) {
            return true;
        }
    }

    false
}

fn file_stem(path: &str) -> String {
    let base = path.rsplit(['\\', '/']).next().unwrap_or(path);
    base.rsplit_once('.').map(|(s, _)| s).unwrap_or(base).to_string()
}

pub fn rank_search_responses(
    responses: &[SlskdSearchResponse],
    target_artist: Option<&str>,
    target_track: Option<&str>,
    target_album: Option<&str>,
    target_duration_ms: Option<i64>,
    prefer_hires_24bit: bool,
    allow_lossy_fallback: bool,
    reputations: &HashMap<String, PeerReputation>,
) -> RankResult {
    struct RawHit<'a> {
        resp: &'a SlskdSearchResponse,
        filename: &'a str,
        dir: String,
        codec: String,
        is_lossless: bool,
        bit_depth: Option<i64>,
        sample_rate: Option<i64>,
        bitrate: Option<i64>,
        duration_sec: Option<i64>,
        duration_diff_sec: Option<i64>,
        size: i64,
        title_sim: f64,
        album_sim: f64,
        artist_match: bool,
        is_fallback_match: bool,
    }

    let norm_artist = target_artist
        .map(normalize_title)
        .filter(|s| !s.is_empty() && s != "soulseek direct");
    let requires_artist = norm_artist
        .as_deref()
        .map(|na| !is_various_artists(na))
        .unwrap_or(false);
    let norm_track = target_track.map(normalize_title);
    let norm_album = target_album.map(normalize_title);

    let mut seen_keys = std::collections::HashSet::new();
    let mut hits: Vec<RawHit<'_>> = Vec::new();
    for resp in responses {
        for f in &resp.files {
            if f.is_locked || !is_supported_audio_ext(&f.filename) {
                continue;
            }
            if !seen_keys.insert((resp.username.as_str(), f.filename.as_str())) {
                continue;
            }
            let duration_diff_sec = match (target_duration_ms, f.length) {
                (Some(tdur_ms), Some(fdur_s)) if tdur_ms > 0 && fdur_s > 0 => {
                    Some((tdur_ms / 1000).abs_diff(fdur_s).min(i64::MAX as u64) as i64)
                }
                _ => None,
            };
            let codec = f
                .extension
                .as_deref()
                .map(|e| e.trim_start_matches('.').to_ascii_lowercase())
                .filter(|e| !e.is_empty())
                .unwrap_or_else(|| file_ext(&f.filename));
            let is_lossless = matches!(codec.as_str(), "flac" | "wav" | "alac" | "aiff");

            let stem_raw = file_stem(&f.filename);
            let stem_norm = normalize_title(&stem_raw);
            let stem_clean = normalize_title(&strip_leading_track_num(&stem_raw));
            let dir = parent_dir(&f.filename);
            let dir_norm = normalize_title(&dir);

            let artist_match = match target_artist {
                Some(ta) if norm_artist.is_some() => path_matches_artist(&dir, &stem_raw, ta),
                _ => true,
            };

            // Compute title_sim strictly against filename stem ONLY (never parent dir names)
            let title_sim = match norm_track.as_deref() {
                Some(nt) if !nt.is_empty() => {
                    if stem_clean == nt
                        || has_word_sequence(&stem_clean, nt)
                        || has_word_sequence(&stem_norm, nt)
                    {
                        1.0
                    } else if nt.len() <= 3 {
                        fuzzy_similarity(nt, &stem_clean)
                    } else if stem_clean.contains(nt) || stem_norm.contains(nt) {
                        0.95
                    } else {
                        fuzzy_similarity(nt, &stem_clean).max(fuzzy_similarity(nt, &stem_norm))
                    }
                }
                _ => 1.0,
            };

            let album_sim = match norm_album.as_deref() {
                Some(na) if !na.is_empty() => {
                    if dir_norm.contains(na) {
                        1.0
                    } else {
                        fuzzy_similarity(na, &dir_norm)
                    }
                }
                _ => 0.5,
            };

            // Never bypass artist_match via album_sim
            let is_fallback_match = (norm_track.is_some() && title_sim < 0.60)
                || duration_diff_sec.map(|d| d > 10).unwrap_or(false)
                || (requires_artist && !artist_match);

            hits.push(RawHit {
                resp,
                filename: &f.filename,
                dir,
                codec,
                is_lossless,
                bit_depth: f.bit_depth,
                sample_rate: f.sample_rate,
                bitrate: f.bit_rate,
                duration_sec: f.length,
                duration_diff_sec,
                size: f.size,
                title_sim,
                album_sim,
                artist_match,
                is_fallback_match,
            });
        }
    }

    // Swarm Consensus Quality Ceiling:
    // Never let wrong-artist fallback FLACs set the lossless ceiling when requires_artist is true.
    let consensus_pool: Vec<&RawHit<'_>> = hits
        .iter()
        .filter(|h| !requires_artist || h.artist_match)
        .collect();
    let primary_lossless: Vec<&RawHit<'_>> = consensus_pool
        .iter()
        .copied()
        .filter(|h| h.is_lossless && !h.is_fallback_match)
        .collect();
    let lossless_hits: Vec<&RawHit<'_>> = if !primary_lossless.is_empty() {
        primary_lossless
    } else {
        consensus_pool
            .into_iter()
            .filter(|h| h.is_lossless)
            .collect()
    };
    let mut tier_counts: HashMap<(i64, i64), usize> = HashMap::new();
    for h in &lossless_hits {
        let bd = h.bit_depth.unwrap_or(16);
        let sr = h.sample_rate.unwrap_or(44100);
        *tier_counts.entry((bd, sr)).or_insert(0) += 1;
    }

    let total_lossless = lossless_hits.len();
    let cd_count = tier_counts
        .iter()
        .filter(|((bd, sr), _)| *bd <= 16 && *sr <= 48000)
        .map(|(_, c)| *c)
        .sum::<usize>();
    let hires_count = tier_counts
        .iter()
        .filter(|((bd, sr), _)| *bd >= 24 || *sr > 48000)
        .map(|(_, c)| *c)
        .sum::<usize>();

    // If >= 3 lossless peers exist and >= 75% are 16-bit while <= 1 isolated peer is 24-bit,
    // treat that lone 24-bit peer as a suspicious upsample outlier.
    let cap_to_16bit = total_lossless >= 3
        && (cd_count as f64 / total_lossless as f64) >= 0.75
        && hires_count <= 1;

    let want_hires_tier0 =
        !cap_to_16bit && prefer_hires_24bit && (hires_count >= 2 || (hires_count >= 1 && cd_count == 0));

    let swarm_ceiling_label = if total_lossless == 0 {
        if hits.is_empty() {
            "No matching peers".to_string()
        } else {
            "Lossy only (320k/best fallback)".to_string()
        }
    } else if want_hires_tier0 {
        "24-bit Hi-Res confirmed by swarm".to_string()
    } else {
        "16-bit / 44.1kHz CD Lossless".to_string()
    };

    let has_any_lossless = total_lossless > 0;
    let now_ts = Utc::now().timestamp();
    let mut ranked: Vec<RankedCandidate> = Vec::with_capacity(hits.len());

    for h in hits {
        if !h.is_lossless && has_any_lossless && !allow_lossy_fallback {
            continue;
        }

        let is_hires = h.is_lossless
            && (h.bit_depth.unwrap_or(16) >= 24 || h.sample_rate.unwrap_or(44100) > 48000);
        let is_outlier_suspect = cap_to_16bit && is_hires;

        let quality_tier: u8 = if h.is_fallback_match {
            3
        } else if h.is_lossless && is_outlier_suspect {
            3
        } else if h.is_lossless {
            if want_hires_tier0 {
                if is_hires { 0 } else { 1 }
            } else if !is_hires {
                0
            } else {
                1
            }
        } else {
            2
        };

        let rep = reputations.get(&h.resp.username);
        let peer_fake_count = rep.map(|r| r.fake_count).unwrap_or(0);
        let peer_reject_count = rep.map(|r| r.reject_count).unwrap_or(0);
        let peer_on_cooldown = rep.map(|r| r.cooldown_until > now_ts).unwrap_or(false);
        let stall_count = rep.map(|r| r.stall_count).unwrap_or(0);
        let completed_count = rep.map(|r| r.completed_count).unwrap_or(0);
        let peer_unreliable = completed_count == 0 && (peer_reject_count + stall_count) >= 2;
        let eff_speed = rep
            .map(|r| r.avg_speed_bps.max(h.resp.upload_speed))
            .unwrap_or(h.resp.upload_speed)
            .max(1);

        // Monotonic UI display score aligned with strict tiered sorting
        let tier_base = match quality_tier {
            0 => 1000.0,
            1 => 750.0,
            2 => 500.0,
            _ => 200.0,
        };
        let slot_bonus = if h.resp.has_free_upload_slot {
            150.0
        } else {
            (75.0 - (h.resp.queue_length as f64)).max(0.0)
        };
        let speed_bonus = (((eff_speed as f64) / 1024.0).ln_1p() / (20_000.0_f64).ln_1p()) * 50.0;
        let rep_penalty = (peer_fake_count as f64) * 500.0
            + (peer_reject_count as f64) * 40.0
            + (stall_count as f64) * 5.0
            + if peer_on_cooldown { 600.0 } else { 0.0 };
        let score = tier_base
            + slot_bonus
            + speed_bonus.min(50.0)
            - rep_penalty
            + h.album_sim * 5.0
            + if h.artist_match { 25.0 } else { -100.0 };

        ranked.push(RankedCandidate {
            username: h.resp.username.clone(),
            filename: h.filename.to_string(),
            directory: h.dir,
            size: h.size,
            codec: h.codec,
            bit_depth: h.bit_depth,
            sample_rate: h.sample_rate,
            bitrate_kbps: h.bitrate,
            duration_sec: h.duration_sec,
            has_free_slot: h.resp.has_free_upload_slot,
            queue_length: h.resp.queue_length,
            upload_speed_bps: h.resp.upload_speed,
            score,
            is_outlier_suspect,
            is_lossy: !h.is_lossless,
            title_similarity: h.title_sim,
            duration_diff_sec: h.duration_diff_sec,
            is_fallback_match: h.is_fallback_match,
            quality_tier,
            peer_fake_count,
            artist_match: h.artist_match,
            peer_reject_count,
            peer_on_cooldown,
            peer_unreliable,
        });
    }

    ranked.sort_by(|a, b| {
        a.quality_tier
            .cmp(&b.quality_tier)
            .then_with(|| {
                if a.quality_tier >= 3 {
                    b.artist_match
                        .cmp(&a.artist_match)
                        .then_with(|| {
                            b.title_similarity
                                .partial_cmp(&a.title_similarity)
                                .unwrap_or(std::cmp::Ordering::Equal)
                        })
                } else {
                    std::cmp::Ordering::Equal
                }
            })
            .then_with(|| (a.peer_fake_count > 0).cmp(&(b.peer_fake_count > 0)))
            .then_with(|| a.peer_on_cooldown.cmp(&b.peer_on_cooldown))
            .then_with(|| a.peer_unreliable.cmp(&b.peer_unreliable))
            .then_with(|| a.peer_fake_count.cmp(&b.peer_fake_count))
            .then_with(|| b.has_free_slot.cmp(&a.has_free_slot))
            .then_with(|| {
                if a.has_free_slot {
                    b.upload_speed_bps.cmp(&a.upload_speed_bps)
                } else {
                    a.queue_length
                        .cmp(&b.queue_length)
                        .then_with(|| b.upload_speed_bps.cmp(&a.upload_speed_bps))
                }
            })
            .then_with(|| b.bitrate_kbps.unwrap_or(0).cmp(&a.bitrate_kbps.unwrap_or(0)))
            .then_with(|| {
                b.title_similarity
                    .partial_cmp(&a.title_similarity)
                    .unwrap_or(std::cmp::Ordering::Equal)
            })
            .then_with(|| {
                a.duration_diff_sec
                    .unwrap_or(i64::MAX)
                    .cmp(&b.duration_diff_sec.unwrap_or(i64::MAX))
            })
    });

    RankResult {
        swarm_ceiling_label,
        candidates: ranked,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::soulseek::client::SlskdFileEntry;

    fn make_resp(user: &str, free: bool, queue: i64, speed: i64, bd: i64, sr: i64) -> SlskdSearchResponse {
        SlskdSearchResponse {
            username: user.to_string(),
            has_free_upload_slot: free,
            queue_length: queue,
            upload_speed: speed,
            files: vec![SlskdFileEntry {
                filename: format!("Music\\Kendrick Lamar\\GNX\\01 - wacced out murals.flac"),
                size: 30_000_000,
                bit_rate: None,
                bit_depth: Some(bd),
                sample_rate: Some(sr),
                length: Some(317),
                extension: Some("flac".to_string()),
                is_locked: false,
            }],
            locked_files: vec![],
        }
    }

    #[test]
    fn swarm_consensus_rejects_lone_24bit_outlier_and_prefers_free_slot_fastest_peer() {
        let resps = vec![
            make_resp("slow_queued", false, 20, 50_000, 16, 44100),
            make_resp("fast_free", true, 0, 5_000_000, 16, 44100),
            make_resp("normal_cd", true, 0, 500_000, 16, 44100),
            make_resp("lone_upsampler", true, 0, 4_000_000, 24, 96000),
        ];
        let ranked = rank_search_responses(
            &resps,
            Some("Kendrick Lamar"),
            Some("wacced out murals"),
            Some("GNX"),
            Some(317_000),
            true,
            true,
            &HashMap::new(),
        );
        assert!(ranked.swarm_ceiling_label.contains("16-bit"));
        assert_eq!(ranked.candidates[0].username, "fast_free");
        let outlier = ranked
            .candidates
            .iter()
            .find(|c| c.username == "lone_upsampler")
            .unwrap();
        assert!(outlier.is_outlier_suspect);
    }

    #[test]
    fn keeps_duration_mismatch_and_low_similarity_as_fallback_candidates() {
        let resps = vec![
            SlskdSearchResponse {
                username: "exact_peer".to_string(),
                has_free_upload_slot: true,
                queue_length: 0,
                upload_speed: 1_000_000,
                files: vec![SlskdFileEntry {
                    filename: "Music\\Jane Remover\\Beauty Sleep\\01 - Beauty Sleep.flac".to_string(),
                    size: 25_000_000,
                    bit_rate: None,
                    bit_depth: Some(16),
                    sample_rate: Some(44100),
                    length: Some(210),
                    extension: Some("flac".to_string()),
                    is_locked: false,
                }],
                locked_files: vec![],
            },
            SlskdSearchResponse {
                username: "duration_off_peer".to_string(),
                has_free_upload_slot: true,
                queue_length: 0,
                upload_speed: 1_000_000,
                files: vec![SlskdFileEntry {
                    filename: "Music\\Jane Remover\\Beauty Sleep.flac".to_string(),
                    size: 24_000_000,
                    bit_rate: None,
                    bit_depth: Some(16),
                    sample_rate: Some(44100),
                    length: Some(235),
                    extension: Some("flac".to_string()),
                    is_locked: false,
                }],
                locked_files: vec![],
            },
            SlskdSearchResponse {
                username: "generic_name_peer".to_string(),
                has_free_upload_slot: true,
                queue_length: 0,
                upload_speed: 1_000_000,
                files: vec![SlskdFileEntry {
                    filename: "Music\\Unsorted\\01.flac".to_string(),
                    size: 20_000_000,
                    bit_rate: None,
                    bit_depth: Some(16),
                    sample_rate: Some(44100),
                    length: Some(210),
                    extension: Some("flac".to_string()),
                    is_locked: false,
                }],
                locked_files: vec![],
            },
        ];

        let ranked = rank_search_responses(
            &resps,
            Some("Jane Remover"),
            Some("Beauty Sleep"),
            Some("Beauty Sleep"),
            Some(210_000),
            true,
            true,
            &HashMap::new(),
        );

        assert_eq!(ranked.candidates.len(), 3);
        assert_eq!(ranked.candidates[0].username, "exact_peer");
        assert!(!ranked.candidates[0].is_fallback_match);
        assert!(ranked.candidates.iter().any(|c| c.username == "duration_off_peer" && c.is_fallback_match));
        assert!(ranked.candidates.iter().any(|c| c.username == "generic_name_peer" && c.is_fallback_match));
    }

    #[test]
    fn zero_or_negative_peer_duration_does_not_force_fallback_or_overflow() {
        let resps = vec![
            SlskdSearchResponse {
                username: "zero_dur_peer".to_string(),
                has_free_upload_slot: true,
                queue_length: 0,
                upload_speed: 2_000_000,
                files: vec![SlskdFileEntry {
                    filename: "Music\\Jane Remover\\Beauty Sleep\\01 - Beauty Sleep.flac".to_string(),
                    size: 25_000_000,
                    bit_rate: None,
                    bit_depth: Some(16),
                    sample_rate: Some(44100),
                    length: Some(0),
                    extension: Some("flac".to_string()),
                    is_locked: false,
                }],
                locked_files: vec![],
            },
            SlskdSearchResponse {
                username: "min_i64_dur_peer".to_string(),
                has_free_upload_slot: true,
                queue_length: 0,
                upload_speed: 1_500_000,
                files: vec![SlskdFileEntry {
                    filename: "Music\\Jane Remover\\Beauty Sleep\\01 - Beauty Sleep.flac".to_string(),
                    size: 25_000_000,
                    bit_rate: None,
                    bit_depth: Some(16),
                    sample_rate: Some(44100),
                    length: Some(i64::MIN),
                    extension: Some("flac".to_string()),
                    is_locked: false,
                }],
                locked_files: vec![],
            },
        ];

        let ranked = rank_search_responses(
            &resps,
            Some("Jane Remover"),
            Some("Beauty Sleep"),
            Some("Beauty Sleep"),
            Some(210_000),
            true,
            true,
            &HashMap::new(),
        );
        assert_eq!(ranked.candidates.len(), 2);
        for c in &ranked.candidates {
            assert_eq!(c.duration_diff_sec, None);
            assert!(!c.is_fallback_match);
        }
    }

    #[test]
    fn tiered_speed_first_ranking_prefers_valid_tier_clean_peers_and_fastest_free_slots() {
        let mut resps = vec![
            make_resp("fast_queued_cd", false, 3, 12_000_000, 16, 44100),
            make_resp("slow_free_cd", true, 0, 400_000, 16, 44100),
            make_resp("fastest_free_cd", true, 0, 8_000_000, 16, 44100),
            make_resp("fake_fast_free_cd", true, 0, 20_000_000, 16, 44100),
            make_resp("low_q_slow", false, 1, 200_000, 16, 44100),
            make_resp("outlier_hires", true, 0, 50_000, 24, 96000),
        ];
        // Ultra-fast 320k MP3 must sit in Tier 2 behind Tier 0/Tier 1 lossless
        resps.push(SlskdSearchResponse {
            username: "ultra_fast_mp3".to_string(),
            has_free_upload_slot: true,
            queue_length: 0,
            upload_speed: 50_000_000,
            files: vec![SlskdFileEntry {
                filename: "Music\\Kendrick Lamar\\GNX\\01 - wacced out murals.mp3".to_string(),
                size: 12_000_000,
                bit_rate: Some(320),
                bit_depth: None,
                sample_rate: Some(44100),
                length: Some(317),
                extension: Some("mp3".to_string()),
                is_locked: false,
            }],
            locked_files: vec![],
        });

        let mut reps = HashMap::new();
        reps.insert(
            "fake_fast_free_cd".to_string(),
            PeerReputation {
                username: "fake_fast_free_cd".to_string(),
                avg_speed_bps: 20_000_000,
                completed_count: 0,
                stall_count: 0,
                fake_count: 1,
                reject_count: 0,
                cooldown_until: 0,
            },
        );

        let ranked = rank_search_responses(
            &resps,
            Some("Kendrick Lamar"),
            Some("wacced out murals"),
            Some("GNX"),
            Some(317_000),
            true,
            true,
            &reps,
        );

        let names: Vec<&str> = ranked.candidates.iter().map(|c| c.username.as_str()).collect();
        // Tier 0 clean free-slot sorted by speed desc, then queued sorted by queue_length asc,
        // then fake peer at bottom of Tier 0, then Tier 2 MP3, then Tier 3 outlier hires.
        assert_eq!(names[0], "fastest_free_cd");
        assert_eq!(names[1], "slow_free_cd");
        assert_eq!(names[2], "low_q_slow");
        assert_eq!(names[3], "fast_queued_cd");
        assert_eq!(names[4], "fake_fast_free_cd");

        // Now test confirmed 24-bit swarm (2+ hires peers): Tier 0 = 24-bit, Tier 1 = 16-bit, both beat Tier 2 MP3
        let mut hires_resps = vec![
            make_resp("cd_fast", true, 0, 9_000_000, 16, 44100),
            make_resp("hires_slow", true, 0, 100_000, 24, 96000),
            make_resp("hires_fast", true, 0, 6_000_000, 24, 96000),
        ];
        hires_resps.push(resps.last().unwrap().clone());
        let ranked_hires = rank_search_responses(
            &hires_resps,
            Some("Kendrick Lamar"),
            Some("wacced out murals"),
            Some("GNX"),
            Some(317_000),
            true,
            true,
            &HashMap::new(),
        );
        let hnames: Vec<&str> = ranked_hires.candidates.iter().map(|c| c.username.as_str()).collect();
        assert_eq!(hnames[0], "hires_fast");
        assert_eq!(hnames[1], "hires_slow");
        assert_eq!(hnames[2], "cd_fast");
        assert_eq!(hnames[3], "ultra_fast_mp3");
    }

    #[test]
    fn broad_track_only_responses_demote_wrong_artist_and_promote_exact_artist() {
        let resps = vec![
            SlskdSearchResponse {
                username: "wrong_artist_fast".to_string(),
                has_free_upload_slot: true,
                queue_length: 0,
                upload_speed: 30_000_000,
                files: vec![SlskdFileEntry {
                    filename: "Music\\Random Artist\\Some Album\\01 - Have Some Love.flac".to_string(),
                    size: 25_000_000,
                    bit_rate: None,
                    bit_depth: Some(24),
                    sample_rate: Some(96000),
                    length: Some(158),
                    extension: Some("flac".to_string()),
                    is_locked: false,
                }],
                locked_files: vec![],
            },
            SlskdSearchResponse {
                username: "right_gambino_peer".to_string(),
                has_free_upload_slot: true,
                queue_length: 0,
                upload_speed: 13_500_000,
                files: vec![SlskdFileEntry {
                    filename: "Music\\Childish Gambino\\Awaken, My Love!\\02 - Have Some Love.flac".to_string(),
                    size: 40_000_000,
                    bit_rate: None,
                    bit_depth: Some(24),
                    sample_rate: Some(96000),
                    length: Some(158),
                    extension: Some("flac".to_string()),
                    is_locked: false,
                }],
                locked_files: vec![],
            },
        ];

        let ranked = rank_search_responses(
            &resps,
            Some("Childish Gambino"),
            Some("Have Some Love"),
            Some("\"Awaken, My Love!\""),
            Some(158_000),
            true,
            true,
            &HashMap::new(),
        );
        assert_eq!(ranked.candidates[0].username, "right_gambino_peer");
        assert_eq!(ranked.candidates[0].quality_tier, 0);
        assert!(!ranked.candidates[0].is_fallback_match);
        assert_eq!(ranked.candidates[1].username, "wrong_artist_fast");
        assert!(ranked.candidates[1].is_fallback_match);
        assert_eq!(ranked.candidates[1].quality_tier, 3);
    }

    #[test]
    fn pz_intercontinental_rejects_luxury_elite_after_dark_folder_match() {
        let resps = vec![SlskdSearchResponse {
            username: "vaporwave_peer".to_string(),
            has_free_upload_slot: true,
            queue_length: 0,
            upload_speed: 5_000_000,
            files: vec![SlskdFileEntry {
                filename: "music\\luxury elite\\Intercontinental (2014)\\12 - after dark.flac"
                    .to_string(),
                size: 20_000_000,
                bit_rate: None,
                bit_depth: Some(16),
                sample_rate: Some(44100),
                length: Some(180),
                extension: Some("flac".to_string()),
                is_locked: false,
            }],
            locked_files: vec![],
        }];

        let ranked = rank_search_responses(
            &resps,
            Some("Pz'"),
            Some("Intercontinental"),
            Some("Intercontinental"),
            Some(180_000),
            true,
            true,
            &HashMap::new(),
        );
        assert_eq!(ranked.candidates.len(), 1);
        let c = &ranked.candidates[0];
        assert!(!c.artist_match);
        assert!(c.title_similarity < 0.60, "title_sim was {}", c.title_similarity);
        assert!(c.is_fallback_match);
        assert_eq!(c.quality_tier, 3);
    }

    #[test]
    fn pz_first_date_rejects_blink_182_and_short_artist_word_boundary() {
        let resps = vec![
            SlskdSearchResponse {
                username: "poppunk_peer".to_string(),
                has_free_upload_slot: true,
                queue_length: 0,
                upload_speed: 10_000_000,
                files: vec![SlskdFileEntry {
                    filename: "Music\\blink-182\\Take Off Your Pants and Jacket\\1-03 - First Date.mp3"
                        .to_string(),
                    size: 7_500_000,
                    bit_rate: Some(320),
                    bit_depth: None,
                    sample_rate: Some(44100),
                    length: Some(171),
                    extension: Some("mp3".to_string()),
                    is_locked: false,
                }],
                locked_files: vec![],
            },
            SlskdSearchResponse {
                username: "substring_clipz".to_string(),
                has_free_upload_slot: true,
                queue_length: 0,
                upload_speed: 9_000_000,
                files: vec![SlskdFileEntry {
                    filename: "Music\\Clipz\\Vault\\01 - First Date.flac".to_string(),
                    size: 25_000_000,
                    bit_rate: None,
                    bit_depth: Some(16),
                    sample_rate: Some(44100),
                    length: Some(171),
                    extension: Some("flac".to_string()),
                    is_locked: false,
                }],
                locked_files: vec![],
            },
            SlskdSearchResponse {
                username: "collapsed_topzero".to_string(),
                has_free_upload_slot: true,
                queue_length: 0,
                upload_speed: 8_000_000,
                files: vec![SlskdFileEntry {
                    filename: "Music\\Top Zero\\Album\\01 - First Date.flac".to_string(),
                    size: 25_000_000,
                    bit_rate: None,
                    bit_depth: Some(16),
                    sample_rate: Some(44100),
                    length: Some(171),
                    extension: Some("flac".to_string()),
                    is_locked: false,
                }],
                locked_files: vec![],
            },
            SlskdSearchResponse {
                username: "real_pz_peer".to_string(),
                has_free_upload_slot: true,
                queue_length: 0,
                upload_speed: 2_000_000,
                files: vec![SlskdFileEntry {
                    filename: "Music\\Pz'\\Single\\01 - First Date.flac".to_string(),
                    size: 25_000_000,
                    bit_rate: None,
                    bit_depth: Some(16),
                    sample_rate: Some(44100),
                    length: Some(171),
                    extension: Some("flac".to_string()),
                    is_locked: false,
                }],
                locked_files: vec![],
            },
        ];

        let ranked = rank_search_responses(
            &resps,
            Some("Pz'"),
            Some("First Date"),
            Some("First Date"),
            Some(171_000),
            true,
            true,
            &HashMap::new(),
        );
        assert_eq!(ranked.candidates[0].username, "real_pz_peer");
        assert!(ranked.candidates[0].artist_match);
        assert!(!ranked.candidates[0].is_fallback_match);
        assert_eq!(ranked.candidates[0].quality_tier, 0);

        for wrong in ["poppunk_peer", "substring_clipz", "collapsed_topzero"] {
            let c = ranked
                .candidates
                .iter()
                .find(|x| x.username == wrong)
                .unwrap();
            assert!(!c.artist_match, "expected {} artist_match=false", wrong);
            assert!(c.is_fallback_match, "expected {} fallback=true", wrong);
            assert_eq!(c.quality_tier, 3, "expected {} tier=3", wrong);
        }
    }

    #[test]
    fn empty_extension_falls_back_to_filename_ext_for_flac_tier0() {
        let resps = vec![SlskdSearchResponse {
            username: "cinstitute2".to_string(),
            has_free_upload_slot: true,
            queue_length: 0,
            upload_speed: 10_000_000,
            files: vec![SlskdFileEntry {
                filename: "Music\\Jane Remover\\Beauty Sleep\\01 - Beauty Sleep.flac".to_string(),
                size: 32_000_000,
                bit_rate: None,
                bit_depth: Some(16),
                sample_rate: Some(44100),
                length: Some(210),
                extension: Some("".to_string()),
                is_locked: false,
            }],
            locked_files: vec![],
        }];

        let ranked = rank_search_responses(
            &resps,
            Some("Jane Remover"),
            Some("Beauty Sleep"),
            Some("Beauty Sleep"),
            Some(210_000),
            true,
            true,
            &HashMap::new(),
        );
        assert_eq!(ranked.candidates.len(), 1);
        let c = &ranked.candidates[0];
        assert_eq!(c.codec, "flac");
        assert!(!c.is_lossy);
        assert_eq!(c.quality_tier, 0);
    }

    #[test]
    fn wrong_artist_fallback_flacs_do_not_set_lossless_ceiling_or_push_out_genuine_artist() {
        let mut resps = Vec::new();
        for i in 0..70 {
            resps.push(SlskdSearchResponse {
                username: format!("blink_flac_{}", i),
                has_free_upload_slot: true,
                queue_length: 0,
                upload_speed: 15_000_000,
                files: vec![SlskdFileEntry {
                    filename: format!("Music\\blink-182\\Album\\0{} - First Date.flac", i % 9 + 1),
                    size: 28_000_000,
                    bit_rate: None,
                    bit_depth: Some(24),
                    sample_rate: Some(96000),
                    length: Some(171),
                    extension: Some("".to_string()),
                    is_locked: false,
                }],
                locked_files: vec![],
            });
        }
        resps.push(SlskdSearchResponse {
            username: "real_pz_mp3".to_string(),
            has_free_upload_slot: true,
            queue_length: 0,
            upload_speed: 1_000_000,
            files: vec![SlskdFileEntry {
                filename: "Soulseek\\Pz'\\01 - First Date.mp3".to_string(),
                size: 6_500_000,
                bit_rate: Some(320),
                bit_depth: None,
                sample_rate: Some(44100),
                length: Some(171),
                extension: Some("".to_string()),
                is_locked: false,
            }],
            locked_files: vec![],
        });

        let mut ranked = rank_search_responses(
            &resps,
            Some("Pz'"),
            Some("First Date"),
            Some("First Date"),
            Some(171_000),
            true,
            false, // Even with allow_lossy_fallback = false, wrong-artist FLACs must not hide Pz' MP3
            &HashMap::new(),
        );
        assert!(ranked.candidates.iter().any(|c| c.username == "real_pz_mp3"));
        assert!(!ranked.swarm_ceiling_label.contains("24-bit"));

        truncate_candidates_preserving_artist(&mut ranked.candidates, 60);
        assert_eq!(ranked.candidates.len(), 60);
        assert_eq!(ranked.candidates[0].username, "real_pz_mp3");
    }

    #[test]
    fn cooled_down_and_rejected_peers_sort_below_healthy_peers() {
        let resps = vec![
            make_resp("paradox1977", true, 0, 25_000_000, 16, 44100),
            make_resp("unreliable_peer", true, 0, 18_000_000, 16, 44100),
            make_resp("healthy_peer", true, 0, 2_000_000, 16, 44100),
        ];
        let mut reps = HashMap::new();
        reps.insert(
            "paradox1977".to_string(),
            PeerReputation {
                username: "paradox1977".to_string(),
                avg_speed_bps: 25_000_000,
                completed_count: 0,
                stall_count: 0,
                fake_count: 0,
                reject_count: 1,
                cooldown_until: Utc::now().timestamp() + 1800,
            },
        );
        reps.insert(
            "unreliable_peer".to_string(),
            PeerReputation {
                username: "unreliable_peer".to_string(),
                avg_speed_bps: 18_000_000,
                completed_count: 0,
                stall_count: 1,
                fake_count: 0,
                reject_count: 1,
                cooldown_until: 0,
            },
        );

        let ranked = rank_search_responses(
            &resps,
            Some("Kendrick Lamar"),
            Some("wacced out murals"),
            Some("GNX"),
            Some(317_000),
            true,
            true,
            &reps,
        );
        assert_eq!(ranked.candidates[0].username, "healthy_peer");
        assert!(!ranked.candidates[0].peer_on_cooldown);
        assert_eq!(ranked.candidates[1].username, "unreliable_peer");
        assert!(ranked.candidates[1].peer_unreliable);
        assert_eq!(ranked.candidates[2].username, "paradox1977");
        assert!(ranked.candidates[2].peer_on_cooldown);
    }
}
