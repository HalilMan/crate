use crate::db::{LibraryStats, LocalAlbum, LocalAlbumSummary, LocalArtist, LocalTrack, PairedAlbumInfo};
use crate::library::pairs::{delete_manual_pair, load_all_album_pairs, upsert_manual_pair};
use crate::library::scanner::scan_library;
use crate::server::state::{ApiError, AppState};
use axum::body::Body;
use axum::extract::{Path, Query, State};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use lofty::file::TaggedFileExt;
use lofty::probe::Probe;
use rusqlite::params;
use serde::Deserialize;
use std::io::{Read, Seek, SeekFrom};

pub async fn get_stats(State(st): State<AppState>) -> Result<Json<LibraryStats>, ApiError> {
    let lib_path = st.cfg.read().unwrap().library_path.clone();
    let stats = st
        .db
        .run(move |conn| {
            let total_artists: i64 =
                conn.query_row("SELECT COUNT(*) FROM local_artists", [], |r| r.get(0))?;
            let total_albums: i64 =
                conn.query_row("SELECT COUNT(*) FROM local_albums", [], |r| r.get(0))?;
            let total_tracks: i64 =
                conn.query_row("SELECT COUNT(*) FROM local_tracks", [], |r| r.get(0))?;
            let flac_count: i64 = conn.query_row(
                "SELECT COUNT(*) FROM local_tracks WHERE codec = 'flac'",
                [],
                |r| r.get(0),
            )?;
            let mp3_count: i64 = conn.query_row(
                "SELECT COUNT(*) FROM local_tracks WHERE codec = 'mp3'",
                [],
                |r| r.get(0),
            )?;
            let wav_count: i64 = conn.query_row(
                "SELECT COUNT(*) FROM local_tracks WHERE codec = 'wav'",
                [],
                |r| r.get(0),
            )?;
            let other_count = (total_tracks - flac_count - mp3_count - wav_count).max(0);
            let hires_count: i64 = conn.query_row(
                "SELECT COUNT(*) FROM local_tracks WHERE bit_depth >= 24 OR sample_rate > 48000",
                [],
                |r| r.get(0),
            )?;
            let lossy_upgradeable_count: i64 = conn.query_row(
                "SELECT COUNT(*) FROM local_tracks WHERE quality_tier = 'lossy_upgradeable'",
                [],
                |r| r.get(0),
            )?;
            let local_only_artists: i64 = conn.query_row(
                "SELECT COUNT(*) FROM local_artists WHERE is_local_only = 1",
                [],
                |r| r.get(0),
            )?;
            let tracked_discography_artists: i64 = conn.query_row(
                "SELECT COUNT(*) FROM local_artists WHERE track_discography = 1",
                [],
                |r| r.get(0),
            )?;
            let total_size_bytes: i64 = conn.query_row(
                "SELECT COALESCE(SUM(file_size), 0) FROM local_tracks",
                [],
                |r| r.get(0),
            )?;
            let last_scan_at: Option<i64> = conn
                .query_row("SELECT MAX(updated_at) FROM local_tracks", [], |r| r.get(0))
                .ok()
                .flatten();

            Ok(LibraryStats {
                total_artists,
                total_albums,
                total_tracks,
                flac_count,
                mp3_count,
                wav_count,
                other_count,
                hires_count,
                lossy_upgradeable_count,
                local_only_artists,
                tracked_discography_artists,
                library_path: lib_path,
                total_size_bytes,
                last_scan_at,
            })
        })
        .await?;
    Ok(Json(stats))
}

pub async fn trigger_scan(
    State(st): State<AppState>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let db = st.db.clone();
    let cfg = st.cfg.read().unwrap().clone();
    let events = st.events.clone();
    tokio::spawn(async move {
        let _ = scan_library(db, cfg, events).await;
    });
    Ok(Json(serde_json::json!({ "started": true })))
}

#[derive(Deserialize)]
pub struct ArtistsQuery {
    pub q: Option<String>,
}

pub async fn list_artists(
    State(st): State<AppState>,
    Query(query): Query<ArtistsQuery>,
) -> Result<Json<Vec<LocalArtist>>, ApiError> {
    let q = query.q.unwrap_or_default().trim().to_ascii_lowercase();
    let artists = st
        .db
        .run(move |conn| {
            let mut stmt = conn.prepare(
                "SELECT ar.id, ar.folder_name, ar.display_name, ar.deezer_id, ar.mbid, ar.itunes_id,
                        ar.image_url, ar.banner_path, ar.track_discography, ar.is_local_only,
                        (SELECT COUNT(*) FROM local_albums al WHERE al.artist_id = ar.id),
                        (SELECT COUNT(*) FROM local_tracks t WHERE t.artist_id = ar.id),
                        (SELECT COUNT(*) FROM local_tracks t WHERE t.artist_id = ar.id AND t.codec = 'mp3')
                 FROM local_artists ar
                 ORDER BY ar.display_name COLLATE NOCASE ASC",
            )?;
            let rows = stmt.query_map([], |r| {
                Ok(LocalArtist {
                    id: r.get(0)?,
                    folder_name: r.get(1)?,
                    display_name: r.get(2)?,
                    deezer_id: r.get(3)?,
                    mbid: r.get(4)?,
                    itunes_id: r.get(5)?,
                    image_url: r.get(6)?,
                    banner_path: r.get(7)?,
                    track_discography: r.get::<_, i64>(8)? != 0,
                    is_local_only: r.get::<_, i64>(9)? != 0,
                    album_count: r.get(10)?,
                    track_count: r.get(11)?,
                    mp3_count: r.get(12)?,
                })
            })?;
            let mut out = Vec::new();
            for r in rows.flatten() {
                if q.is_empty() || r.display_name.to_ascii_lowercase().contains(&q) {
                    out.push(r);
                }
            }
            Ok(out)
        })
        .await?;
    Ok(Json(artists))
}

