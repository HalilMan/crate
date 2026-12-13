use crate::catalog::is_extra_release_title;
use crate::missing::diff::normalize_title;
use anyhow::Result;
use chrono::Utc;
use regex::Regex;
use rusqlite::{params, Connection};
use std::collections::{HashMap, HashSet};
use std::sync::OnceLock;

#[derive(Debug, Clone)]
pub struct AlbumPairSummary {
    pub id: i64,
    pub artist_id: i64,
    pub title: String,
    #[allow(dead_code)]
    pub owned_tracks: i64,
    pub min_track_num: Option<i64>,
    pub max_track_num: Option<i64>,
    pub norm_track_titles: Vec<String>,
}

fn edition_paren_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?i)\s*[\(\[]\s*(super\s+deluxe|digital\s+deluxe|deluxe(\s+edition)?|bonus(\s+tracks?)?|expanded(\s+edition)?|extended(\s+edition)?|complete(\s+edition)?|special(\s+edition)?|collector'?s?(\s+edition)?|anniversary(\s+edition)?|flxtra|tour(\s+edition)?)\s*[\)\]]").unwrap()
    })
}

fn edition_tail_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?i)(\s*[-–—:]\s*(super\s+deluxe|digital\s+deluxe|deluxe(\s+edition)?|bonus(\s+tracks?)?|expanded(\s+edition)?|flxtra|sorry\s+4\s+da\s+wait)\s*$|\s+(super\s+deluxe|digital\s+deluxe|deluxe(\s+edition)?|bonus\s+tracks|expanded(\s+edition)?|flxtra)\s*$)").unwrap()
    })
}

pub fn strip_edition_suffix(title: &str) -> String {
    let mut cur = title.trim().to_string();
    for _ in 0..3 {
        let next = edition_paren_regex().replace_all(&cur, " ").to_string();
        let next2 = edition_tail_regex().replace_all(&next, " ").to_string();
        if next2.trim() == cur.trim() {
            break;
        }
        cur = next2;
    }
    normalize_title(&cur)
}

fn is_continuation_pair(a: &AlbumPairSummary, b: &AlbumPairSummary) -> bool {
    // One album starts at 1 and the other starts at max(a) + 1 (e.g., 1..18 & 19..20, or 1..30 & 31..34)
    let (base, ext) = match (
        a.min_track_num,
        a.max_track_num,
        b.min_track_num,
        b.max_track_num,
    ) {
        (Some(amin), Some(amax), Some(bmin), _) if amin <= 1 && bmin > 1 && bmin >= amax + 1 && bmin <= amax + 2 => {
            (a, b)
        }
        (Some(amin), _, Some(bmin), Some(bmax)) if bmin <= 1 && amin > 1 && amin >= bmax + 1 && amin <= bmax + 2 => {
            (b, a)
        }
        _ => return false,
    };

    let base_a = strip_edition_suffix(&base.title);
    let base_b = strip_edition_suffix(&ext.title);
    if !base_a.is_empty() && base_a == base_b {
        return true;
    }
    let norm_a = normalize_title(&base.title);
    let norm_b = normalize_title(&ext.title);
    if !norm_a.is_empty()
        && !norm_b.is_empty()
        && (norm_b.starts_with(&format!("{} ", norm_a))
            || norm_a.starts_with(&format!("{} ", norm_b)))
    {
        return true;
    }
    false
}

