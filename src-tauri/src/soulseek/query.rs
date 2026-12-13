use crate::missing::diff::{normalize_title, transliterate_latin};

fn push_unique_query(queries: &mut Vec<String>, candidate: String) {
    let trimmed = candidate.trim().to_string();
    if trimmed.is_empty() {
        return;
    }
    if !queries.iter().any(|q| q.eq_ignore_ascii_case(&trimmed)) {
        queries.push(trimmed);
    }
}

pub fn extract_distinctive_artist_token(artist: &str) -> Option<String> {
    let na = normalize_title(artist);
    let words: Vec<&str> = na.split_whitespace().collect();
    if words.len() < 2 {
        return None;
    }
    const STOPWORDS: &[&str] = &[
        "the", "and", "of", "a", "an", "dj", "mc", "lil", "young", "big", "mr", "ms", "dr", "da",
        "de", "la", "le", "feat", "ft", "with", "vs", "x",
    ];
    let non_stop: Vec<&str> = words
        .iter()
        .copied()
        .filter(|w| !STOPWORDS.contains(w))
        .collect();
    if non_stop.is_empty() {
        return None;
    }
    // Prefer the last meaningful token >= 4 chars (e.g., "Childish Gambino" -> "gambino", "Tyler, The Creator" -> "creator")
    if let Some(last_long) = non_stop.iter().rev().copied().find(|w| w.len() >= 4) {
        return Some(last_long.to_string());
    }
    non_stop
        .into_iter()
        .max_by_key(|w| w.len())
        .map(str::to_string)
}

#[allow(dead_code)]
pub fn build_album_query(artist: &str, album: &str) -> String {
    let na = normalize_title(artist);
    let nal = normalize_title(album);
    format!("{} {}", na, nal).trim().to_string()
}

#[allow(dead_code)]
pub fn build_track_queries(artist: &str, track: &str, album: &str) -> Vec<String> {
    build_deduped_search_queries(artist, album, track)
}

pub fn build_deduped_search_queries(artist: &str, album: &str, track: &str) -> Vec<String> {
    let na = normalize_title(artist);
    let nal = normalize_title(album);
    let nt = normalize_title(track);
    let is_direct = artist.eq_ignore_ascii_case("Soulseek Direct");

    let mut queries = Vec::new();
    // 1. Direct "{artist} {track}"
    if !nt.is_empty() {
        if !na.is_empty() && !is_direct {
            push_unique_query(&mut queries, format!("{} {}", na, nt));
        }
        // 2. Distinctive artist token + track (e.g., "gambino have some love", "remover beauty sleep")
        if !is_direct {
            if let Some(tok) = extract_distinctive_artist_token(artist) {
                if tok != na {
                    push_unique_query(&mut queries, format!("{} {}", tok, nt));
                }
            }
        }
        // 3. Track-only query when track has >= 2 words or >= 6 chars (never add more words!)
        let track_word_count = nt.split_whitespace().count();
        if track_word_count >= 2 || nt.len() >= 6 {
            push_unique_query(&mut queries, nt.clone());
        }
    }

    // 4. Album-based progressive fallback for short 1-word titles ("X", "Sol") or symbol-only titles ("?????")
    if !nal.is_empty() && !is_direct && (nal != nt || nt.is_empty()) {
        if !na.is_empty() {
            push_unique_query(&mut queries, format!("{} {}", na, nal));
        }
        if let Some(tok) = extract_distinctive_artist_token(artist) {
            if tok != na {
                push_unique_query(&mut queries, format!("{} {}", tok, nal));
            }
        }
        let alb_words = nal.split_whitespace().count();
        if alb_words >= 2 || nal.len() >= 6 {
            push_unique_query(&mut queries, nal);
        }
    }

    queries
}