pub async fn get_artist_detail(
    State(st): State<AppState>,
    Path(id): Path<i64>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let (artist, albums) = st
        .db
        .run(move |conn| {
            let artist = conn.query_row(
                "SELECT ar.id, ar.folder_name, ar.display_name, ar.deezer_id, ar.mbid, ar.itunes_id,
                        ar.image_url, ar.banner_path, ar.track_discography, ar.is_local_only,
                        (SELECT COUNT(*) FROM local_albums al WHERE al.artist_id = ar.id),
                        (SELECT COUNT(*) FROM local_tracks t WHERE t.artist_id = ar.id),
                        (SELECT COUNT(*) FROM local_tracks t WHERE t.artist_id = ar.id AND t.codec = 'mp3')
                 FROM local_artists ar WHERE ar.id = ?1",
                params![id],
                |r| {
                    Ok(LocalArtist {
                        id: r.get(0)?,
                        folder_name: r.get(1)?,
                        display_name: r.get(2)?,
                        deezer_id: r.get(3)?,
                        mbid: r.get(4)?,
                        itunes_id: r.get(5)?,
                        image_url: r.get(6)?,
                        banner_path: r.get(7)?,
                        track_discography: r.get::<_, i64>(8)? != 0,
                        is_local_only: r.get::<_, i64>(9)? != 0,
                        album_count: r.get(10)?,
                        track_count: r.get(11)?,
                        mp3_count: r.get(12)?,
                    })
                },
            )?;
            let mut st_alb = conn.prepare(
                "SELECT al.id, al.artist_id, ar.display_name, al.folder_path, al.title,
                        al.catalog_provider, al.catalog_id, al.release_type, al.release_year,
                        al.expected_tracks, al.owned_tracks, al.cover_path, al.cover_url, al.auto_fill
                 FROM local_albums al
                 JOIN local_artists ar ON ar.id = al.artist_id
                 WHERE al.artist_id = ?1
                 ORDER BY al.release_year DESC, al.title COLLATE NOCASE ASC",
            )?;
            let rows = st_alb.query_map(params![id], |r| {
                Ok(LocalAlbum {
                    id: r.get(0)?,
                    artist_id: r.get(1)?,
                    artist_name: r.get(2)?,
                    folder_path: r.get(3)?,
                    title: r.get(4)?,
                    catalog_provider: r.get(5)?,
                    catalog_id: r.get(6)?,
                    release_type: r.get(7)?,
                    release_year: r.get(8)?,
                    expected_tracks: r.get(9)?,
                    owned_tracks: r.get(10)?,
                    cover_path: r.get(11)?,
                    cover_url: r.get(12)?,
                    auto_fill: r.get::<_, i64>(13)? != 0,
                    effective_owned_tracks: None,
                    paired_album_ids: vec![],
                })
            })?;
            let mut albums_vec = rows.flatten().collect::<Vec<_>>();
            let (pair_map, _) = load_all_album_pairs(conn).unwrap_or_default();
            let mut owned_by_id: std::collections::HashMap<i64, i64> = std::collections::HashMap::new();
            for a in &albums_vec {
                owned_by_id.insert(a.id, a.owned_tracks);
            }
            for a in &mut albums_vec {
                if let Some(pairs) = pair_map.get(&a.id) {
                    let pids: Vec<i64> = pairs.iter().map(|(pid, _)| *pid).collect();
                    let extra: i64 = pids
                        .iter()
                        .filter_map(|pid| owned_by_id.get(pid))
                        .sum();
                    a.effective_owned_tracks = Some(a.owned_tracks + extra);
                    a.paired_album_ids = pids;
                } else {
                    a.effective_owned_tracks = Some(a.owned_tracks);
                }
            }
            Ok((artist, albums_vec))
        })
        .await?;

    Ok(Json(serde_json::json!({ "artist": artist, "albums": albums })))
}

#[derive(Deserialize)]
pub struct PatchArtistBody {
    pub track_discography: Option<bool>,
    pub is_local_only: Option<bool>,
}

