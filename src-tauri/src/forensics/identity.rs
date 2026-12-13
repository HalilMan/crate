use crate::missing::diff::{fuzzy_similarity, normalize_title};
use crate::soulseek::ranker::{has_word_sequence, is_various_artists, strip_leading_track_num};
use lofty::file::TaggedFileExt;
use lofty::probe::Probe;
use lofty::tag::{Accessor, ItemKey};
use regex::Regex;
use std::collections::HashSet;
use std::path::Path;
use std::sync::OnceLock;

#[derive(Debug, Clone, Default)]
pub struct EmbeddedIdentity {
    pub artist: Option<String>,
    pub album_artist: Option<String>,
    pub title: Option<String>,
    pub album: Option<String>,
    pub isrc: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum IdentityVerdict {
    Pass,
    Mismatch(String),
}

pub fn read_embedded_identity(path: &Path) -> EmbeddedIdentity {
    let Ok(probe) = Probe::open(path) else {
        return EmbeddedIdentity::default();
    };
    let Ok(tagged) = probe.read() else {
        return EmbeddedIdentity::default();
    };

    let mut out = EmbeddedIdentity::default();
    let mut collect_from = |tag: &lofty::tag::Tag| {
        if out.artist.is_none() {
            out.artist = tag
                .artist()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());
        }
        if out.album_artist.is_none() {
            out.album_artist = tag
                .get_string(&ItemKey::AlbumArtist)
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());
        }
        if out.title.is_none() {
            out.title = tag
                .title()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());
        }
        if out.album.is_none() {
            out.album = tag
                .album()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());
        }
        if out.isrc.is_none() {
            out.isrc = tag
                .get_string(&ItemKey::Isrc)
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());
        }
    };

    if let Some(primary) = tagged.primary_tag() {
        collect_from(primary);
    }
    for tag in tagged.tags() {
        collect_from(tag);
    }
    out
}

fn credit_split_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?i)(?:,|;|/|\s&\s|\sfeat\.?\s|\sft\.?\s|\sfeaturing\s|\swith\s|\sx\s|\s×\s)")
            .unwrap()
    })
}

fn strip_the_prefix(norm: &str) -> &str {
    norm.strip_prefix("the ").unwrap_or(norm)
}

fn is_generic_artist_tag(norm: &str) -> bool {
    norm.is_empty()
        || is_various_artists(norm)
        || matches!(norm, "unknown" | "unknown artist" | "artist")
}

fn artist_compatible(embedded_raw: &str, target_artist: &str) -> bool {
    let tgt_full = normalize_title(target_artist);
    if tgt_full.is_empty() || is_various_artists(&tgt_full) {
        return true;
    }

    let mut emb_credits: Vec<String> = credit_split_regex()
        .split(embedded_raw)
        .map(normalize_title)
        .filter(|s| !s.is_empty())
        .collect();
    let emb_whole = normalize_title(embedded_raw);
    if !emb_whole.is_empty() && !emb_credits.contains(&emb_whole) {
        emb_credits.insert(0, emb_whole);
    }

    let mut tgt_credits: Vec<String> = credit_split_regex()
        .split(target_artist)
        .map(normalize_title)
        .filter(|s| !s.is_empty())
        .collect();
    if !tgt_credits.contains(&tgt_full) {
        tgt_credits.insert(0, tgt_full.clone());
    }

    // For short artists (<= 3 chars like "Pz'"), require exact normalized credit or whole-word token match
    if tgt_full.len() <= 3 {
        return emb_credits
            .iter()
            .any(|ec| ec == &tgt_full || ec.split_whitespace().any(|w| w == tgt_full));
    }

    for ec in &emb_credits {
        for tc in &tgt_credits {
            let ec_s = strip_the_prefix(ec);
            let tc_s = strip_the_prefix(tc);
            if ec_s == tc_s {
                return true;
            }
            if tc_s.len() <= 3 {
                if ec_s.split_whitespace().any(|w| w == tc_s) {
                    return true;
                }
                continue;
            }
            if has_word_sequence(ec_s, tc_s) || has_word_sequence(tc_s, ec_s) {
                return true;
            }
            let ec_col = ec_s.replace(' ', "");
            let tc_col = tc_s.replace(' ', "");
            if ec_col.len() >= 5 && tc_col.len() >= 5 && (ec_col == tc_col || ec_col.contains(&tc_col) || tc_col.contains(&ec_col)) {
                return true;
            }
            if fuzzy_similarity(tc_s, ec_s) >= 0.72 {
                return true;
            }
        }
    }

    false
}