pub fn build_album_pack_queries(artist: &str, album: &str) -> Vec<(String, bool)> {
    let na = normalize_title(artist);
    let nal = normalize_title(album);
    let mut queries = Vec::new();
    if nal.is_empty() {
        return queries;
    }
    if !na.is_empty() {
        let q1 = format!("{} {}", na, nal);
        queries.push((q1, true));
        if let Some(tok) = extract_distinctive_artist_token(artist) {
            if tok != na {
                let q2 = format!("{} {}", tok, nal);
                if !queries.iter().any(|(q, _): &(String, bool)| q.eq_ignore_ascii_case(&q2)) {
                    queries.push((q2, false));
                }
            }
        }
    }
    let alb_words = nal.split_whitespace().count();
    if (alb_words >= 2 || nal.len() >= 6)
        && !queries.iter().any(|(q, _)| q.eq_ignore_ascii_case(&nal))
    {
        queries.push((nal, false));
    }
    queries
}

pub fn sanitize_soulseek_query(q: &str) -> String {
    let translit = transliterate_latin(q);
    let mut out = String::with_capacity(translit.len());
    for ch in translit.chars() {
        match ch {
            '\'' | '’' | '`' | '"' | '“' | '”' => {}
            ',' | '?' | '!' | ';' | ':' | '(' | ')' | '[' | ']' => out.push(' '),
            _ => out.push(ch),
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

pub fn is_supported_audio_ext(filename: &str) -> bool {
    let lower = filename.to_ascii_lowercase();
    lower.ends_with(".flac")
        || lower.ends_with(".wav")
        || lower.ends_with(".alac")
        || lower.ends_with(".aiff")
        || lower.ends_with(".mp3")
        || lower.ends_with(".m4a")
        || lower.ends_with(".aac")
        || lower.ends_with(".ogg")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_dirty_track_and_album_queries() {
        let qs = build_track_queries(
            "Tyler, The Creator",
            "Sticky (feat. GloRilla, Sexyy Red & Lil Wayne) [Explicit]",
            "CHROMAKOPIA (Deluxe)",
        );
        assert_eq!(qs[0], "tyler the creator sticky");
        assert_eq!(qs[1], "creator sticky");
        assert!(qs.contains(&"sticky".to_string()));
        assert!(qs.contains(&"tyler the creator chromakopia".to_string()));
        assert!(!qs.iter().any(|q| q == "tyler the creator chromakopia sticky"));
    }

    #[test]
    fn progressive_relaxation_falls_back_from_artist_track_to_distinctive_and_track_only() {
        let qs = build_deduped_search_queries(
            "Childish Gambino",
            "\"Awaken, My Love!\"",
            "Have Some Love",
        );
        assert_eq!(qs[0], "childish gambino have some love");
        assert_eq!(qs[1], "gambino have some love");
        assert_eq!(qs[2], "have some love");
        assert_eq!(qs[3], "childish gambino awaken my love");
        assert!(!qs.iter().any(|q| q.contains("awaken my love have some love")));
    }

    #[test]
    fn deduplicates_self_titled_singles_and_adds_broader_fallbacks() {
        let qs = build_deduped_search_queries(
            "Jane Remover",
            "Beauty Sleep",
            "Beauty Sleep",
        );
        assert_eq!(
            qs,
            vec![
                "jane remover beauty sleep",
                "remover beauty sleep",
                "beauty sleep",
            ]
        );
    }

    #[test]
    fn short_single_word_tracks_include_album_fallback() {
        let qs = build_deduped_search_queries("Che", "closed captions", "Sol");
        assert_eq!(qs[0], "che sol");
        assert_eq!(qs[1], "che closed captions");
        assert_eq!(qs[2], "closed captions");
    }

    #[test]
    fn sanitize_strips_hostile_punctuation_and_rejects_opus() {
        assert_eq!(sanitize_soulseek_query("Pz' First Date"), "Pz First Date");
        assert_eq!(
            sanitize_soulseek_query("Tyler, The Creator - \"Sticky\"?!"),
            "Tyler The Creator - Sticky"
        );
        assert!(!is_supported_audio_ext("Music\\Track.opus"));
        assert!(is_supported_audio_ext("Music\\Track.flac"));
    }
}