pub async fn patch_artist(
    State(st): State<AppState>,
    Path(id): Path<i64>,
    Json(body): Json<PatchArtistBody>,
) -> Result<Json<LocalArtist>, ApiError> {
    let artist = st
        .db
        .run(move |conn| {
            if let Some(td) = body.track_discography {
                conn.execute(
                    "UPDATE local_artists SET track_discography = ?1 WHERE id = ?2",
                    params![if td { 1 } else { 0 }, id],
                )?;
            }
            if let Some(lo) = body.is_local_only {
                conn.execute(
                    "UPDATE local_artists SET is_local_only = ?1 WHERE id = ?2",
                    params![if lo { 1 } else { 0 }, id],
                )?;
            }
            let artist = conn.query_row(
                "SELECT ar.id, ar.folder_name, ar.display_name, ar.deezer_id, ar.mbid, ar.itunes_id,
                        ar.image_url, ar.banner_path, ar.track_discography, ar.is_local_only,
                        (SELECT COUNT(*) FROM local_albums al WHERE al.artist_id = ar.id),
                        (SELECT COUNT(*) FROM local_tracks t WHERE t.artist_id = ar.id),
                        (SELECT COUNT(*) FROM local_tracks t WHERE t.artist_id = ar.id AND t.codec = 'mp3')
                 FROM local_artists ar WHERE ar.id = ?1",
                params![id],
                |r| {
                    Ok(LocalArtist {
                        id: r.get(0)?,
                        folder_name: r.get(1)?,
                        display_name: r.get(2)?,
                        deezer_id: r.get(3)?,
                        mbid: r.get(4)?,
                        itunes_id: r.get(5)?,
                        image_url: r.get(6)?,
                        banner_path: r.get(7)?,
                        track_discography: r.get::<_, i64>(8)? != 0,
                        is_local_only: r.get::<_, i64>(9)? != 0,
                        album_count: r.get(10)?,
                        track_count: r.get(11)?,
                        mp3_count: r.get(12)?,
                    })
                },
            )?;
            Ok(artist)
        })
        .await?;
    Ok(Json(artist))
}

#[derive(Deserialize)]
pub struct AlbumsQuery {
    pub q: Option<String>,
    pub sort: Option<String>,
    pub limit: Option<usize>,
}