pub fn compute_paired_albums(
    albums: &[AlbumPairSummary],
    manual_pairs: &[(i64, i64)],
) -> HashMap<i64, Vec<(i64, bool)>> {
    let mut pair_edges: HashMap<(i64, i64), bool> = HashMap::new(); // (min, max) -> is_auto

    let mut add_edge = |x: i64, y: i64, is_auto: bool| {
        if x == y {
            return;
        }
        let key = if x < y { (x, y) } else { (y, x) };
        match pair_edges.get(&key) {
            Some(&existing_auto) if !existing_auto => {} // keep manual precedence
            _ => {
                pair_edges.insert(key, is_auto);
            }
        }
    };

    // Group by artist_id for auto-detection
    let mut by_artist: HashMap<i64, Vec<&AlbumPairSummary>> = HashMap::new();
    for alb in albums {
        by_artist.entry(alb.artist_id).or_default().push(alb);
    }

    for list in by_artist.values() {
        for i in 0..list.len() {
            let a = list[i];
            if is_extra_release_title(&a.title) {
                continue;
            }
            let base_a = strip_edition_suffix(&a.title);
            let norm_a = normalize_title(&a.title);
            let set_a: HashSet<&str> = a
                .norm_track_titles
                .iter()
                .map(|s| s.as_str())
                .filter(|s| s.len() >= 3)
                .collect();

            for j in (i + 1)..list.len() {
                let b = list[j];
                if is_extra_release_title(&b.title) {
                    continue;
                }
                let base_b = strip_edition_suffix(&b.title);
                let norm_b = normalize_title(&b.title);

                // 1. Track-number continuation (1..18 + 19..20, or 1..30 + 31..34)
                if is_continuation_pair(a, b) {
                    add_edge(a.id, b.id, true);
                    continue;
                }

                // 2. Edition / Base-title sibling (Flex Musix <-> Flex Musix (FLXTRA), Days Before Rodeo <-> Digital Deluxe)
                if !base_a.is_empty() && base_a == base_b && norm_a != norm_b {
                    add_edge(a.id, b.id, true);
                    continue;
                }

                // 3. Early EP <-> Full Album shared track overlap (>= 2 shared tracks and >= 50% of smaller)
                let set_b: HashSet<&str> = b
                    .norm_track_titles
                    .iter()
                    .map(|s| s.as_str())
                    .filter(|s| s.len() >= 3)
                    .collect();
                if !set_a.is_empty() && !set_b.is_empty() {
                    let smaller = set_a.len().min(set_b.len());
                    let larger = set_a.len().max(set_b.len());
                    if smaller >= 2 && smaller <= 8 && larger > smaller {
                        let shared = set_a.intersection(&set_b).count();
                        if shared >= 2 && (shared * 2) >= smaller {
                            add_edge(a.id, b.id, true);
                        }
                    }
                }
            }
        }
    }

    // Apply persisted manual pairs last (always overrides is_auto = false)
    for &(a, b) in manual_pairs {
        add_edge(a, b, false);
    }

    let mut out: HashMap<i64, Vec<(i64, bool)>> = HashMap::new();
    for ((a, b), is_auto) in pair_edges {
        out.entry(a).or_default().push((b, is_auto));
        out.entry(b).or_default().push((a, is_auto));
    }
    for v in out.values_mut() {
        v.sort_by_key(|(id, _)| *id);
    }
    out
}

pub fn load_all_album_pairs(
    conn: &Connection,
) -> Result<(HashMap<i64, Vec<(i64, bool)>>, HashMap<i64, String>)> {
    let mut summaries: HashMap<i64, AlbumPairSummary> = HashMap::new();
    let mut album_titles: HashMap<i64, String> = HashMap::new();

    {
        let mut st = conn.prepare(
            "SELECT id, artist_id, title, owned_tracks FROM local_albums",
        )?;
        let rows = st.query_map([], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, i64>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, i64>(3)?,
            ))
        })?;
        for (id, artist_id, title, owned_tracks) in rows.flatten() {
            album_titles.insert(id, title.clone());
            summaries.insert(
                id,
                AlbumPairSummary {
                    id,
                    artist_id,
                    title,
                    owned_tracks,
                    min_track_num: None,
                    max_track_num: None,
                    norm_track_titles: Vec::new(),
                },
            );
        }
    }

    {
        let mut st = conn.prepare(
            "SELECT album_id, track_number, title FROM local_tracks",
        )?;
        let rows = st.query_map([], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, Option<i64>>(1)?,
                r.get::<_, String>(2)?,
            ))
        })?;
        for (alb_id, tn_opt, title) in rows.flatten() {
            if let Some(sum) = summaries.get_mut(&alb_id) {
                if let Some(tn) = tn_opt.filter(|&n| n > 0) {
                    sum.min_track_num = Some(sum.min_track_num.map(|m| m.min(tn)).unwrap_or(tn));
                    sum.max_track_num = Some(sum.max_track_num.map(|m| m.max(tn)).unwrap_or(tn));
                }
                let nt = normalize_title(&title);
                if !nt.is_empty() {
                    sum.norm_track_titles.push(nt);
                }
            }
        }
    }

    let mut manual_pairs: Vec<(i64, i64)> = Vec::new();
    if let Ok(mut st) = conn.prepare("SELECT album_a_id, album_b_id FROM album_pairs WHERE is_auto = 0")
    {
        if let Ok(rows) = st.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?))) {
            for r in rows.flatten() {
                manual_pairs.push(r);
            }
        }
    }

    let list: Vec<AlbumPairSummary> = summaries.into_values().collect();
    let map = compute_paired_albums(&list, &manual_pairs);
    Ok((map, album_titles))
}