fn title_compatible(embedded_raw: &str, target_track: &str) -> bool {
    let tgt = normalize_title(target_track);
    if tgt.is_empty() {
        return true;
    }
    let emb_clean = normalize_title(&strip_leading_track_num(embedded_raw));
    let emb_raw_norm = normalize_title(embedded_raw);
    let emb = if emb_clean.is_empty() {
        emb_raw_norm
    } else {
        emb_clean
    };
    if emb.is_empty() {
        return true;
    }

    if emb == tgt {
        return true;
    }
    if tgt.len() > 3 && (emb.contains(&tgt) || tgt.contains(&emb)) {
        return true;
    }
    if fuzzy_similarity(&tgt, &emb) >= 0.55 {
        return true;
    }

    let tgt_words: HashSet<&str> = tgt.split_whitespace().filter(|w| w.len() >= 2).collect();
    let emb_words: HashSet<&str> = emb.split_whitespace().filter(|w| w.len() >= 2).collect();
    if !tgt_words.is_empty() && !emb_words.is_empty() {
        let overlap = tgt_words.intersection(&emb_words).count();
        let min_words = tgt_words.len().min(emb_words.len());
        if overlap * 2 >= min_words && overlap >= 1 && min_words >= 2 {
            return true;
        }
    }

    false
}

pub fn verify_embedded_identity(
    embedded: &EmbeddedIdentity,
    target_artist: &str,
    target_track: &str,
    target_isrc: Option<&str>,
) -> IdentityVerdict {
    if target_artist.eq_ignore_ascii_case("Soulseek Direct") {
        return IdentityVerdict::Pass;
    }

    // Exact ISRC match confirms identity immediately
    if let (Some(emb_isrc), Some(tgt_isrc)) = (embedded.isrc.as_deref(), target_isrc) {
        let e_clean: String = emb_isrc.chars().filter(|c| c.is_alphanumeric()).collect();
        let t_clean: String = tgt_isrc.chars().filter(|c| c.is_alphanumeric()).collect();
        if e_clean.len() >= 10 && t_clean.len() >= 10 && e_clean.eq_ignore_ascii_case(&t_clean) {
            return IdentityVerdict::Pass;
        }
    }

    let tgt_art_norm = normalize_title(target_artist);
    if !tgt_art_norm.is_empty() && !is_various_artists(&tgt_art_norm) {
        let concrete_artists: Vec<&str> = [embedded.artist.as_deref(), embedded.album_artist.as_deref()]
            .into_iter()
            .flatten()
            .filter(|raw| !is_generic_artist_tag(&normalize_title(raw)))
            .collect();

        if !concrete_artists.is_empty()
            && !concrete_artists
                .iter()
                .any(|raw| artist_compatible(raw, target_artist))
        {
            return IdentityVerdict::Mismatch(format!(
                "WRONG_TRACK_IDENTITY: embedded artist '{}' contradicts target '{}'",
                concrete_artists[0], target_artist
            ));
        }
    }

    if let Some(emb_title) = embedded.title.as_deref() {
        if !title_compatible(emb_title, target_track) {
            return IdentityVerdict::Mismatch(format!(
                "WRONG_TRACK_IDENTITY: embedded title '{}' contradicts target '{}'",
                emb_title, target_track
            ));
        }
    }

    IdentityVerdict::Pass
}