pub fn query_library_albums(
    conn: &rusqlite::Connection,
    q: &str,
    sort: &str,
    limit: Option<usize>,
) -> anyhow::Result<Vec<LocalAlbumSummary>> {
    let mut stmt = conn.prepare(
        "SELECT al.id, al.artist_id, ar.display_name, al.folder_path, al.title,
                al.catalog_provider, al.catalog_id, al.release_type, al.release_year,
                al.expected_tracks, al.owned_tracks, al.cover_path, al.cover_url, al.auto_fill,
                ar.is_local_only, ar.track_discography,
                COALESCE(MAX(t.mtime), al.updated_at) AS latest_mtime,
                COALESCE(SUM(CASE WHEN LOWER(t.codec) = 'flac' THEN 1 ELSE 0 END), 0) AS flac_count,
                COALESCE(SUM(CASE WHEN LOWER(t.codec) = 'wav' THEN 1 ELSE 0 END), 0) AS wav_count,
                COALESCE(SUM(CASE WHEN LOWER(t.codec) = 'mp3' THEN 1 ELSE 0 END), 0) AS mp3_count,
                COALESCE(SUM(CASE WHEN t.bit_depth >= 24 OR t.sample_rate > 48000 THEN 1 ELSE 0 END), 0) AS hires_count,
                MAX(t.bit_depth) AS max_bit_depth,
                MAX(t.sample_rate) AS max_sample_rate,
                COALESCE(MAX(t.codec), '') AS primary_codec
         FROM local_albums al
         JOIN local_artists ar ON ar.id = al.artist_id
         LEFT JOIN local_tracks t ON t.album_id = al.id
         GROUP BY al.id",
    )?;

    let rows = stmt.query_map([], |r| {
        let flac_count: i64 = r.get(17)?;
        let wav_count: i64 = r.get(18)?;
        let mp3_count: i64 = r.get(19)?;
        let hires_count: i64 = r.get(20)?;
        let max_bit_depth: Option<i64> = r.get(21)?;
        let max_sample_rate: Option<i64> = r.get(22)?;
        let primary_codec: String = r.get(23)?;

        let quality_summary = if hires_count > 0 && mp3_count == 0 {
            let bits = max_bit_depth.unwrap_or(24).max(24);
            let khz = (max_sample_rate.unwrap_or(96000) + 500) / 1000;
            format!("{}·{}", bits, khz)
        } else if flac_count > 0 && mp3_count == 0 {
            "FLAC".to_string()
        } else if wav_count > 0 && mp3_count == 0 {
            "WAV".to_string()
        } else if mp3_count > 0 && (flac_count + wav_count) == 0 {
            "MP3".to_string()
        } else if mp3_count > 0 {
            "MIXED".to_string()
        } else if !primary_codec.is_empty() {
            primary_codec.to_ascii_uppercase()
        } else {
            "—".to_string()
        };

        let owned_tracks: i64 = r.get(10)?;
        Ok(LocalAlbumSummary {
            id: r.get(0)?,
            artist_id: r.get(1)?,
            artist_name: r.get(2)?,
            folder_path: r.get(3)?,
            title: r.get(4)?,
            catalog_provider: r.get(5)?,
            catalog_id: r.get(6)?,
            release_type: r.get(7)?,
            release_year: r.get(8)?,
            expected_tracks: r.get(9)?,
            owned_tracks,
            effective_owned_tracks: owned_tracks,
            paired_album_ids: vec![],
            cover_path: r.get(11)?,
            cover_url: r.get(12)?,
            auto_fill: r.get::<_, i64>(13)? != 0,
            artist_is_local_only: r.get::<_, i64>(14)? != 0,
            artist_track_discography: r.get::<_, i64>(15)? != 0,
            latest_mtime: r.get(16)?,
            flac_count,
            wav_count,
            mp3_count,
            hires_count,
            max_bit_depth,
            max_sample_rate,
            primary_codec,
            quality_summary,
        })
    })?;

    let mut all_albums = rows.flatten().collect::<Vec<_>>();
    let (pair_map, _) = load_all_album_pairs(conn).unwrap_or_default();
    let owned_by_id: std::collections::HashMap<i64, i64> =
        all_albums.iter().map(|a| (a.id, a.owned_tracks)).collect();

    for a in &mut all_albums {
        if let Some(pairs) = pair_map.get(&a.id) {
            let pids: Vec<i64> = pairs.iter().map(|(pid, _)| *pid).collect();
            let extra: i64 = pids.iter().filter_map(|pid| owned_by_id.get(pid)).sum();
            a.effective_owned_tracks = a.owned_tracks + extra;
            a.paired_album_ids = pids;
        }
    }

    let q_lc = q.trim().to_ascii_lowercase();
    let mut filtered = if q_lc.is_empty() {
        all_albums
    } else {
        all_albums
            .into_iter()
            .filter(|a| {
                a.title.to_ascii_lowercase().contains(&q_lc)
                    || a.artist_name.to_ascii_lowercase().contains(&q_lc)
            })
            .collect()
    };

    match sort {
        "alpha" => {
            filtered.sort_by(|a, b| {
                a.title
                    .to_ascii_lowercase()
                    .cmp(&b.title.to_ascii_lowercase())
                    .then_with(|| {
                        a.artist_name
                            .to_ascii_lowercase()
                            .cmp(&b.artist_name.to_ascii_lowercase())
                    })
            });
        }
        "year" => {
            filtered.sort_by(|a, b| match (b.release_year, a.release_year) {
                (Some(by), Some(ay)) => by
                    .cmp(&ay)
                    .then_with(|| a.title.to_ascii_lowercase().cmp(&b.title.to_ascii_lowercase())),
                (Some(_), None) => std::cmp::Ordering::Less,
                (None, Some(_)) => std::cmp::Ordering::Greater,
                (None, None) => a.title.to_ascii_lowercase().cmp(&b.title.to_ascii_lowercase()),
            });
        }
        "incomplete" => {
            filtered.sort_by(|a, b| {
                let a_miss = if !a.artist_is_local_only {
                    a.expected_tracks
                        .unwrap_or(0)
                        .saturating_sub(a.effective_owned_tracks)
                } else {
                    0
                };
                let b_miss = if !b.artist_is_local_only {
                    b.expected_tracks
                        .unwrap_or(0)
                        .saturating_sub(b.effective_owned_tracks)
                } else {
                    0
                };
                let a_inc = a_miss > 0;
                let b_inc = b_miss > 0;
                b_inc
                    .cmp(&a_inc)
                    .then_with(|| b_miss.cmp(&a_miss))
                    .then_with(|| b.latest_mtime.cmp(&a.latest_mtime))
            });
        }
        _ => {
            filtered.sort_by(|a, b| {
                b.latest_mtime
                    .cmp(&a.latest_mtime)
                    .then_with(|| a.title.to_ascii_lowercase().cmp(&b.title.to_ascii_lowercase()))
            });
        }
    }

    if let Some(lim) = limit {
        filtered.truncate(lim);
    }

    Ok(filtered)
}

pub async fn list_albums(
    State(st): State<AppState>,
    Query(query): Query<AlbumsQuery>,
) -> Result<Json<Vec<LocalAlbumSummary>>, ApiError> {
    let q = query.q.unwrap_or_default();
    let sort = query.sort.unwrap_or_else(|| "recent".to_string());
    let limit = query.limit;
    let albums = st
        .db
        .run(move |conn| query_library_albums(conn, &q, &sort, limit))
        .await?;
    Ok(Json(albums))
}

