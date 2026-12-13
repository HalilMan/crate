use crate::catalog::{is_extra_release_title, CatalogAlbumDetail, CatalogService, LocalTrackLookup};
use crate::library::pairs::{load_all_album_pairs, strip_edition_suffix};
use anyhow::Result;
use futures_util::future::join_all;
use nucleo_matcher::pattern::{CaseMatching, Normalization, Pattern};
use nucleo_matcher::{Config, Matcher, Utf32Str};
use regex::Regex;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::sync::OnceLock;
use unicode_normalization::UnicodeNormalization;

fn noise_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?i)(\s*[\(\[]\s*(feat\.?|ft\.?|featuring|explicit|clean|deluxe|remaster(ed)?|bonus(\s+track)?|expanded).*?[\)\]]|\s+(feat\.?|ft\.?)\s+.*$)").unwrap()
    })
}

pub fn transliterate_latin(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            'Ø' | 'ø' => out.push('o'),
            'Ł' | 'ł' => out.push('l'),
            'Đ' | 'đ' | 'Ð' | 'ð' => out.push('d'),
            'Æ' | 'æ' => out.push_str("ae"),
            'Œ' | 'œ' => out.push_str("oe"),
            'ß' => out.push_str("ss"),
            'Þ' | 'þ' => out.push_str("th"),
            _ => out.push(ch),
        }
    }
    out
}

pub fn normalize_title(s: &str) -> String {
    let stripped = noise_regex().replace_all(s, " ");
    let translit = transliterate_latin(&stripped);
    let nfkd: String = translit
        .nfkd()
        .filter(|c| !unicode_normalization::char::is_combining_mark(*c))
        .collect();
    let mut out = String::with_capacity(nfkd.len());
    for ch in nfkd.chars() {
        if ch.is_alphanumeric() {
            for lc in ch.to_lowercase() {
                out.push(lc);
            }
        } else if ch.is_whitespace() || ch == '-' || ch == '_' || ch == '&' {
            out.push(' ');
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

pub fn fuzzy_similarity(a: &str, b: &str) -> f64 {
    if a == b {
        return 1.0;
    }
    if a.is_empty() || b.is_empty() {
        return 0.0;
    }
    let mut matcher = Matcher::new(Config::DEFAULT);
    let pat = Pattern::parse(a, CaseMatching::Ignore, Normalization::Smart);
    let mut buf = Vec::new();
    let hay = Utf32Str::new(b, &mut buf);
    if let Some(score) = pat.score(hay, &mut matcher) {
        let max_len = a.len().max(b.len()) as f64;
        (score as f64 / (max_len * 24.0)).min(1.0)
    } else {
        // symmetric check
        let pat2 = Pattern::parse(b, CaseMatching::Ignore, Normalization::Smart);
        let mut buf2 = Vec::new();
        let hay2 = Utf32Str::new(a, &mut buf2);
        if let Some(score) = pat2.score(hay2, &mut matcher) {
            let max_len = a.len().max(b.len()) as f64;
            (score as f64 / (max_len * 24.0)).min(1.0)
        } else {
            0.0
        }
    }
}

fn paren_bracket_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"\s*[\(\[][^)\]]*[\)\]]").unwrap())
}

fn edition_sequel_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?i)(?:^|\s)((?:pt|part|vol|volume)\.?\s+)?([2-9]|1[0-9]|ii|iii|iv|v|vi|vii|viii)\s*(?:$|:|\s+-\s|\s+—\s|[\(\[])").unwrap()
    })
}

pub fn extract_sequel_marker(title: &str) -> Option<String> {
    let stripped = paren_bracket_regex().replace_all(title, " ");
    // Check substring before ':' or ' - ' as well as full stripped title
    let prefix = stripped
        .split([':'])
        .next()
        .unwrap_or(&stripped)
        .split(" - ")
        .next()
        .unwrap_or(&stripped);
    let norm_prefix = normalize_title(prefix);
    let caps = edition_sequel_regex()
        .captures(&norm_prefix)
        .or_else(|| {
            let norm_full = normalize_title(&stripped);
            // leak lifetime-free capture by checking normalized full on regex? wait use explicit match below
            let _ = norm_full;
            None
        });
    let num = match caps.and_then(|c| c.get(2)) {
        Some(m) => m.as_str().to_ascii_lowercase(),
        None => {
            let norm_full = normalize_title(&stripped);
            edition_sequel_regex()
                .captures(&norm_full)?
                .get(2)?
                .as_str()
                .to_ascii_lowercase()
        }
    };
    let canonical = match num.as_str() {
        "ii" => "2",
        "iii" => "3",
        "iv" => "4",
        "v" => "5",
        "vi" => "6",
        "vii" => "7",
        "viii" => "8",
        other => other,
    };
    Some(canonical.to_string())
}

