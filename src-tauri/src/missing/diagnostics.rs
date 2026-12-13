use crate::catalog::{CatalogService, LocalTrackLookup};
use crate::library::pairs::load_all_album_pairs;
use crate::missing::diff::{
    compute_missing_scan, fuzzy_similarity, has_mismatched_sequel_number,
    has_unasked_edition_keyword, normalize_title, strip_album_scoped_variants, MissingAlbumGroup,
    MissingTrackItem,
};
use anyhow::Result;
use chrono::Utc;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ClosestLocalCandidate {
    pub local_track_id: i64,
    pub local_album_id: i64,
    pub local_artist: String,
    pub local_album: String,
    pub local_title: String,
    pub track_number: Option<i64>,
    pub duration_ms: Option<i64>,
    pub duration_diff_ms: Option<i64>,
    pub title_similarity: f64,
    pub scope: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MissingTrackDiagnostic {
    pub catalog_track_id: String,
    pub catalog_album_id: String,
    pub artist_name: String,
    pub album_title: String,
    pub track_number: i64,
    pub title: String,
    pub duration_ms: i64,
    pub local_album_id: Option<i64>,
    pub local_album_title: Option<String>,
    pub reason_code: String,
    pub reason_detail: String,
    pub closest_local: Option<ClosestLocalCandidate>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MissingDiagnosticsResponse {
    pub generated_at: i64,
    pub total_groups: usize,
    pub total_missing_tracks: usize,
    pub reason_counts: BTreeMap<String, usize>,
    pub items: Vec<MissingTrackDiagnostic>,
    pub markdown: String,
}

fn score_closest_candidate(
    item: &MissingTrackItem,
    group: &MissingAlbumGroup,
    lt: &LocalTrackLookup,
    local_artist_display: &str,
    scope: &str,
) -> (f64, ClosestLocalCandidate) {
    let n_target = normalize_title(&item.title);
    let b_target = strip_album_scoped_variants(&item.title);
    let b_local = strip_album_scoped_variants(&lt.raw_title);

    let title_sim = if !n_target.is_empty() && lt.norm_title == n_target {
        1.0
    } else if !b_target.is_empty() && b_local == b_target {
        0.96
    } else if n_target.is_empty() && lt.raw_title.trim().eq_ignore_ascii_case(item.title.trim()) {
        1.0
    } else {
        fuzzy_similarity(&n_target, &lt.norm_title).max(fuzzy_similarity(&b_target, &b_local))
    };

    let dur_diff = match (item.duration_ms > 0, lt.duration_ms.filter(|&d| d > 0)) {
        (true, Some(ldur)) => Some(ldur - item.duration_ms),
        _ => None,
    };

    let scope_bonus = match scope {
        "same_album" => 40.0,
        "paired_album" => 35.0,
        "same_artist" => 20.0,
        _ => 0.0,
    };
    let same_tn = lt.track_number == Some(item.track_number) && item.track_number > 0;
    let isrc_hit = item
        .isrc
        .as_deref()
        .filter(|s| !s.is_empty())
        .and_then(|c| lt.isrc.as_deref().map(|lc| lc.eq_ignore_ascii_case(c)))
        .unwrap_or(false);

    let dur_score = dur_diff
        .map(|d| (1.0 - (d.abs() as f64 / 30_000.0).min(1.0)) * 20.0)
        .unwrap_or(5.0);

    let score = scope_bonus
        + (title_sim * 100.0)
        + if same_tn { 22.0 } else { 0.0 }
        + if isrc_hit { 60.0 } else { 0.0 }
        + dur_score;

    let _ = group;
    (
        score,
        ClosestLocalCandidate {
            local_track_id: lt.id,
            local_album_id: lt.album_id,
            local_artist: local_artist_display.to_string(),
            local_album: lt.album_title.clone(),
            local_title: lt.raw_title.clone(),
            track_number: lt.track_number,
            duration_ms: lt.duration_ms,
            duration_diff_ms: dur_diff,
            title_similarity: (title_sim * 100.0).round() / 100.0,
            scope: scope.to_string(),
        },
    )
}

pub async fn build_missing_diagnostics(
    catalog: &CatalogService,
    refresh: bool,
) -> Result<MissingDiagnosticsResponse> {
    let scan = compute_missing_scan(catalog, refresh).await?;
    let bundle = catalog.load_local_lookup().await?;

    let (album_info_map, pair_map): (
        HashMap<i64, (i64, String, String, i64)>,
        HashMap<i64, Vec<(i64, bool)>>,
    ) = catalog
        .db
        .run(|conn| {
            let mut m = HashMap::new();
            let mut st = conn.prepare(
                "SELECT al.id, ar.id, ar.display_name, al.title, al.owned_tracks
                 FROM local_albums al JOIN local_artists ar ON ar.id = al.artist_id",
            )?;
            let rows = st.query_map([], |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, i64>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, i64>(4)?,
                ))
            })?;
            for (aid, arid, arname, albtitle, owned) in rows.flatten() {
                m.insert(aid, (arid, arname, albtitle, owned));
            }
            let (pairs, _) = load_all_album_pairs(conn).unwrap_or_default();
            Ok((m, pairs))
        })
        .await?;

    let mut tracks_by_album: HashMap<i64, Vec<&LocalTrackLookup>> = HashMap::new();
    let mut tracks_by_artist: HashMap<i64, Vec<&LocalTrackLookup>> = HashMap::new();
    for lt in &bundle.tracks {
        tracks_by_album.entry(lt.album_id).or_default().push(lt);
        tracks_by_artist.entry(lt.artist_id).or_default().push(lt);
    }

    let mut items = Vec::with_capacity(scan.total_missing_tracks);
    let mut reason_counts: BTreeMap<String, usize> = BTreeMap::new();

    for group in &scan.groups {
        let local_album_meta = group.local_album_id.and_then(|id| album_info_map.get(&id));
        let local_album_title = local_album_meta.map(|m| m.2.clone());
        let local_artist_id = local_album_meta.map(|m| m.0);

        let paired_ids: Vec<i64> = group
            .local_album_id
            .and_then(|id| pair_map.get(&id))
            .map(|v| v.iter().map(|(pid, _)| *pid).collect())
            .unwrap_or_default();

        // Check if edition itself looks mismatched (< 40% owned or sequel/edition keyword mismatch)
        let edition_mismatch = if let Some((_, _, l_title, _)) = local_album_meta {
            let owned_ratio = if group.total_count > 0 {
                (group.owned_count as f64) / (group.total_count as f64)
            } else {
                1.0
            };
            has_mismatched_sequel_number(l_title, &group.album_title)
                || has_unasked_edition_keyword(l_title, &group.album_title)
                || (group.reason == "incomplete_album" && owned_ratio < 0.40)
        } else {
            false
        };

        for tr in &group.tracks {
            let mut best: Option<(f64, ClosestLocalCandidate)> = None;

            if let Some(aid) = group.local_album_id {
                if let Some(list) = tracks_by_album.get(&aid) {
                    for lt in list {
                        let artist_disp = album_info_map
                            .get(&lt.album_id)
                            .map(|m| m.1.as_str())
                            .unwrap_or(&lt.norm_artist);
                        let (sc, cand) =
                            score_closest_candidate(tr, group, lt, artist_disp, "same_album");
                        if best.as_ref().map(|b| sc > b.0).unwrap_or(true) {
                            best = Some((sc, cand));
                        }
                    }
                }
            }
            for pid in &paired_ids {
                if let Some(list) = tracks_by_album.get(pid) {
                    for lt in list {
                        let artist_disp = album_info_map
                            .get(&lt.album_id)
                            .map(|m| m.1.as_str())
                            .unwrap_or(&lt.norm_artist);
                        let (sc, cand) =
                            score_closest_candidate(tr, group, lt, artist_disp, "paired_album");
                        if best.as_ref().map(|b| sc > b.0).unwrap_or(true) {
                            best = Some((sc, cand));
                        }
                    }
                }
            }
            if let Some(arid) = local_artist_id {
                if let Some(list) = tracks_by_artist.get(&arid) {
                    for lt in list {
                        if Some(lt.album_id) != group.local_album_id
                            && !paired_ids.contains(&lt.album_id)
                        {
                            let artist_disp = album_info_map
                                .get(&lt.album_id)
                                .map(|m| m.1.as_str())
                                .unwrap_or(&lt.norm_artist);
                            let (sc, cand) =
                                score_closest_candidate(tr, group, lt, artist_disp, "same_artist");
                            if best.as_ref().map(|b| sc > b.0).unwrap_or(true) {
                                best = Some((sc, cand));
                            }
                        }
                    }
                }
            }
            // Global quick scan if best similarity < 0.85
            if best.as_ref().map(|b| b.1.title_similarity < 0.85).unwrap_or(true) {
                let n_target = normalize_title(&tr.title);
                if !n_target.is_empty() {
                    for lt in &bundle.tracks {
                        if lt.norm_title == n_target {
                            let artist_disp = album_info_map
                                .get(&lt.album_id)
                                .map(|m| m.1.as_str())
                                .unwrap_or(&lt.norm_artist);
                            let (sc, cand) =
                                score_closest_candidate(tr, group, lt, artist_disp, "global");
                            if best.as_ref().map(|b| sc > b.0).unwrap_or(true) {
                                best = Some((sc, cand));
                            }
                        }
                    }
                }
            }

            let closest = best.map(|(_, c)| c);
            let (reason_code, reason_detail) = if edition_mismatch {
                (
                    "EDITION_MISMATCH".to_string(),
                    format!(
                        "Catalog release '{}' appears to be a different edition/sequel from local '{}'",
                        group.album_title,
                        local_album_title.as_deref().unwrap_or("?")
                    ),
                )
            } else if let Some(c) = closest.as_ref() {
                let dur_abs = c.duration_diff_ms.map(|d| d.abs()).unwrap_or(0);
                if c.scope == "same_artist" && c.title_similarity >= 0.88 {
                    (
                        "PAIRED_CANDIDATE".to_string(),
                        format!(
                            "Exists in sibling local album '{}' — consider pairing via Pair with Album",
                            c.local_album
                        ),
                    )
                } else if c.scope == "global" && c.title_similarity >= 0.88 {
                    (
                        "ARTIST_MISMATCH".to_string(),
                        format!(
                            "Matching title exists under '{}' / '{}'",
                            c.local_artist, c.local_album
                        ),
                    )
                } else if (c.scope == "same_album" || c.scope == "paired_album")
                    && c.title_similarity >= 0.84
                    && dur_abs > 6000
                {
                    (
                        "DURATION_DIFF".to_string(),
                        format!(
                            "Title matches local '{}' closely (sim {:.2}) but duration differs by {:.1}s",
                            c.local_title,
                            c.title_similarity,
                            (dur_abs as f64) / 1000.0
                        ),
                    )
                } else if (c.scope == "same_album" || c.scope == "paired_album")
                    && !strip_album_scoped_variants(&tr.title).is_empty()
                    && strip_album_scoped_variants(&tr.title)
                        == strip_album_scoped_variants(&c.local_title)
                {
                    (
                        "VARIANT_MISMATCH".to_string(),
                        format!(
                            "Base title matches '{}' after stripping Live/Remix/feat variants",
                            c.local_title
                        ),
                    )
                } else if c.scope == "same_album" && c.track_number == Some(tr.track_number) {
                    (
                        "TITLE_MISMATCH_SAME_TRACK_NUM".to_string(),
                        format!(
                            "Local track #{} is '{}' (sim {:.2}, Δdur {:.1}s)",
                            tr.track_number,
                            c.local_title,
                            c.title_similarity,
                            (dur_abs as f64) / 1000.0
                        ),
                    )
                } else {
                    (
                        "NO_LOCAL_MATCH".to_string(),
                        format!(
                            "Closest local ({}) '{}' in '{}' scored sim {:.2}",
                            c.scope, c.local_title, c.local_album, c.title_similarity
                        ),
                    )
                }
            } else {
                (
                    "NO_LOCAL_MATCH".to_string(),
                    "No local track candidate found in library".to_string(),
                )
            };

            *reason_counts.entry(reason_code.clone()).or_insert(0) += 1;
            items.push(MissingTrackDiagnostic {
                catalog_track_id: tr.catalog_track_id.clone(),
                catalog_album_id: tr.catalog_album_id.clone(),
                artist_name: tr.artist_name.clone(),
                album_title: tr.album_title.clone(),
                track_number: tr.track_number,
                title: tr.title.clone(),
                duration_ms: tr.duration_ms,
                local_album_id: tr.local_album_id,
                local_album_title: local_album_title.clone(),
                reason_code,
                reason_detail,
                closest_local: closest,
            });
        }
    }

    let mut md = String::new();
    md.push_str(&format!(
        "# Missing Diagnostics Report ({} groups, {} missing tracks)\n\n",
        scan.groups.len(),
        items.len()
    ));
    if !reason_counts.is_empty() {
        md.push_str("## Breakdown by Reason\n");
        for (code, count) in &reason_counts {
            md.push_str(&format!("- `{}`: {}\n", code, count));
        }
        md.push('\n');
    }
    if items.is_empty() {
        md.push_str("No missing tracks detected.\n");
    } else {
        md.push_str("| Artist | Catalog Album (ID) | # | Catalog Track | Reason | Closest Local Candidate |\n");
        md.push_str("| --- | --- | ---: | --- | --- | --- |\n");
        for it in items.iter().take(250) {
            let closest_str = match &it.closest_local {
                Some(c) => format!(
                    "[{}] {} / {} (#{:?}, sim {:.2}, Δ{}ms)",
                    c.scope,
                    c.local_album,
                    c.local_title,
                    c.track_number.unwrap_or(0),
                    c.title_similarity,
                    c.duration_diff_ms.unwrap_or(0)
                ),
                None => "—".to_string(),
            };
            md.push_str(&format!(
                "| {} | {} (`{}`) | {} | {} | `{}` | {} |\n",
                it.artist_name.replace('|', "/"),
                it.album_title.replace('|', "/"),
                it.catalog_album_id,
                it.track_number,
                it.title.replace('|', "/"),
                it.reason_code,
                closest_str.replace('|', "/")
            ));
        }
        if items.len() > 250 {
            md.push_str(&format!(
                "\n_Truncated markdown table at 250 of {} items (all {} present in JSON)._\n",
                items.len(),
                items.len()
            ));
        }
    }

    Ok(MissingDiagnosticsResponse {
        generated_at: Utc::now().timestamp(),
        total_groups: scan.groups.len(),
        total_missing_tracks: items.len(),
        reason_counts,
        items,
        markdown: md,
    })
}