pub async fn get_album_detail(
    State(st): State<AppState>,
    Path(id): Path<i64>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let (album, tracks) = st
        .db
        .run(move |conn| {
            let album = conn.query_row(
                "SELECT al.id, al.artist_id, ar.display_name, al.folder_path, al.title,
                        al.catalog_provider, al.catalog_id, al.release_type, al.release_year,
                        al.expected_tracks, al.owned_tracks, al.cover_path, al.cover_url, al.auto_fill
                 FROM local_albums al
                 JOIN local_artists ar ON ar.id = al.artist_id
                 WHERE al.id = ?1",
                params![id],
                |r| {
                    Ok(LocalAlbum {
                        id: r.get(0)?,
                        artist_id: r.get(1)?,
                        artist_name: r.get(2)?,
                        folder_path: r.get(3)?,
                        title: r.get(4)?,
                        catalog_provider: r.get(5)?,
                        catalog_id: r.get(6)?,
                        release_type: r.get(7)?,
                        release_year: r.get(8)?,
                        expected_tracks: r.get(9)?,
                        owned_tracks: r.get(10)?,
                        cover_path: r.get(11)?,
                        cover_url: r.get(12)?,
                        auto_fill: r.get::<_, i64>(13)? != 0,
                        effective_owned_tracks: None,
                        paired_album_ids: vec![],
                    })
                },
            )?;
            let mut album = album;
            let (pair_map, _) = load_all_album_pairs(conn).unwrap_or_default();
            if let Some(pairs) = pair_map.get(&album.id) {
                let mut pids = Vec::with_capacity(pairs.len());
                let mut extra = 0i64;
                for (pid, _) in pairs {
                    pids.push(*pid);
                    if let Ok(cnt) = conn.query_row(
                        "SELECT owned_tracks FROM local_albums WHERE id = ?1",
                        params![pid],
                        |r| r.get::<_, i64>(0),
                    ) {
                        extra += cnt;
                    }
                }
                album.effective_owned_tracks = Some(album.owned_tracks + extra);
                album.paired_album_ids = pids;
            } else {
                album.effective_owned_tracks = Some(album.owned_tracks);
            }

            let mut st_tr = conn.prepare(
                "SELECT t.id, t.album_id, t.artist_id, ar.display_name, al.title,
                        t.file_path, t.filename, t.file_size, t.codec, t.bit_depth,
                        t.sample_rate, t.bitrate_kbps, t.duration_ms, t.title,
                        t.track_number, t.disc_number, t.isrc, t.quality_tier, t.audit_json
                 FROM local_tracks t
                 JOIN local_artists ar ON ar.id = t.artist_id
                 JOIN local_albums al ON al.id = t.album_id
                 WHERE t.album_id = ?1
                 ORDER BY COALESCE(t.disc_number, 1), COALESCE(t.track_number, 999), t.filename",
            )?;
            let rows = st_tr.query_map(params![id], |r| {
                Ok(LocalTrack {
                    id: r.get(0)?,
                    album_id: r.get(1)?,
                    artist_id: r.get(2)?,
                    artist_name: r.get(3)?,
                    album_title: r.get(4)?,
                    file_path: r.get(5)?,
                    filename: r.get(6)?,
                    file_size: r.get(7)?,
                    codec: r.get(8)?,
                    bit_depth: r.get(9)?,
                    sample_rate: r.get(10)?,
                    bitrate_kbps: r.get(11)?,
                    duration_ms: r.get(12)?,
                    title: r.get(13)?,
                    track_number: r.get(14)?,
                    disc_number: r.get(15)?,
                    isrc: r.get(16)?,
                    quality_tier: r.get(17)?,
                    audit_json: r.get(18)?,
                })
            })?;
            Ok((album, rows.flatten().collect::<Vec<_>>()))
        })
        .await?;
    Ok(Json(serde_json::json!({ "album": album, "tracks": tracks })))
}

#[derive(Deserialize)]
pub struct PatchAlbumBody {
    pub auto_fill: Option<bool>,
}

pub async fn patch_album(
    State(st): State<AppState>,
    Path(id): Path<i64>,
    Json(body): Json<PatchAlbumBody>,
) -> Result<Json<serde_json::Value>, ApiError> {
    st.db
        .run(move |conn| {
            if let Some(af) = body.auto_fill {
                conn.execute(
                    "UPDATE local_albums SET auto_fill = ?1 WHERE id = ?2",
                    params![if af { 1 } else { 0 }, id],
                )?;
            }
            Ok(())
        })
        .await?;
    Ok(Json(serde_json::json!({ "ok": true })))
}