#[cfg(test)]
mod tests {
    use super::*;
    use lofty::config::WriteOptions;
    use lofty::tag::{Tag, TagExt};
    use std::io::Write;

    fn write_tiny_wav_with_tags(path: &Path, artist: &str, album: &str, title: &str) {
        let mut f = std::fs::File::create(path).unwrap();
        let samples: Vec<i16> = vec![0i16; 256];
        let data_len = (samples.len() * 2) as u32;
        let riff_len = 36 + data_len;
        f.write_all(b"RIFF").unwrap();
        f.write_all(&riff_len.to_le_bytes()).unwrap();
        f.write_all(b"WAVE").unwrap();
        f.write_all(b"fmt ").unwrap();
        f.write_all(&16u32.to_le_bytes()).unwrap();
        f.write_all(&1u16.to_le_bytes()).unwrap();
        f.write_all(&1u16.to_le_bytes()).unwrap();
        f.write_all(&44100u32.to_le_bytes()).unwrap();
        f.write_all(&(44100u32 * 2).to_le_bytes()).unwrap();
        f.write_all(&2u16.to_le_bytes()).unwrap();
        f.write_all(&16u16.to_le_bytes()).unwrap();
        f.write_all(b"data").unwrap();
        f.write_all(&data_len.to_le_bytes()).unwrap();
        for s in samples {
            f.write_all(&s.to_le_bytes()).unwrap();
        }
        drop(f);

        let mut tagged = Probe::open(path).unwrap().read().unwrap();
        let tag_type = tagged.primary_tag_type();
        if tagged.primary_tag().is_none() {
            tagged.insert_tag(Tag::new(tag_type));
        }
        let tag = tagged.primary_tag_mut().unwrap();
        tag.set_artist(artist.to_string());
        tag.set_album(album.to_string());
        tag.set_title(title.to_string());
        tag.save_to_path(path, WriteOptions::default()).unwrap();
    }

    #[test]
    fn identity_gate_rejects_mismatched_embedded_tags_and_passes_valid_tracks() {
        let dir = std::env::temp_dir().join(format!("crate_identity_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();

        let p_lux = dir.join("12 - after dark.wav");
        write_tiny_wav_with_tags(&p_lux, "luxury elite", "Intercontinental (2014)", "after dark");
        let id_lux = read_embedded_identity(&p_lux);
        let v_lux = verify_embedded_identity(&id_lux, "Pz'", "Intercontinental", None);
        assert!(
            matches!(v_lux, IdentityVerdict::Mismatch(ref m) if m.contains("WRONG_TRACK_IDENTITY")),
            "expected mismatch for luxury elite - after dark, got {:?}",
            v_lux
        );

        let p_blink = dir.join("1-03 - First Date.wav");
        write_tiny_wav_with_tags(
            &p_blink,
            "blink-182",
            "Take Off Your Pants and Jacket",
            "First Date",
        );
        let id_blink = read_embedded_identity(&p_blink);
        let v_blink = verify_embedded_identity(&id_blink, "Pz'", "First Date", None);
        assert!(
            matches!(v_blink, IdentityVerdict::Mismatch(ref m) if m.contains("WRONG_TRACK_IDENTITY")),
            "expected mismatch for blink-182 - First Date, got {:?}",
            v_blink
        );

        let p_pz = dir.join("01 - First Date.wav");
        write_tiny_wav_with_tags(&p_pz, "Pz'", "First Date", "First Date");
        let id_pz = read_embedded_identity(&p_pz);
        let v_pz = verify_embedded_identity(&id_pz, "Pz'", "First Date", None);
        assert_eq!(v_pz, IdentityVerdict::Pass);

        // Untagged file should pass gracefully rather than false-rejecting cleanly named WAV/FLACs
        let empty = EmbeddedIdentity::default();
        assert_eq!(
            verify_embedded_identity(&empty, "Pz'", "Intercontinental", None),
            IdentityVerdict::Pass
        );

        let _ = std::fs::remove_dir_all(&dir);
    }
}