pub fn upsert_manual_pair(conn: &Connection, album_a_id: i64, album_b_id: i64) -> Result<()> {
    if album_a_id == album_b_id {
        return Ok(());
    }
    let (a, b) = if album_a_id < album_b_id {
        (album_a_id, album_b_id)
    } else {
        (album_b_id, album_a_id)
    };
    let now = Utc::now().timestamp();
    conn.execute(
        "INSERT INTO album_pairs (album_a_id, album_b_id, is_auto, created_at)
         VALUES (?1, ?2, 0, ?3)
         ON CONFLICT(album_a_id, album_b_id) DO UPDATE SET is_auto = 0",
        params![a, b, now],
    )?;
    let _ = conn.execute(
        "DELETE FROM catalog_cache WHERE cache_key LIKE 'missing:%'",
        [],
    );
    Ok(())
}

pub fn delete_manual_pair(conn: &Connection, album_a_id: i64, album_b_id: i64) -> Result<()> {
    let (a, b) = if album_a_id < album_b_id {
        (album_a_id, album_b_id)
    } else {
        (album_b_id, album_a_id)
    };
    conn.execute(
        "DELETE FROM album_pairs WHERE album_a_id = ?1 AND album_b_id = ?2",
        params![a, b],
    )?;
    let _ = conn.execute(
        "DELETE FROM catalog_cache WHERE cache_key LIKE 'missing:%'",
        [],
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mk(
        id: i64,
        artist_id: i64,
        title: &str,
        min_tn: Option<i64>,
        max_tn: Option<i64>,
        tracks: &[&str],
    ) -> AlbumPairSummary {
        AlbumPairSummary {
            id,
            artist_id,
            title: title.to_string(),
            owned_tracks: tracks.len() as i64,
            min_track_num: min_tn,
            max_track_num: max_tn,
            norm_track_titles: tracks.iter().map(|t| normalize_title(t)).collect(),
        }
    }

    #[test]
    fn auto_pairs_continuation_deluxe_and_ep_to_album_without_false_positives() {
        let albums = vec![
            // Osamason Jump Out 1-18 + Bonus Tracks 19-20
            mk(1, 10, "Jump Out", Some(1), Some(18), &["Southside", "Fool", "GTFO"]),
            mk(2, 10, "Jump Out (Bonus Tracks)", Some(19), Some(20), &["Logo", "Luv"]),
            // Osamason Flex Musix + FLXTRA
            mk(3, 10, "Flex Musix", Some(1), Some(17), &["Cartel", "Rehhab", "Flxr"]),
            mk(4, 10, "Flex Musix (FLXTRA)", Some(1), Some(23), &["Cartel", "Rehhab", "Flxr", "Uno"]),
            // Playboi Carti MUSIC 1-30 + SORRY 4 DA WAIT 31-34
            mk(5, 20, "MUSIC", Some(1), Some(30), &["POP OUT", "CRUSH", "EVIL J0RDAN"]),
            mk(6, 20, "MUSIC - SORRY 4 DA WAIT", Some(31), Some(34), &["DIFFERENT DAY", "2024", "BACKR00MS", "FOMDJ"]),
            // Early EP <-> Full Album
            mk(7, 30, "Early EP", Some(1), Some(3), &["Track One", "Track Two", "EP Only"]),
            mk(8, 30, "Debut Album", Some(1), Some(10), &["Intro", "Track One", "Track Two", "Outro"]),
            // Unrelated + Remix Extra (should NOT auto-pair)
            mk(9, 40, "to hell with it", Some(1), Some(10), &["Pain", "I must apologise"]),
            mk(10, 40, "to hell with it (Remixes)", Some(1), Some(10), &["Pain Remix"]),
        ];

        let map = compute_paired_albums(&albums, &[]);
        assert!(map.get(&1).unwrap().iter().any(|&(id, auto)| id == 2 && auto));
        assert!(map.get(&2).unwrap().iter().any(|&(id, auto)| id == 1 && auto));
        assert!(map.get(&3).unwrap().iter().any(|&(id, _)| id == 4));
        assert!(map.get(&5).unwrap().iter().any(|&(id, _)| id == 6));
        assert!(map.get(&7).unwrap().iter().any(|&(id, _)| id == 8));
        assert!(map.get(&9).is_none());
        assert!(map.get(&10).is_none());
    }
}