fn load_album_pairs_payload(
    conn: &rusqlite::Connection,
    id: i64,
) -> anyhow::Result<(Vec<PairedAlbumInfo>, Vec<LocalAlbum>)> {
    let artist_id: i64 = conn.query_row(
        "SELECT artist_id FROM local_albums WHERE id = ?1",
        params![id],
        |r| r.get(0),
    )?;

    let (pair_map, _) = load_all_album_pairs(conn).unwrap_or_default();
    let paired_entries = pair_map.get(&id).cloned().unwrap_or_default();
    let mut paired_set = std::collections::HashSet::new();
    let mut pairs = Vec::new();
    for (pid, is_auto) in paired_entries {
        paired_set.insert(pid);
        if let Ok((title, owned)) = conn.query_row(
            "SELECT title, owned_tracks FROM local_albums WHERE id = ?1",
            params![pid],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)),
        ) {
            pairs.push(PairedAlbumInfo {
                album_id: pid,
                title,
                owned_tracks: owned,
                is_auto,
            });
        }
    }

    let mut st_cand = conn.prepare(
        "SELECT al.id, al.artist_id, ar.display_name, al.folder_path, al.title,
                al.catalog_provider, al.catalog_id, al.release_type, al.release_year,
                al.expected_tracks, al.owned_tracks, al.cover_path, al.cover_url, al.auto_fill
         FROM local_albums al
         JOIN local_artists ar ON ar.id = al.artist_id
         WHERE al.artist_id = ?1 AND al.id != ?2
         ORDER BY al.title COLLATE NOCASE ASC",
    )?;
    let rows = st_cand.query_map(params![artist_id, id], |r| {
        Ok(LocalAlbum {
            id: r.get(0)?,
            artist_id: r.get(1)?,
            artist_name: r.get(2)?,
            folder_path: r.get(3)?,
            title: r.get(4)?,
            catalog_provider: r.get(5)?,
            catalog_id: r.get(6)?,
            release_type: r.get(7)?,
            release_year: r.get(8)?,
            expected_tracks: r.get(9)?,
            owned_tracks: r.get(10)?,
            cover_path: r.get(11)?,
            cover_url: r.get(12)?,
            auto_fill: r.get::<_, i64>(13)? != 0,
            effective_owned_tracks: None,
            paired_album_ids: vec![],
        })
    })?;
    let candidates: Vec<LocalAlbum> = rows
        .flatten()
        .filter(|a| !paired_set.contains(&a.id))
        .collect();

    Ok((pairs, candidates))
}

pub async fn get_album_pairs(
    State(st): State<AppState>,
    Path(id): Path<i64>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let (pairs, candidates) = st
        .db
        .run(move |conn| load_album_pairs_payload(conn, id))
        .await?;
    Ok(Json(serde_json::json!({ "pairs": pairs, "candidates": candidates })))
}

#[derive(Deserialize)]
pub struct PairAlbumBody {
    pub paired_album_id: i64,
}

pub async fn add_album_pair(
    State(st): State<AppState>,
    Path(id): Path<i64>,
    Json(body): Json<PairAlbumBody>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let (pairs, candidates) = st
        .db
        .run(move |conn| {
            upsert_manual_pair(conn, id, body.paired_album_id)?;
            load_album_pairs_payload(conn, id)
        })
        .await?;
    Ok(Json(serde_json::json!({ "pairs": pairs, "candidates": candidates })))
}

pub async fn remove_album_pair(
    State(st): State<AppState>,
    Path((id, other_id)): Path<(i64, i64)>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let (pairs, candidates) = st
        .db
        .run(move |conn| {
            delete_manual_pair(conn, id, other_id)?;
            load_album_pairs_payload(conn, id)
        })
        .await?;
    Ok(Json(serde_json::json!({ "pairs": pairs, "candidates": candidates })))
}

pub async fn search_local_tracks(
    State(st): State<AppState>,
    Query(query): Query<ArtistsQuery>,
) -> Result<Json<Vec<LocalTrack>>, ApiError> {
    let q = query.q.unwrap_or_default().trim().to_string();
    if q.is_empty() {
        return Ok(Json(vec![]));
    }
    let tracks = st
        .db
        .run(move |conn| {
            let fts_q = format!(
                "{}*",
                q.split_whitespace()
                    .map(|w| w.replace('"', ""))
                    .collect::<Vec<_>>()
                    .join(" ")
            );
            let mut st = conn.prepare(
                "SELECT t.id, t.album_id, t.artist_id, ar.display_name, al.title,
                        t.file_path, t.filename, t.file_size, t.codec, t.bit_depth,
                        t.sample_rate, t.bitrate_kbps, t.duration_ms, t.title,
                        t.track_number, t.disc_number, t.isrc, t.quality_tier, t.audit_json
                 FROM tracks_fts f
                 JOIN local_tracks t ON t.id = f.track_id
                 JOIN local_artists ar ON ar.id = t.artist_id
                 JOIN local_albums al ON al.id = t.album_id
                 WHERE tracks_fts MATCH ?1
                 LIMIT 50",
            )?;
            let rows = st.query_map(params![fts_q], |r| {
                Ok(LocalTrack {
                    id: r.get(0)?,
                    album_id: r.get(1)?,
                    artist_id: r.get(2)?,
                    artist_name: r.get(3)?,
                    album_title: r.get(4)?,
                    file_path: r.get(5)?,
                    filename: r.get(6)?,
                    file_size: r.get(7)?,
                    codec: r.get(8)?,
                    bit_depth: r.get(9)?,
                    sample_rate: r.get(10)?,
                    bitrate_kbps: r.get(11)?,
                    duration_ms: r.get(12)?,
                    title: r.get(13)?,
                    track_number: r.get(14)?,
                    disc_number: r.get(15)?,
                    isrc: r.get(16)?,
                    quality_tier: r.get(17)?,
                    audit_json: r.get(18)?,
                })
            })?;
            Ok(rows.flatten().collect::<Vec<_>>())
        })
        .await?;
    Ok(Json(tracks))
}