pub fn has_mismatched_sequel_number(a: &str, b: &str) -> bool {
    extract_sequel_marker(a) != extract_sequel_marker(b)
}

pub fn has_unasked_edition_keyword(local_title: &str, cand_title: &str) -> bool {
    static KW_RE: OnceLock<Regex> = OnceLock::new();
    let re = KW_RE.get_or_init(|| {
        Regex::new(r"(?i)\b(remix(es)?|redux|complete|instrumental(s)?|karaoke|live|sped\s+up|slowed|commentary|chopped|screwed)\b").unwrap()
    });
    let local_kws: HashSet<String> = re
        .find_iter(local_title)
        .map(|m| m.as_str().to_ascii_lowercase())
        .collect();
    for m in re.find_iter(cand_title) {
        let kw = m.as_str().to_ascii_lowercase();
        if !local_kws.contains(&kw) {
            return true;
        }
    }
    false
}

pub fn strip_album_scoped_variants(title: &str) -> String {
    static RE: OnceLock<Regex> = OnceLock::new();
    static PLUS_RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| {
        Regex::new(r"(?i)(\s*[\(\[]\s*(live[^)\]]*|remix(es)?[^)\]]*|feat\.?[^)\]]*|ft\.?[^)\]]*|featuring[^)\]]*|with\s+[^)\]]*|bonus[^)\]]*|acoustic[^)\]]*|demo[^)\]]*|instrumental[^)\]]*|version[^)\]]*|edit[^)\]]*|radio\s+edit[^)\]]*|explicit|clean|deluxe|remaster(ed)?)\s*[\)\]]|\s+-\s+(live|remix|acoustic|demo).*$|\s+(feat\.?|ft\.?|featuring)\s+.*$)").unwrap()
    });
    let plus_re = PLUS_RE.get_or_init(|| Regex::new(r"\s+\+\s+[^()\[\]]+$").unwrap());
    let mut s = re.replace_all(title, " ").to_string();
    s = plus_re.replace_all(&s, " ").to_string();
    normalize_title(&s)
}

pub fn album_titles_compatible(local_title: &str, cand_title: &str) -> bool {
    if has_mismatched_sequel_number(local_title, cand_title) {
        return false;
    }
    if has_unasked_edition_keyword(local_title, cand_title) {
        return false;
    }
    let na = normalize_title(local_title);
    let nb = normalize_title(cand_title);
    if na.is_empty() || nb.is_empty() {
        return false;
    }
    if na == nb {
        return true;
    }
    let ba = strip_edition_suffix(local_title);
    let bb = strip_edition_suffix(cand_title);
    if !ba.is_empty() && ba == bb {
        return true;
    }
    fuzzy_similarity(&na, &nb) >= 0.86 || (!ba.is_empty() && !bb.is_empty() && fuzzy_similarity(&ba, &bb) >= 0.88)
}

pub fn is_likely_same_title(a: &str, b: &str) -> bool {
    if has_mismatched_sequel_number(a, b) {
        return false;
    }
    let na = normalize_title(a);
    let nb = normalize_title(b);
    if na.is_empty() && nb.is_empty() {
        let ta = a.trim();
        return !ta.is_empty() && ta.eq_ignore_ascii_case(b.trim());
    }
    if na.is_empty() || nb.is_empty() {
        return false;
    }
    if na == nb {
        return true;
    }
    if (na.len() >= 5 && nb.contains(&na)) || (nb.len() >= 5 && na.contains(&nb)) {
        return true;
    }
    fuzzy_similarity(&na, &nb) >= 0.84
}