pub async fn artwork_artist(State(st): State<AppState>, Path(id): Path<i64>) -> Response {
    let info = st
        .db
        .run(move |conn| {
            let banner: Option<String> = conn
                .query_row(
                    "SELECT banner_path FROM local_artists WHERE id = ?1",
                    params![id],
                    |r| r.get(0),
                )
                .ok()
                .flatten();
            if let Some(bp) = banner {
                return Ok((Some(bp), None));
            }
            let first_alb: Option<(Option<String>, String)> = conn
                .query_row(
                    "SELECT al.cover_path, t.file_path
                     FROM local_albums al
                     JOIN local_tracks t ON t.album_id = al.id
                     WHERE al.artist_id = ?1 LIMIT 1",
                    params![id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .ok();
            Ok((first_alb.as_ref().and_then(|x| x.0.clone()), first_alb.map(|x| x.1)))
        })
        .await;

    if let Ok((Some(img_path), _)) = &info {
        if let Ok(bytes) = tokio::fs::read(img_path).await {
            let mime = mime_guess::from_path(img_path).first_or_octet_stream();
            return ([(header::CONTENT_TYPE, mime.as_ref().to_string())], bytes).into_response();
        }
    }
    if let Ok((_, Some(track_path))) = info {
        if let Some((bytes, mime)) = extract_embedded_cover(&track_path).await {
            return ([(header::CONTENT_TYPE, mime)], bytes).into_response();
        }
    }
    StatusCode::NOT_FOUND.into_response()
}

pub async fn artwork_album(State(st): State<AppState>, Path(id): Path<i64>) -> Response {
    let info = st
        .db
        .run(move |conn| {
            let cover_path: Option<String> = conn
                .query_row(
                    "SELECT cover_path FROM local_albums WHERE id = ?1",
                    params![id],
                    |r| r.get(0),
                )
                .ok()
                .flatten();
            let first_track: Option<String> = conn
                .query_row(
                    "SELECT file_path FROM local_tracks WHERE album_id = ?1 LIMIT 1",
                    params![id],
                    |r| r.get(0),
                )
                .ok();
            Ok((cover_path, first_track))
        })
        .await;

    if let Ok((Some(cp), _)) = &info {
        if let Ok(bytes) = tokio::fs::read(cp).await {
            let mime = mime_guess::from_path(cp).first_or_octet_stream();
            return ([(header::CONTENT_TYPE, mime.as_ref().to_string())], bytes).into_response();
        }
    }
    if let Ok((_, Some(track_path))) = info {
        if let Some((bytes, mime)) = extract_embedded_cover(&track_path).await {
            return ([(header::CONTENT_TYPE, mime)], bytes).into_response();
        }
    }
    StatusCode::NOT_FOUND.into_response()
}

async fn extract_embedded_cover(track_path: &str) -> Option<(Vec<u8>, String)> {
    let p = track_path.to_string();
    tokio::task::spawn_blocking(move || {
        let tagged = Probe::open(&p).ok()?.read().ok()?;
        let tag = tagged.primary_tag().or_else(|| tagged.first_tag())?;
        let pic = tag.pictures().first()?;
        let mime = pic
            .mime_type()
            .map(|m| m.as_str().to_string())
            .unwrap_or_else(|| "image/jpeg".to_string());
        Some((pic.data().to_vec(), mime))
    })
    .await
    .ok()
    .flatten()
}

pub async fn stream_local_track(
    State(st): State<AppState>,
    Path(track_id): Path<i64>,
    headers: HeaderMap,
) -> Response {
    let path_opt: Option<String> = st
        .db
        .run(move |conn| {
            let p = conn.query_row(
                "SELECT file_path FROM local_tracks WHERE id = ?1",
                params![track_id],
                |r| r.get::<_, String>(0),
            );
            Ok(p.ok())
        })
        .await
        .ok()
        .flatten();

    let Some(file_path) = path_opt else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let mime = mime_guess::from_path(&file_path)
        .first_or_octet_stream()
        .to_string();

    let Ok(mut file) = std::fs::File::open(&file_path) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let Ok(meta) = file.metadata() else {
        return StatusCode::INTERNAL_SERVER_ERROR.into_response();
    };
    let total = meta.len();

    if let Some(range_hdr) = headers.get(header::RANGE).and_then(|v| v.to_str().ok()) {
        if let Some(spec) = range_hdr.strip_prefix("bytes=") {
            let parts: Vec<&str> = spec.split('-').collect();
            let start = parts.first().and_then(|s| s.parse::<u64>().ok()).unwrap_or(0);
            let end = parts
                .get(1)
                .and_then(|s| s.parse::<u64>().ok())
                .unwrap_or_else(|| total.saturating_sub(1))
                .min(total.saturating_sub(1));

            if start <= end && start < total {
                let len = (end - start + 1) as usize;
                let mut buf = vec![0u8; len];
                if file.seek(SeekFrom::Start(start)).is_ok() && file.read_exact(&mut buf).is_ok() {
                    return Response::builder()
                        .status(StatusCode::PARTIAL_CONTENT)
                        .header(header::CONTENT_TYPE, mime)
                        .header(header::ACCEPT_RANGES, "bytes")
                        .header(
                            header::CONTENT_RANGE,
                            format!("bytes {}-{}/{}", start, end, total),
                        )
                        .header(header::CONTENT_LENGTH, len)
                        .body(Body::from(buf))
                        .unwrap();
                }
            }
        }
    }

    match tokio::fs::read(&file_path).await {
        Ok(bytes) => Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, mime)
            .header(header::ACCEPT_RANGES, "bytes")
            .header(header::CONTENT_LENGTH, bytes.len())
            .body(Body::from(bytes))
            .unwrap(),
        Err(_) => StatusCode::NOT_FOUND.into_response(),
    }
}

#[cfg(test)]
mod tests {
    use super::query_library_albums;
    use crate::db::Database;
    use rusqlite::params;

    #[test]
    fn list_albums_sorts_by_recent_mtime_and_incomplete_with_quality_summary() {
        let db = Database::open_in_memory().unwrap();
        db.with_conn(|conn| {
            conn.execute(
                "INSERT INTO local_artists (id, folder_name, display_name, track_discography, is_local_only, updated_at)
                 VALUES (1, 'Artist A', 'Artist A', 1, 0, 100)",
                [],
            )?;
            // Album 1: 24/96 FLAC, older mtime, complete via paired album 3
            conn.execute(
                "INSERT INTO local_albums (id, artist_id, folder_path, title, release_type, release_year, expected_tracks, owned_tracks, updated_at)
                 VALUES (1, 1, 'C:\\Music\\A\\Alpha', 'Alpha', 'album', 2021, 3, 2, 100)",
                [],
            )?;
            // Album 2: MP3, newest mtime, incomplete (expected 10, owned 4)
            conn.execute(
                "INSERT INTO local_albums (id, artist_id, folder_path, title, release_type, release_year, expected_tracks, owned_tracks, updated_at)
                 VALUES (2, 1, 'C:\\Music\\A\\Beta', 'Beta', 'album', 2024, 10, 4, 200)",
                [],
            )?;
            // Album 3: CD FLAC paired with Album 1
            conn.execute(
                "INSERT INTO local_albums (id, artist_id, folder_path, title, release_type, release_year, expected_tracks, owned_tracks, updated_at)
                 VALUES (3, 1, 'C:\\Music\\A\\Alpha Deluxe', 'Alpha Deluxe', 'album', 2022, 1, 1, 150)",
                [],
            )?;
            conn.execute(
                "INSERT INTO album_pairs (album_a_id, album_b_id, is_auto, created_at) VALUES (1, 3, 1, 100)",
                [],
            )?;
            conn.execute(
                "INSERT INTO local_tracks (album_id, artist_id, file_path, filename, mtime, file_size, codec, bit_depth, sample_rate, title, updated_at)
                 VALUES (1, 1, 'f1.flac', 'f1.flac', 1000, 1000, 'flac', 24, 96000, 'T1', 100)",
                [],
            )?;
            conn.execute(
                "INSERT INTO local_tracks (album_id, artist_id, file_path, filename, mtime, file_size, codec, bitrate_kbps, title, updated_at)
                 VALUES (2, 1, 'f2.mp3', 'f2.mp3', 5000, 500, 'mp3', 320, 'T2', 200)",
                [],
            )?;
            conn.execute(
                "INSERT INTO local_tracks (album_id, artist_id, file_path, filename, mtime, file_size, codec, bit_depth, sample_rate, title, updated_at)
                 VALUES (3, 1, 'f3.flac', 'f3.flac', 2000, 900, 'flac', 16, 44100, 'T3', 150)",
                [],
            )?;

            let recent = query_library_albums(conn, "", "recent", None)?;
            assert_eq!(recent.len(), 3);
            assert_eq!(recent[0].title, "Beta");
            assert_eq!(recent[0].quality_summary, "MP3");
            assert_eq!(recent[1].title, "Alpha Deluxe");
            assert_eq!(recent[1].quality_summary, "FLAC");
            assert_eq!(recent[2].title, "Alpha");
            assert_eq!(recent[2].quality_summary, "24·96");
            // Paired ownership adds Alpha Deluxe's 1 track -> 2 + 1 = 3
            assert_eq!(recent[2].effective_owned_tracks, 3);

            let incomplete = query_library_albums(conn, "", "incomplete", None)?;
            assert_eq!(incomplete[0].title, "Beta");

            let limited = query_library_albums(conn, "", "recent", Some(2))?;
            assert_eq!(limited.len(), 2);

            let searched = query_library_albums(conn, "deluxe", "alpha", None)?;
            assert_eq!(searched.len(), 1);
            assert_eq!(searched[0].id, 3);
            Ok(())
        })
        .unwrap();
    }
}