pub fn score_album_edition_candidate(
    local_album_title: &str,
    local_artist_name: &str,
    local_tracks: &[&LocalTrackLookup],
    cand: &CatalogAlbumDetail,
) -> (usize, f64, f64) {
    if local_tracks.is_empty() || cand.tracks.is_empty() {
        return (0, 0.0, -1000.0);
    }
    if has_mismatched_sequel_number(local_album_title, &cand.album.title) {
        return (0, 0.0, -500.0);
    }

    let mut matched_local_ids = HashSet::new();
    for tr in &cand.tracks {
        let n_ct = normalize_title(&tr.title);
        let b_ct = strip_album_scoped_variants(&tr.title);
        let raw_ct = tr.title.trim();

        for l in local_tracks {
            if matched_local_ids.contains(&l.id) {
                continue;
            }
            let isrc_hit = tr
                .isrc
                .as_deref()
                .filter(|c| !c.is_empty())
                .and_then(|c| l.isrc.as_deref().map(|lc| lc.eq_ignore_ascii_case(c)))
                .unwrap_or(false);
            let title_hit = (!n_ct.is_empty() && l.norm_title == n_ct)
                || (n_ct.is_empty()
                    && !raw_ct.is_empty()
                    && l.raw_title.trim().eq_ignore_ascii_case(raw_ct))
                || (!b_ct.is_empty() && {
                    let b_lt = strip_album_scoped_variants(&l.raw_title);
                    !b_lt.is_empty() && (b_lt == b_ct || fuzzy_similarity(&b_lt, &b_ct) >= 0.86)
                })
                || (l.track_number == Some(tr.track_number)
                    && tr.track_number > 0
                    && l.duration_ms
                        .map(|d| d > 0 && tr.duration_ms > 0 && (d - tr.duration_ms).abs() <= 5000)
                        .unwrap_or(false));

            if isrc_hit || title_hit {
                matched_local_ids.insert(l.id);
                break;
            }
        }
    }

    let overlap_count = matched_local_ids.len();
    let overlap_ratio = overlap_count as f64 / (local_tracks.len() as f64);
    let catalog_coverage = overlap_count as f64 / (cand.tracks.len() as f64);

    let mut score = (overlap_ratio * 100.0) + (catalog_coverage * 35.0);
    let na = normalize_title(local_album_title);
    let nb = normalize_title(&cand.album.title);
    if !na.is_empty() && na == nb {
        score += 40.0;
    } else if !strip_edition_suffix(local_album_title).is_empty()
        && strip_edition_suffix(local_album_title) == strip_edition_suffix(&cand.album.title)
    {
        score += 18.0;
    }
    if has_unasked_edition_keyword(local_album_title, &cand.album.title) {
        score -= 45.0;
    }
    let n_art_local = normalize_title(local_artist_name).replace(' ', "");
    let n_art_cand = normalize_title(&cand.album.artist_name).replace(' ', "");
    if !n_art_local.is_empty()
        && !n_art_cand.is_empty()
        && (n_art_local == n_art_cand
            || n_art_cand.contains(&n_art_local)
            || n_art_local.contains(&n_art_cand))
    {
        score += 20.0;
    }
    if cand.tracks.len() == local_tracks.len() {
        score += 10.0;
    }

    (overlap_count, overlap_ratio, score)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MissingTrackItem {
    pub catalog_track_id: String,
    pub catalog_album_id: String,
    pub artist_name: String,
    pub album_title: String,
    pub release_type: String,
    pub cover_url: Option<String>,
    pub title: String,
    pub track_number: i64,
    pub disc_number: i64,
    pub duration_ms: i64,
    pub isrc: Option<String>,
    pub preview_url: Option<String>,
    pub reason: String,
    pub local_album_id: Option<i64>,
    pub replace_local_track_id: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MissingAlbumGroup {
    pub catalog_album_id: String,
    pub artist_name: String,
    pub album_title: String,
    pub release_type: String,
    pub release_date: Option<String>,
    pub cover_url: Option<String>,
    pub owned_count: i64,
    pub total_count: i64,
    pub reason: String,
    pub local_album_id: Option<i64>,
    pub auto_fill: bool,
    pub tracks: Vec<MissingTrackItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MissingScanResponse {
    pub total_missing_tracks: usize,
    pub groups: Vec<MissingAlbumGroup>,
}

const MISSING_SCAN_CACHE_KEY: &str = "missing:last_scan_v3";

pub async fn compute_missing_scan(
    catalog: &CatalogService,
    force_refresh: bool,
) -> Result<MissingScanResponse> {
    if !force_refresh {
        if let Ok(Some(cached)) = catalog
            .db
            .run(|conn| {
                let r = conn.query_row(
                    "SELECT payload_json FROM catalog_cache WHERE cache_key = ?1",
                    params![MISSING_SCAN_CACHE_KEY],
                    |row| row.get::<_, String>(0),
                );
                Ok(r.ok())
            })
            .await
        {
            if let Ok(parsed) = serde_json::from_str::<MissingScanResponse>(&cached) {
                return Ok(parsed);
            }
        }
    }

    // 1. Load local albums (excluding is_local_only artists like Vault), tracked artists, lookup bundle & pairs
    let ((local_albums, tracked_artists, pair_map), lookup_bundle) = tokio::try_join!(
        catalog.db.run(|conn| {
            let mut albs = Vec::new();
            {
                let mut st = conn.prepare(
                    "SELECT al.id, ar.id, ar.display_name, al.title, al.owned_tracks, al.catalog_provider, al.catalog_id, al.auto_fill
                     FROM local_albums al
                     JOIN local_artists ar ON ar.id = al.artist_id
                     WHERE ar.is_local_only = 0",
                )?;
                let rows = st.query_map([], |r| {
                    Ok((
                        r.get::<_, i64>(0)?,
                        r.get::<_, i64>(1)?,
                        r.get::<_, String>(2)?,
                        r.get::<_, String>(3)?,
                        r.get::<_, i64>(4)?,
                        r.get::<_, Option<String>>(5)?,
                        r.get::<_, Option<String>>(6)?,
                        r.get::<_, i64>(7)? != 0,
                    ))
                })?;
                for r in rows.flatten() {
                    albs.push(r);
                }
            }

            let mut tracked = Vec::new();
            {
                let mut st = conn.prepare(
                    "SELECT id, display_name, deezer_id FROM local_artists WHERE track_discography = 1 AND is_local_only = 0",
                )?;
                let rows = st.query_map([], |r| {
                    Ok((
                        r.get::<_, i64>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, Option<String>>(2)?,
                    ))
                })?;
                for r in rows.flatten() {
                    tracked.push(r);
                }
            }
            let (pairs, _) = load_all_album_pairs(conn).unwrap_or_default();
            Ok((albs, tracked, pairs))
        }),
        catalog.load_local_lookup()
    )?;

    let mut tracks_by_album: HashMap<i64, Vec<&LocalTrackLookup>> = HashMap::new();
    for lt in &lookup_bundle.tracks {
        tracks_by_album.entry(lt.album_id).or_default().push(lt);
    }

    let mut groups: Vec<MissingAlbumGroup> = Vec::new();
    let mut seen_album_ids = HashSet::new();

    // Check partially owned albums
    for (alb_id, _art_id, art_name, alb_title, owned, cat_prov, cat_id, auto_fill) in local_albums
    {
        let paired_ids: Vec<i64> = pair_map
            .get(&alb_id)
            .map(|v| v.iter().map(|(id, _)| *id).collect())
            .unwrap_or_default();

        let mut combined_tracks: Vec<&LocalTrackLookup> = tracks_by_album
            .get(&alb_id)
            .cloned()
            .unwrap_or_default();
        for pid in &paired_ids {
            if let Some(pts) = tracks_by_album.get(pid) {
                combined_tracks.extend(pts.iter().copied());
            }
        }
        let effective_owned = combined_tracks.len().max(owned as usize);
        if effective_owned < 2 && cat_id.is_none() {
            continue;
        }

        let mut target_id: Option<(String, String)> = None;
        if let (Some(p), Some(cid)) = (cat_prov.as_deref(), cat_id.as_deref()) {
            if !force_refresh {
                target_id = Some((p.to_string(), cid.to_string()));
            } else if let Ok(existing_det) = catalog.get_or_fetch_album_detail_cached(p, cid).await {
                let compatible = album_titles_compatible(&alb_title, &existing_det.album.title);
                let (ov, ratio, _) =
                    score_album_edition_candidate(&alb_title, &art_name, &combined_tracks, &existing_det);
                if compatible && (ratio >= 0.70 || (ov >= 2 && existing_det.tracks.len() <= combined_tracks.len() + 4)) {
                    target_id = Some((p.to_string(), cid.to_string()));
                }
            }
        }

        if target_id.is_none() {
            let q1 = format!("{} {}", art_name, alb_title);
            let mut raw_cands = catalog.deezer.search_albums(&q1).await.unwrap_or_default();
            // Fallback search by album title alone for collab / alias / soundtrack folders (e.g. Madvillainy, Watch The Throne, Cyberpunk 2077)
            let compatible_count = raw_cands
                .iter()
                .filter(|c| !has_mismatched_sequel_number(&alb_title, &c.title))
                .count();
            if compatible_count == 0 || raw_cands.is_empty() {
                if let Ok(more) = catalog.deezer.search_albums(&alb_title).await {
                    let seen: HashSet<u64> = raw_cands.iter().map(|c| c.id).collect();
                    for c in more {
                        if !seen.contains(&c.id) {
                            raw_cands.push(c);
                        }
                    }
                }
            }

            raw_cands.retain(|c| !has_mismatched_sequel_number(&alb_title, &c.title));
            raw_cands.sort_by(|a, b| {
                let rank_key = |c: &crate::catalog::deezer::DeezerAlbum| {
                    let exact = normalize_title(&c.title) == normalize_title(&alb_title);
                    let unasked = has_unasked_edition_keyword(&alb_title, &c.title);
                    let art_ok = c
                        .artist
                        .as_ref()
                        .map(|ca| is_likely_same_title(&ca.name, &art_name))
                        .unwrap_or(false);
                    let nb_diff = c
                        .nb_tracks
                        .map(|n| (n - (combined_tracks.len() as i64)).abs())
                        .unwrap_or(50);
                    (
                        !exact,
                        unasked,
                        !art_ok,
                        nb_diff,
                    )
                };
                rank_key(a).cmp(&rank_key(b))
            });

            let inspect_ids: Vec<String> = raw_cands
                .into_iter()
                .take(5)
                .map(|c| c.id.to_string())
                .collect();

            let mut best: Option<(String, usize, f64, f64)> = None;
            for chunk in inspect_ids.chunks(3) {
                let futs = chunk
                    .iter()
                    .map(|cid| catalog.get_or_fetch_album_detail_cached("deezer", cid));
                let results = join_all(futs).await;
                for (cid, res) in chunk.iter().zip(results) {
                    if let Ok(det) = res {
                        let (ov, ratio, sc) = score_album_edition_candidate(
                            &alb_title,
                            &art_name,
                            &combined_tracks,
                            &det,
                        );
                        if best.as_ref().map(|b| sc > b.3).unwrap_or(true) {
                            best = Some((cid.clone(), ov, ratio, sc));
                        }
                    }
                }
                if let Some((_, _, ratio, sc)) = best {
                    if ratio >= 0.90 && sc >= 140.0 {
                        break;
                    }
                }
            }

            let min_needed = if combined_tracks.len() <= 3 { 1 } else { 2 };
            if let Some((best_cid, ov, ratio, sc)) = best {
                if ov >= min_needed && ratio >= 0.40 && sc > 0.0 {
                    target_id = Some(("deezer".to_string(), best_cid));
                }
            }
        }

        if let Some((prov, cid)) = target_id {
            let _ = catalog
                .db
                .run({
                    let prov = prov.clone();
                    let cid = cid.clone();
                    move |conn| {
                        conn.execute(
                            "UPDATE local_albums SET catalog_provider = ?1, catalog_id = ?2 WHERE id = ?3",
                            params![prov, cid, alb_id],
                        )?;
                        Ok(())
                    }
                })
                .await;

            if let Ok(detail) = catalog
                .album_detail_with_local_scope(&prov, &cid, Some(alb_id))
                .await
            {
                let total = detail.tracks.len() as i64;
                let missing: Vec<MissingTrackItem> = detail
                    .tracks
                    .into_iter()
                    .filter(|t| t.local_track_id.is_none())
                    .map(|t| MissingTrackItem {
                        catalog_track_id: t.id,
                        catalog_album_id: detail.album.id.clone(),
                        artist_name: detail.album.artist_name.clone(),
                        album_title: detail.album.title.clone(),
                        release_type: detail.album.release_type.clone(),
                        cover_url: detail.album.cover_url.clone(),
                        title: t.title,
                        track_number: t.track_number,
                        disc_number: t.disc_number,
                        duration_ms: t.duration_ms,
                        isrc: t.isrc,
                        preview_url: t.preview_url,
                        reason: "incomplete_album".to_string(),
                        local_album_id: Some(alb_id),
                        replace_local_track_id: None,
                    })
                    .collect();

                let _ = catalog
                    .db
                    .run(move |conn| {
                        conn.execute(
                            "UPDATE local_albums SET expected_tracks = ?1 WHERE id = ?2",
                            params![total, alb_id],
                        )?;
                        Ok(())
                    })
                    .await;

                if !missing.is_empty() && seen_album_ids.insert(detail.album.id.clone()) {
                    groups.push(MissingAlbumGroup {
                        catalog_album_id: detail.album.id,
                        artist_name: detail.album.artist_name,
                        album_title: detail.album.title,
                        release_type: detail.album.release_type,
                        release_date: detail.album.release_date,
                        cover_url: detail.album.cover_url,
                        owned_count: total - (missing.len() as i64),
                        total_count: total,
                        reason: "incomplete_album".to_string(),
                        local_album_id: Some(alb_id),
                        auto_fill,
                        tracks: missing,
                    });
                }
            }
        } else if cat_id.is_some() && force_refresh {
            // Clear invalid previously locked catalog_id when no edition passes overlap threshold
            let _ = catalog
                .db
                .run(move |conn| {
                    conn.execute(
                        "UPDATE local_albums SET catalog_provider = NULL, catalog_id = NULL WHERE id = ?1",
                        params![alb_id],
                    )?;
                    Ok(())
                })
                .await;
        }
    }

    // Check full discography for tracked artists
    for (art_id, art_name, deezer_id) in tracked_artists {
        let dz_id = if let Some(id) = deezer_id {
            Some(id)
        } else {
            catalog
                .deezer
                .search_artists(&art_name)
                .await
                .ok()
                .and_then(|l| l.into_iter().next().map(|a| a.id.to_string()))
        };
        if let Some(did) = dz_id {
            let _ = catalog
                .db
                .run({
                    let did = did.clone();
                    move |conn| {
                        conn.execute(
                            "UPDATE local_artists SET deezer_id = ?1 WHERE id = ?2",
                            params![did, art_id],
                        )?;
                        Ok(())
                    }
                })
                .await;
            if let Ok(art_detail) = catalog.artist_detail("deezer", &did).await {
                for rel in art_detail
                    .albums
                    .into_iter()
                    .chain(art_detail.eps.into_iter())
                    .chain(art_detail.singles.into_iter())
                {
                    if seen_album_ids.contains(&rel.id) || is_extra_release_title(&rel.title) {
                        continue;
                    }
                    let total = rel.track_count.unwrap_or(0);
                    if total > 0 && rel.owned_tracks >= total {
                        continue;
                    }
                    if let Ok(alb_det) = catalog
                        .album_detail_with_local_scope("deezer", &rel.id, rel.local_album_id)
                        .await
                    {
                        let missing: Vec<MissingTrackItem> = alb_det
                            .tracks
                            .into_iter()
                            .filter(|t| t.local_track_id.is_none())
                            .map(|t| MissingTrackItem {
                                catalog_track_id: t.id,
                                catalog_album_id: alb_det.album.id.clone(),
                                artist_name: alb_det.album.artist_name.clone(),
                                album_title: alb_det.album.title.clone(),
                                release_type: alb_det.album.release_type.clone(),
                                cover_url: alb_det.album.cover_url.clone(),
                                title: t.title,
                                track_number: t.track_number,
                                disc_number: t.disc_number,
                                duration_ms: t.duration_ms,
                                isrc: t.isrc,
                                preview_url: t.preview_url,
                                reason: "tracked_discography".to_string(),
                                local_album_id: alb_det.album.local_album_id,
                                replace_local_track_id: None,
                            })
                            .collect();
                        if !missing.is_empty() && seen_album_ids.insert(alb_det.album.id.clone()) {
                            let tot = missing.len() as i64 + alb_det.album.owned_tracks;
                            groups.push(MissingAlbumGroup {
                                catalog_album_id: alb_det.album.id,
                                artist_name: alb_det.album.artist_name,
                                album_title: alb_det.album.title,
                                release_type: alb_det.album.release_type,
                                release_date: alb_det.album.release_date,
                                cover_url: alb_det.album.cover_url,
                                owned_count: alb_det.album.owned_tracks,
                                total_count: tot,
                                reason: "tracked_discography".to_string(),
                                local_album_id: alb_det.album.local_album_id,
                                auto_fill: false,
                                tracks: missing,
                            });
                        }
                    }
                }
            }
        }
    }

    let total_missing_tracks: usize = groups.iter().map(|g| g.tracks.len()).sum();
    let resp = MissingScanResponse {
        total_missing_tracks,
        groups,
    };
    if let Ok(json) = serde_json::to_string(&resp) {
        let _ = catalog
            .db
            .run(move |conn| {
                conn.execute(
                    "INSERT INTO catalog_cache (cache_key, provider, payload_json, expires_at)
                     VALUES (?1, 'local', ?2, 9999999999)
                     ON CONFLICT(cache_key) DO UPDATE SET payload_json = excluded.payload_json",
                    params![MISSING_SCAN_CACHE_KEY, json],
                )?;
                Ok(())
            })
            .await;
    }

    Ok(resp)
}

pub fn prune_imported_track_from_summary(
    resp: &mut MissingScanResponse,
    catalog_track_id: Option<&str>,
    catalog_album_id: Option<&str>,
    artist: &str,
    album: &str,
    track: &str,
) -> bool {
    let norm_artist = normalize_title(artist);
    let norm_album = normalize_title(album);
    let norm_track = normalize_title(track);
    let mut changed = false;

    for g in &mut resp.groups {
        let before = g.tracks.len();
        g.tracks.retain(|t| {
            if let Some(ct_id) = catalog_track_id {
                if t.catalog_track_id == ct_id {
                    return false;
                }
            }
            let same_album = catalog_album_id
                .map(|ca| t.catalog_album_id == ca || g.catalog_album_id == ca)
                .unwrap_or(false)
                || (!norm_album.is_empty() && normalize_title(&t.album_title) == norm_album);
            let same_artist = !norm_artist.is_empty() && normalize_title(&t.artist_name) == norm_artist;
            let same_track = !norm_track.is_empty() && is_likely_same_title(&t.title, track);
            !(same_track && (same_album || same_artist))
        });
        let removed = before.saturating_sub(g.tracks.len()) as i64;
        if removed > 0 {
            changed = true;
            g.owned_count = (g.owned_count + removed).min(g.total_count);
        }
    }

    if changed {
        resp.groups.retain(|g| !g.tracks.is_empty());
        resp.total_missing_tracks = resp.groups.iter().map(|g| g.tracks.len()).sum();
    }
    changed
}

pub async fn remove_imported_track_from_missing_cache(
    db: &crate::db::Database,
    catalog_track_id: Option<&str>,
    catalog_album_id: Option<&str>,
    artist: &str,
    album: &str,
    track: &str,
) {
    let ct_id = catalog_track_id.map(str::to_string);
    let ca_id = catalog_album_id.map(str::to_string);
    let artist = artist.to_string();
    let album = album.to_string();
    let track = track.to_string();

    let _ = db
        .run(move |conn| {
            let cached: Option<String> = conn
                .query_row(
                    "SELECT payload_json FROM catalog_cache WHERE cache_key = ?1",
                    params![MISSING_SCAN_CACHE_KEY],
                    |r| r.get(0),
                )
                .ok();
            let Some(raw) = cached else {
                return Ok(());
            };
            let Ok(mut resp) = serde_json::from_str::<MissingScanResponse>(&raw) else {
                return Ok(());
            };
            if prune_imported_track_from_summary(
                &mut resp,
                ct_id.as_deref(),
                ca_id.as_deref(),
                &artist,
                &album,
                &track,
            ) {
                if let Ok(updated_json) = serde_json::to_string(&resp) {
                    conn.execute(
                        "UPDATE catalog_cache SET payload_json = ?2 WHERE cache_key = ?1",
                        params![MISSING_SCAN_CACHE_KEY, updated_json],
                    )?;
                }
            }
            Ok(())
        })
        .await;
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::catalog::{CatalogAlbumResult, CatalogTrackResult};

    fn mk_local(id: i64, title: &str, tn: i64, dur_ms: i64) -> LocalTrackLookup {
        LocalTrackLookup {
            id,
            album_id: 1,
            artist_id: 1,
            norm_artist: "travis scott".to_string(),
            album_title: "JACKBOYS".to_string(),
            norm_album: "jackboys".to_string(),
            track_number: Some(tn),
            raw_title: title.to_string(),
            norm_title: normalize_title(title),
            isrc: None,
            duration_ms: Some(dur_ms),
            quality_tier: "cd_verified".to_string(),
            codec: "flac".to_string(),
        }
    }

    fn mk_cand_album(id: &str, title: &str, artist: &str, tracks: &[(&str, i64)]) -> CatalogAlbumDetail {
        CatalogAlbumDetail {
            album: CatalogAlbumResult {
                provider: "deezer".to_string(),
                id: id.to_string(),
                title: title.to_string(),
                artist_id: "1".to_string(),
                artist_name: artist.to_string(),
                cover_url: None,
                release_type: "album".to_string(),
                release_date: None,
                track_count: Some(tracks.len() as i64),
                explicit: false,
                local_album_id: None,
                owned_tracks: 0,
            },
            tracks: tracks
                .iter()
                .enumerate()
                .map(|(i, (t, dur))| CatalogTrackResult {
                    provider: "deezer".to_string(),
                    id: format!("{}-{}", id, i),
                    title: t.to_string(),
                    artist_name: artist.to_string(),
                    album_id: id.to_string(),
                    album_title: title.to_string(),
                    cover_url: None,
                    duration_ms: *dur,
                    track_number: (i + 1) as i64,
                    disc_number: 1,
                    isrc: None,
                    preview_url: None,
                    explicit: false,
                    local_track_id: None,
                    local_quality_tier: None,
                    local_codec: None,
                    shared_from_album_id: None,
                    shared_from_album_title: None,
                })
                .collect(),
        }
    }

    #[test]
    fn sequel_rejection_blocks_jackboys_to_jackboys_2_and_overlap_wins() {
        assert!(has_mismatched_sequel_number("JACKBOYS", "JACKBOYS 2"));
        assert!(has_mismatched_sequel_number("Madvillainy", "Madvillainy 2: The Madlib Remix"));
        assert!(!has_mismatched_sequel_number("JACKBOYS", "JACKBOYS"));
        assert!(!is_likely_same_title("JACKBOYS", "JACKBOYS 2"));

        let locals = vec![
            mk_local(1, "HIGHEST IN THE ROOM (REMIX)", 1, 240_000),
            mk_local(2, "INTRO", 2, 46_000),
            mk_local(3, "GANG GANG", 3, 244_000),
            mk_local(4, "HAD ENOUGH", 4, 157_000),
            mk_local(5, "OUT WEST", 5, 157_000),
            mk_local(6, "WHAT TO DO?", 6, 250_000),
            mk_local(7, "GATTI", 7, 181_000),
        ];
        let refs: Vec<&LocalTrackLookup> = locals.iter().collect();

        let jackboys_2 = mk_cand_album(
            "j2",
            "JACKBOYS 2",
            "JACKBOYS & Travis Scott",
            &[("DUMBO", 180_000), ("KICK OUT", 170_000)],
        );
        let jackboys_1 = mk_cand_album(
            "j1",
            "JACKBOYS",
            "JACKBOYS",
            &[
                ("HIGHEST IN THE ROOM (REMIX)", 240_000),
                ("INTRO", 46_000),
                ("GANG GANG", 244_000),
                ("HAD ENOUGH", 157_000),
                ("OUT WEST", 157_000),
                ("WHAT TO DO?", 250_000),
                ("GATTI", 181_000),
            ],
        );

        let (ov2, _, sc2) = score_album_edition_candidate("JACKBOYS", "Travis Scott", &refs, &jackboys_2);
        let (ov1, ratio1, sc1) =
            score_album_edition_candidate("JACKBOYS", "Travis Scott", &refs, &jackboys_1);
        assert_eq!(ov2, 0);
        assert!(sc2 < 0.0);
        assert_eq!(ov1, 7);
        assert!((ratio1 - 1.0).abs() < f64::EPSILON);
        assert!(sc1 > 150.0);
    }

    #[test]
    fn transliterates_stylized_latin_characters_in_normalize_title() {
        assert_eq!(normalize_title("XØXØ"), "xoxo");
        assert_eq!(normalize_title("ØWAYYY"), "owayyy");
        assert_eq!(normalize_title("Sølange"), "solange");
        assert_eq!(normalize_title("THE RESURRECTIØN"), "the resurrection");
        assert_eq!(normalize_title("Łódź Æther Œuvre Straße Đuro"), "lodz aether oeuvre strasse duro");
    }

    #[test]
    fn pruning_imported_track_updates_missing_summary_and_drops_empty_groups() {
        let mut resp = MissingScanResponse {
            total_missing_tracks: 2,
            groups: vec![
                MissingAlbumGroup {
                    catalog_album_id: "alb1".to_string(),
                    artist_name: "Artist A".to_string(),
                    album_title: "Album One".to_string(),
                    release_type: "album".to_string(),
                    release_date: None,
                    cover_url: None,
                    owned_count: 9,
                    total_count: 10,
                    reason: "incomplete_album".to_string(),
                    local_album_id: Some(1),
                    auto_fill: true,
                    tracks: vec![MissingTrackItem {
                        catalog_track_id: "t1".to_string(),
                        catalog_album_id: "alb1".to_string(),
                        artist_name: "Artist A".to_string(),
                        album_title: "Album One".to_string(),
                        release_type: "album".to_string(),
                        cover_url: None,
                        title: "Missing Song".to_string(),
                        track_number: 10,
                        disc_number: 1,
                        duration_ms: 180_000,
                        isrc: None,
                        preview_url: None,
                        reason: "incomplete_album".to_string(),
                        local_album_id: Some(1),
                        replace_local_track_id: None,
                    }],
                },
                MissingAlbumGroup {
                    catalog_album_id: "alb2".to_string(),
                    artist_name: "Artist B".to_string(),
                    album_title: "Album Two".to_string(),
                    release_type: "album".to_string(),
                    release_date: None,
                    cover_url: None,
                    owned_count: 4,
                    total_count: 5,
                    reason: "incomplete_album".to_string(),
                    local_album_id: Some(2),
                    auto_fill: false,
                    tracks: vec![MissingTrackItem {
                        catalog_track_id: "t2".to_string(),
                        catalog_album_id: "alb2".to_string(),
                        artist_name: "Artist B".to_string(),
                        album_title: "Album Two".to_string(),
                        release_type: "album".to_string(),
                        cover_url: None,
                        title: "Another Song".to_string(),
                        track_number: 5,
                        disc_number: 1,
                        duration_ms: 200_000,
                        isrc: None,
                        preview_url: None,
                        reason: "incomplete_album".to_string(),
                        local_album_id: Some(2),
                        replace_local_track_id: None,
                    }],
                },
            ],
        };

        let changed = prune_imported_track_from_summary(
            &mut resp,
            Some("t1"),
            Some("alb1"),
            "Artist A",
            "Album One",
            "Missing Song",
        );
        assert!(changed);
        assert_eq!(resp.total_missing_tracks, 1);
        assert_eq!(resp.groups.len(), 1);
        assert_eq!(resp.groups[0].catalog_album_id, "alb2");
    }
}
