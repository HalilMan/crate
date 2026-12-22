use crate::config::AppConfig;
use crate::db::Database;
use anyhow::Result;
use chrono::Utc;
use lofty::config::ParseOptions;
use lofty::file::{AudioFile, TaggedFileExt};
use lofty::probe::Probe;
use lofty::tag::Accessor;
use rayon::prelude::*;
use rusqlite::params;
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;
use tokio::sync::broadcast;
use walkdir::WalkDir;

const AUDIO_EXTS: &[&str] = &["flac", "mp3", "wav", "m4a", "alac", "aac", "ogg", "opus", "aiff"];
const SKIP_TOP_DIRS: &[&str] = &[".incoming", ".trash", "Downloads"];

#[derive(Debug, Clone, Serialize)]
pub struct ScanProgressEvent {
    pub scanned: usize,
    pub total_estimate: usize,
    pub current_folder: String,
}

#[derive(Debug, Clone)]
struct ExtractedTrack {
    artist_folder: String,
    album_folder_path: String,
    album_folder_name: String,
    file_path: String,
    filename: String,
    mtime: i64,
    file_size: i64,
    codec: String,
    bit_depth: Option<i64>,
    sample_rate: Option<i64>,
    bitrate_kbps: Option<i64>,
    duration_ms: Option<i64>,
    title: String,
    album_title: String,
    artist_display: String,
    album_artist: Option<String>,
    is_compilation: bool,
    track_number: Option<i64>,
    disc_number: Option<i64>,
    isrc: Option<String>,
    release_year: Option<i64>,
    quality_tier: String,
}

fn is_audio_file(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| AUDIO_EXTS.contains(&e.to_ascii_lowercase().as_str()))
        .unwrap_or(false)
}

fn should_skip_entry(entry: &walkdir::DirEntry, root: &Path) -> bool {
    if !entry.file_type().is_dir() {
        return false;
    }
    if let Ok(rel) = entry.path().strip_prefix(root) {
        if let Some(first) = rel.components().next() {
            let name = first.as_os_str().to_string_lossy();
            if name.starts_with('.') || SKIP_TOP_DIRS.iter().any(|s| s.eq_ignore_ascii_case(&name)) {
                return true;
            }
        }
    }
    false
}

fn extract_track_readonly(root: &Path, path: &Path) -> Option<ExtractedTrack> {
    let meta = std::fs::metadata(path).ok()?;
    let mtime = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    let file_size = meta.len() as i64;
    let filename = path.file_name()?.to_string_lossy().to_string();
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();

    let rel = path.strip_prefix(root).ok()?;
    let comps: Vec<String> = rel
        .components()
        .map(|c| c.as_os_str().to_string_lossy().to_string())
        .collect();
    let artist_folder = comps.first().cloned().unwrap_or_else(|| "Unknown Artist".to_string());
    let album_dir = path.parent().unwrap_or(root);
    let album_folder_path = album_dir.to_string_lossy().to_string();
    let album_folder_name = if comps.len() >= 3 {
        comps[1].clone()
    } else {
        "Singles".to_string()
    };

    let mut codec = ext.clone();
    let mut bit_depth = None;
    let mut sample_rate = None;
    let mut bitrate_kbps = None;
    let mut duration_ms = None;
    let mut title = path
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| filename.clone());
    let mut album_title = album_folder_name.clone();
    let mut artist_display = artist_folder.clone();
    let mut album_artist: Option<String> = None;
    let mut is_compilation = false;
    let mut track_number = parse_leading_track_num(&filename);
    let mut disc_number = None;
    let mut isrc = None;
    let mut release_year = None;

    if let Ok(probe) = Probe::open(path) {
        let opts = ParseOptions::new().read_cover_art(false);
        if let Ok(tagged) = probe.options(opts).read() {
            let props = tagged.properties();
            duration_ms = Some(props.duration().as_millis() as i64);
            sample_rate = props.sample_rate().map(|v| v as i64);
            bit_depth = props.bit_depth().map(|v| v as i64);
            bitrate_kbps = props.audio_bitrate().map(|v| v as i64);

            let ft_str = format!("{:?}", tagged.file_type()).to_ascii_lowercase();
            if !ft_str.is_empty() && ext.is_empty() {
                codec = ft_str;
            }

            if let Some(tag) = tagged.primary_tag().or_else(|| tagged.first_tag()) {
                if let Some(t) = tag.title() {
                    if !t.trim().is_empty() {
                        title = t.trim().to_string();
                    }
                }
                if let Some(a) = tag.album() {
                    if !a.trim().is_empty() {
                        album_title = a.trim().to_string();
                    }
                }
                if let Some(aa) = tag.get_string(&lofty::tag::ItemKey::AlbumArtist) {
                    let trimmed = aa.trim();
                    if !trimmed.is_empty() {
                        album_artist = Some(trimmed.to_string());
                    }
                }
                if let Some(comp) = tag.get_string(&lofty::tag::ItemKey::FlagCompilation) {
                    let val = comp.trim();
                    if val == "1"
                        || val.eq_ignore_ascii_case("true")
                        || val.eq_ignore_ascii_case("yes")
                    {
                        is_compilation = true;
                    }
                }
                if let Some(ar) = tag
                    .get_string(&lofty::tag::ItemKey::AlbumArtist)
                    .map(str::to_string)
                    .or_else(|| tag.artist().map(|c| c.to_string()))
                {
                    if !ar.trim().is_empty() && !artist_folder.eq_ignore_ascii_case("Various Artists") {
                        artist_display = artist_folder.clone();
                    }
                }
                if let Some(tn) = tag.track() {
                    track_number = Some(tn as i64);
                }
                if let Some(dn) = tag.disk() {
                    disc_number = Some(dn as i64);
                }
                if let Some(y) = tag.year() {
                    release_year = Some(y as i64);
                }
                if let Some(code) = tag.get_string(&lofty::tag::ItemKey::Isrc) {
                    isrc = Some(code.trim().to_string());
                }
            }
        }
    }

    let quality_tier = if codec == "mp3" || codec == "aac" || codec == "ogg" || codec == "opus" {
        "lossy_upgradeable".to_string()
    } else {
        "unverified".to_string()
    };

    Some(ExtractedTrack {
        artist_folder,
        album_folder_path,
        album_folder_name,
        file_path: path.to_string_lossy().to_string(),
        filename,
        mtime,
        file_size,
        codec,
        bit_depth,
        sample_rate,
        bitrate_kbps,
        duration_ms,
        title,
        album_title,
        artist_display,
        album_artist,
        is_compilation,
        track_number,
        disc_number,
        isrc,
        release_year,
        quality_tier,
    })
}

fn parse_leading_track_num(filename: &str) -> Option<i64> {
    let prefix: String = filename.chars().take_while(|c| c.is_ascii_digit()).collect();
    if prefix.is_empty() {
        None
    } else {
        prefix.parse::<i64>().ok()
    }
}

pub fn normalize_key_part(s: &str) -> String {
    s.trim()
        .to_ascii_lowercase()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

/// Computes a safe compilation `group_key` for an album.
/// Only returns `Some` when `is_compilation` is explicitly set (e.g. `COMPILATION=1`)
/// OR when `album_artist` is explicitly set AND the same `(album_artist, album_title)`
/// spans multiple distinct artist folders.
/// Never groups by album title alone.
pub fn compute_compilation_group_key(
    album_title: &str,
    album_artist: Option<&str>,
    is_compilation: bool,
    appears_across_multiple_artists: bool,
) -> Option<String> {
    let title_norm = normalize_key_part(album_title);
    if title_norm.is_empty() {
        return None;
    }
    let aa_trimmed = album_artist.map(str::trim).filter(|s| !s.is_empty());
    if is_compilation {
        let artist_norm = aa_trimmed
            .map(normalize_key_part)
            .unwrap_or_else(|| "various artists".to_string());
        Some(format!("{}::{}", artist_norm, title_norm))
    } else if let Some(aa) = aa_trimmed {
        if appears_across_multiple_artists {
            Some(format!("{}::{}", normalize_key_part(aa), title_norm))
        } else {
            None
        }
    } else {
        None
    }
}

fn find_artist_banner(artist_dir: &Path) -> Option<String> {
    for name in ["banner.jpeg", "banner.jpg", "banner.png", "folder.jpg", "artist.jpg"] {
        let p = artist_dir.join(name);
        if p.exists() {
            return Some(p.to_string_lossy().to_string());
        }
    }
    None
}

fn find_album_cover(album_dir: &Path) -> Option<String> {
    for name in ["cover.jpg", "cover.jpeg", "cover.png", "folder.jpg", "folder.png"] {
        let p = album_dir.join(name);
        if p.exists() {
            return Some(p.to_string_lossy().to_string());
        }
    }
    None
}

pub async fn scan_library(
    db: Database,
    cfg: AppConfig,
    events: broadcast::Sender<serde_json::Value>,
) -> Result<usize> {
    let _ = events.send(serde_json::json!({ "type": "scan_started", "data": {} }));
    let root = PathBuf::from(&cfg.library_path);
    let local_only_set: HashSet<String> = cfg
        .local_only_folders
        .iter()
        .map(|s| s.to_ascii_lowercase())
        .collect();

    let audio_paths: Vec<PathBuf> = tokio::task::spawn_blocking({
        let root = root.clone();
        move || {
            let mut list = Vec::new();
            if !root.exists() {
                return list;
            }
            let walker = WalkDir::new(&root)
                .into_iter()
                .filter_entry(|e| !should_skip_entry(e, &root));
            for entry in walker.flatten() {
                if entry.file_type().is_file() && is_audio_file(entry.path()) {
                    list.push(entry.into_path());
                }
            }
            list
        }
    })
    .await?;

    let total_estimate = audio_paths.len();
    let _ = events.send(serde_json::json!({
        "type": "scan_progress",
        "data": ScanProgressEvent {
            scanned: 0,
            total_estimate,
            current_folder: "Reading tags...".to_string(),
        }
    }));

    let extracted: Vec<ExtractedTrack> = tokio::task::spawn_blocking({
        let root = root.clone();
        move || {
            audio_paths
                .par_iter()
                .filter_map(|p| extract_track_readonly(&root, p))
                .collect()
        }
    })
    .await?;

    let count = extracted.len();
    let now = Utc::now().timestamp();

    db.run(move |conn| {
        let tx = conn.transaction()?;

        let mut artist_ids: HashMap<String, i64> = HashMap::new();
        let mut album_ids: HashMap<String, i64> = HashMap::new();
        let mut album_meta: HashMap<i64, (i64, String, Option<String>, bool)> = HashMap::new();
        let mut seen_paths: HashSet<String> = HashSet::with_capacity(extracted.len());

        // Preserve existing artist flags & catalog bindings
        let mut existing_artists: HashMap<String, (i64, bool, bool)> = HashMap::new();
        {
            let mut stmt = tx.prepare(
                "SELECT id, folder_name, track_discography, is_local_only FROM local_artists",
            )?;
            let rows = stmt.query_map([], |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, i64>(2)? != 0,
                    r.get::<_, i64>(3)? != 0,
                ))
            })?;
            for row in rows.flatten() {
                existing_artists.insert(row.1.clone(), (row.0, row.2, row.3));
            }
        }

        // Preserve existing track audit_json and quality_tier if mtime+size unchanged
        let mut existing_tracks: HashMap<String, (i64, i64, String, Option<String>)> = HashMap::new();
        {
            let mut stmt = tx.prepare(
                "SELECT file_path, mtime, file_size, quality_tier, audit_json FROM local_tracks",
            )?;
            let rows = stmt.query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, i64>(1)?,
                    r.get::<_, i64>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, Option<String>>(4)?,
                ))
            })?;
            for row in rows.flatten() {
                existing_tracks.insert(row.0, (row.1, row.2, row.3, row.4));
            }
        }

        for tr in &extracted {
            seen_paths.insert(tr.file_path.clone());

            let artist_id = if let Some(&id) = artist_ids.get(&tr.artist_folder) {
                id
            } else {
                let banner = find_artist_banner(&root.join(&tr.artist_folder));
                let default_local_only = local_only_set.contains(&tr.artist_folder.to_ascii_lowercase());
                let (track_disc, local_only) = existing_artists
                    .get(&tr.artist_folder)
                    .map(|(_, td, lo)| (*td, *lo))
                    .unwrap_or((false, default_local_only));

                tx.execute(
                    "INSERT INTO local_artists (folder_name, display_name, banner_path, track_discography, is_local_only, updated_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                     ON CONFLICT(folder_name) DO UPDATE SET
                        banner_path = COALESCE(excluded.banner_path, local_artists.banner_path),
                        updated_at = excluded.updated_at",
                    params![
                        tr.artist_folder,
                        tr.artist_display,
                        banner,
                        if track_disc { 1 } else { 0 },
                        if local_only { 1 } else { 0 },
                        now
                    ],
                )?;
                let id: i64 = tx.query_row(
                    "SELECT id FROM local_artists WHERE folder_name = ?1",
                    params![tr.artist_folder],
                    |r| r.get(0),
                )?;
                artist_ids.insert(tr.artist_folder.clone(), id);
                id
            };

            let album_id = if let Some(&id) = album_ids.get(&tr.album_folder_path) {
                if let Some(entry) = album_meta.get_mut(&id) {
                    if entry.2.is_none() && tr.album_artist.is_some() {
                        entry.2 = tr.album_artist.clone();
                    }
                    if tr.is_compilation {
                        entry.3 = true;
                    }
                }
                id
            } else {
                let cover = find_album_cover(Path::new(&tr.album_folder_path));
                tx.execute(
                    "INSERT INTO local_albums (artist_id, folder_path, title, release_year, cover_path, album_artist, updated_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
                     ON CONFLICT(folder_path) DO UPDATE SET
                        title = excluded.title,
                        cover_path = COALESCE(excluded.cover_path, local_albums.cover_path),
                        release_year = COALESCE(local_albums.release_year, excluded.release_year),
                        album_artist = COALESCE(excluded.album_artist, local_albums.album_artist),
                        updated_at = excluded.updated_at",
                    params![
                        artist_id,
                        tr.album_folder_path,
                        tr.album_title,
                        tr.release_year,
                        cover,
                        tr.album_artist,
                        now
                    ],
                )?;
                let id: i64 = tx.query_row(
                    "SELECT id FROM local_albums WHERE folder_path = ?1",
                    params![tr.album_folder_path],
                    |r| r.get(0),
                )?;
                album_ids.insert(tr.album_folder_path.clone(), id);
                album_meta.insert(
                    id,
                    (artist_id, tr.album_title.clone(), tr.album_artist.clone(), tr.is_compilation),
                );
                id
            };

            let (quality_tier, audit_json) = match existing_tracks.get(&tr.file_path) {
                Some((old_m, old_s, old_tier, old_audit))
                    if *old_m == tr.mtime && *old_s == tr.file_size =>
                {
                    (old_tier.clone(), old_audit.clone())
                }
                _ => (tr.quality_tier.clone(), None),
            };

            tx.execute(
                "INSERT INTO local_tracks (
                    album_id, artist_id, file_path, filename, mtime, file_size,
                    codec, bit_depth, sample_rate, bitrate_kbps, duration_ms,
                    title, track_number, disc_number, isrc, quality_tier, audit_json, updated_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)
                 ON CONFLICT(file_path) DO UPDATE SET
                    album_id = excluded.album_id,
                    artist_id = excluded.artist_id,
                    filename = excluded.filename,
                    mtime = excluded.mtime,
                    file_size = excluded.file_size,
                    codec = excluded.codec,
                    bit_depth = excluded.bit_depth,
                    sample_rate = excluded.sample_rate,
                    bitrate_kbps = excluded.bitrate_kbps,
                    duration_ms = excluded.duration_ms,
                    title = excluded.title,
                    track_number = excluded.track_number,
                    disc_number = excluded.disc_number,
                    isrc = excluded.isrc,
                    quality_tier = excluded.quality_tier,
                    audit_json = excluded.audit_json,
                    updated_at = excluded.updated_at",
                params![
                    album_id,
                    artist_id,
                    tr.file_path,
                    tr.filename,
                    tr.mtime,
                    tr.file_size,
                    tr.codec,
                    tr.bit_depth,
                    tr.sample_rate,
                    tr.bitrate_kbps,
                    tr.duration_ms,
                    tr.title,
                    tr.track_number,
                    tr.disc_number,
                    tr.isrc,
                    quality_tier,
                    audit_json,
                    now
                ],
            )?;
        }

        // Remove DB rows for files that no longer exist on disk
        for old_path in existing_tracks.keys() {
            if !seen_paths.contains(old_path) {
                tx.execute("DELETE FROM local_tracks WHERE file_path = ?1", params![old_path])?;
            }
        }

        tx.execute(
            "DELETE FROM local_albums WHERE id NOT IN (SELECT DISTINCT album_id FROM local_tracks)",
            [],
        )?;
        tx.execute(
            "DELETE FROM local_artists WHERE id NOT IN (SELECT DISTINCT artist_id FROM local_tracks)",
            [],
        )?;

        tx.execute(
            "UPDATE local_albums SET owned_tracks = (
                SELECT COUNT(*) FROM local_tracks WHERE local_tracks.album_id = local_albums.id
            )",
            [],
        )?;

        // Compute safe compilation group keys across distinct artist folders
        let mut aa_title_artists: HashMap<(String, String), HashSet<i64>> = HashMap::new();
        for (art_id, title, aa, _is_comp) in album_meta.values() {
            if let Some(aa_str) = aa.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                let key = (normalize_key_part(aa_str), normalize_key_part(title));
                aa_title_artists.entry(key).or_default().insert(*art_id);
            }
        }
        for (alb_id, (_art_id, title, aa, is_comp)) in &album_meta {
            let multi = aa
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(|aa_str| {
                    let key = (normalize_key_part(aa_str), normalize_key_part(title));
                    aa_title_artists
                        .get(&key)
                        .map(|set| set.len() > 1)
                        .unwrap_or(false)
                })
                .unwrap_or(false);
            let group_key = compute_compilation_group_key(title, aa.as_deref(), *is_comp, multi);
            tx.execute(
                "UPDATE local_albums SET album_artist = ?1, group_key = ?2 WHERE id = ?3",
                params![aa, group_key, alb_id],
            )?;
        }

        // Rebuild FTS5 index cleanly
        tx.execute("DELETE FROM tracks_fts", [])?;
        tx.execute(
            "INSERT INTO tracks_fts (title, artist, album, track_id)
             SELECT t.title, ar.display_name, al.title, t.id
             FROM local_tracks t
             JOIN local_artists ar ON ar.id = t.artist_id
             JOIN local_albums al ON al.id = t.album_id",
            [],
        )?;

        tx.commit()?;
        Ok(())
    })
    .await?;

    let _ = events.send(serde_json::json!({
        "type": "scan_complete",
        "data": { "tracks": count }
    }));

    Ok(count)
}

/// Incrementally indexes a single newly imported (or replaced) file into SQLite and FTS5
/// in milliseconds without walking the entire library folder.
pub async fn upsert_single_local_file(
    db: Database,
    cfg: AppConfig,
    dest_path: PathBuf,
    replaced_track_id: Option<i64>,
    audit_override: Option<(String, Option<String>)>,
    events: broadcast::Sender<serde_json::Value>,
) -> Result<Option<i64>> {
    let root = PathBuf::from(&cfg.library_path);
    let path_clone = dest_path.clone();
    let root_clone = root.clone();
    let extracted = tokio::task::spawn_blocking(move || extract_track_readonly(&root_clone, &path_clone))
        .await?;
    let Some(tr) = extracted else {
        return Ok(None);
    };

    let local_only_set: HashSet<String> = cfg
        .local_only_folders
        .iter()
        .map(|s| s.to_ascii_lowercase())
        .collect();
    let now = Utc::now().timestamp();

    let track_id = db
        .run(move |conn| {
            let tx = conn.transaction()?;

            let mut old_album_artist: Option<(i64, i64)> = None;
            if let Some(old_id) = replaced_track_id {
                if let Ok((old_path, old_alb, old_art)) = tx.query_row(
                    "SELECT file_path, album_id, artist_id FROM local_tracks WHERE id = ?1",
                    params![old_id],
                    |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?, r.get::<_, i64>(2)?)),
                ) {
                    if old_path != tr.file_path {
                        tx.execute("DELETE FROM tracks_fts WHERE track_id = ?1", params![old_id])?;
                        tx.execute("DELETE FROM local_tracks WHERE id = ?1", params![old_id])?;
                        old_album_artist = Some((old_alb, old_art));
                    }
                }
            }

            let banner = find_artist_banner(&root.join(&tr.artist_folder));
            let default_local_only = local_only_set.contains(&tr.artist_folder.to_ascii_lowercase());
            tx.execute(
                "INSERT INTO local_artists (folder_name, display_name, banner_path, track_discography, is_local_only, updated_at)
                 VALUES (?1, ?2, ?3, 0, ?4, ?5)
                 ON CONFLICT(folder_name) DO UPDATE SET
                    banner_path = COALESCE(excluded.banner_path, local_artists.banner_path),
                    updated_at = excluded.updated_at",
                params![
                    tr.artist_folder,
                    tr.artist_display,
                    banner,
                    if default_local_only { 1 } else { 0 },
                    now
                ],
            )?;
            let artist_id: i64 = tx.query_row(
                "SELECT id FROM local_artists WHERE folder_name = ?1",
                params![tr.artist_folder],
                |r| r.get(0),
            )?;

            let cover = find_album_cover(Path::new(&tr.album_folder_path));
            let inc_group_key = if tr.is_compilation {
                compute_compilation_group_key(&tr.album_title, tr.album_artist.as_deref(), true, false)
            } else if let Some(aa_str) = tr.album_artist.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
                let aa_norm = normalize_key_part(aa_str);
                let title_norm = normalize_key_part(&tr.album_title);
                let other_count: i64 = tx
                    .query_row(
                        "SELECT COUNT(DISTINCT artist_id) FROM local_albums
                         WHERE LOWER(TRIM(COALESCE(album_artist, ''))) = ?1
                           AND LOWER(TRIM(title)) = ?2
                           AND artist_id != ?3",
                        params![aa_norm, title_norm, artist_id],
                        |r| r.get(0),
                    )
                    .unwrap_or(0);
                if other_count > 0 {
                    compute_compilation_group_key(&tr.album_title, Some(aa_str), false, true)
                } else {
                    None
                }
            } else {
                None
            };
            tx.execute(
                "INSERT INTO local_albums (artist_id, folder_path, title, release_year, cover_path, album_artist, group_key, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
                 ON CONFLICT(folder_path) DO UPDATE SET
                    title = excluded.title,
                    cover_path = COALESCE(excluded.cover_path, local_albums.cover_path),
                    release_year = COALESCE(local_albums.release_year, excluded.release_year),
                    album_artist = COALESCE(excluded.album_artist, local_albums.album_artist),
                    group_key = COALESCE(excluded.group_key, local_albums.group_key),
                    updated_at = excluded.updated_at",
                params![
                    artist_id,
                    tr.album_folder_path,
                    tr.album_title,
                    tr.release_year,
                    cover,
                    tr.album_artist,
                    inc_group_key,
                    now
                ],
            )?;
            let album_id: i64 = tx.query_row(
                "SELECT id FROM local_albums WHERE folder_path = ?1",
                params![tr.album_folder_path],
                |r| r.get(0),
            )?;

            let (quality_tier, audit_json) = match audit_override {
                Some((tier, json)) => (tier, json),
                None => (tr.quality_tier.clone(), None),
            };

            tx.execute(
                "INSERT INTO local_tracks (
                    album_id, artist_id, file_path, filename, mtime, file_size,
                    codec, bit_depth, sample_rate, bitrate_kbps, duration_ms,
                    title, track_number, disc_number, isrc, quality_tier, audit_json, updated_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18)
                 ON CONFLICT(file_path) DO UPDATE SET
                    album_id = excluded.album_id,
                    artist_id = excluded.artist_id,
                    filename = excluded.filename,
                    mtime = excluded.mtime,
                    file_size = excluded.file_size,
                    codec = excluded.codec,
                    bit_depth = excluded.bit_depth,
                    sample_rate = excluded.sample_rate,
                    bitrate_kbps = excluded.bitrate_kbps,
                    duration_ms = excluded.duration_ms,
                    title = excluded.title,
                    track_number = excluded.track_number,
                    disc_number = excluded.disc_number,
                    isrc = excluded.isrc,
                    quality_tier = excluded.quality_tier,
                    audit_json = COALESCE(excluded.audit_json, local_tracks.audit_json),
                    updated_at = excluded.updated_at",
                params![
                    album_id,
                    artist_id,
                    tr.file_path,
                    tr.filename,
                    tr.mtime,
                    tr.file_size,
                    tr.codec,
                    tr.bit_depth,
                    tr.sample_rate,
                    tr.bitrate_kbps,
                    tr.duration_ms,
                    tr.title,
                    tr.track_number,
                    tr.disc_number,
                    tr.isrc,
                    quality_tier,
                    audit_json,
                    now
                ],
            )?;

            let track_id: i64 = tx.query_row(
                "SELECT id FROM local_tracks WHERE file_path = ?1",
                params![tr.file_path],
                |r| r.get(0),
            )?;

            let (artist_display, album_title_db): (String, String) = tx.query_row(
                "SELECT ar.display_name, al.title
                 FROM local_tracks t
                 JOIN local_artists ar ON ar.id = t.artist_id
                 JOIN local_albums al ON al.id = t.album_id
                 WHERE t.id = ?1",
                params![track_id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?;

            tx.execute("DELETE FROM tracks_fts WHERE track_id = ?1", params![track_id])?;
            tx.execute(
                "INSERT INTO tracks_fts (title, artist, album, track_id) VALUES (?1, ?2, ?3, ?4)",
                params![tr.title, artist_display, album_title_db, track_id],
            )?;

            tx.execute(
                "UPDATE local_albums SET owned_tracks = (
                    SELECT COUNT(*) FROM local_tracks WHERE album_id = ?1
                 ), updated_at = ?2 WHERE id = ?1",
                params![album_id, now],
            )?;

            if let Some((old_alb, old_art)) = old_album_artist {
                if old_alb != album_id {
                    let rem_alb: i64 = tx.query_row(
                        "SELECT COUNT(*) FROM local_tracks WHERE album_id = ?1",
                        params![old_alb],
                        |r| r.get(0),
                    )?;
                    if rem_alb == 0 {
                        tx.execute("DELETE FROM local_albums WHERE id = ?1", params![old_alb])?;
                    } else {
                        tx.execute(
                            "UPDATE local_albums SET owned_tracks = ?2 WHERE id = ?1",
                            params![old_alb, rem_alb],
                        )?;
                    }
                }
                if old_art != artist_id {
                    let rem_art: i64 = tx.query_row(
                        "SELECT COUNT(*) FROM local_tracks WHERE artist_id = ?1",
                        params![old_art],
                        |r| r.get(0),
                    )?;
                    if rem_art == 0 {
                        tx.execute("DELETE FROM local_artists WHERE id = ?1", params![old_art])?;
                    }
                }
            }

            tx.commit()?;
            Ok(track_id)
        })
        .await?;

    let _ = events.send(serde_json::json!({
        "type": "scan_complete",
        "data": { "incremental": true, "track_id": track_id }
    }));

    Ok(Some(track_id))
}

#[cfg(test)]
mod tests {
    use super::upsert_single_local_file;
    use crate::config::AppConfig;
    use crate::db::Database;
    use rusqlite::params;
    use tokio::sync::broadcast;

    #[tokio::test]
    async fn upsert_single_local_file_indexes_incrementally_and_cleans_replaced_track() {
        let root = std::env::temp_dir().join(format!("crate_inc_scan_{}", uuid::Uuid::new_v4()));
        let alb_dir = root.join("Test Artist").join("Test Album");
        std::fs::create_dir_all(&alb_dir).unwrap();

        let old_file = alb_dir.join("01 - Song.mp3");
        let new_file = alb_dir.join("01 - Song.flac");
        std::fs::write(&new_file, b"not-real-flac-bytes-still-indexes-path").unwrap();

        let db = Database::open_in_memory().unwrap();
        let old_id: i64 = db
            .with_conn(|conn| {
                conn.execute(
                    "INSERT INTO local_artists (id, folder_name, display_name, updated_at) VALUES (1, 'Test Artist', 'Test Artist', 1)",
                    [],
                )?;
                conn.execute(
                    "INSERT INTO local_albums (id, artist_id, folder_path, title, owned_tracks, updated_at) VALUES (1, 1, ?1, 'Test Album', 1, 1)",
                    params![alb_dir.to_string_lossy().to_string()],
                )?;
                conn.execute(
                    "INSERT INTO local_tracks (id, album_id, artist_id, file_path, filename, mtime, file_size, codec, title, quality_tier, updated_at)
                     VALUES (10, 1, 1, ?1, '01 - Song.mp3', 1, 100, 'mp3', 'Song', 'lossy_upgradeable', 1)",
                    params![old_file.to_string_lossy().to_string()],
                )?;
                conn.execute(
                    "INSERT INTO tracks_fts (title, artist, album, track_id) VALUES ('Song', 'Test Artist', 'Test Album', 10)",
                    [],
                )?;
                Ok(10)
            })
            .unwrap();

        let mut cfg = AppConfig::default();
        cfg.library_path = root.to_string_lossy().to_string();
        let (tx, _) = broadcast::channel(8);

        let inserted = upsert_single_local_file(
            db.clone(),
            cfg,
            new_file.clone(),
            Some(old_id),
            Some(("cd_verified".to_string(), Some("{\"verdict\":\"Pass\"}".to_string()))),
            tx,
        )
        .await
        .unwrap()
        .expect("should return new track id");

        db.with_conn(|conn| {
            let old_exists: i64 = conn.query_row(
                "SELECT COUNT(*) FROM local_tracks WHERE id = ?1",
                params![old_id],
                |r| r.get(0),
            )?;
            assert_eq!(old_exists, 0);

            let (codec, tier): (String, String) = conn.query_row(
                "SELECT codec, quality_tier FROM local_tracks WHERE id = ?1",
                params![inserted],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?;
            assert_eq!(codec, "flac");
            assert_eq!(tier, "cd_verified");

            let owned: i64 = conn.query_row(
                "SELECT owned_tracks FROM local_albums WHERE id = 1",
                [],
                |r| r.get(0),
            )?;
            assert_eq!(owned, 1);

            let fts_hits: i64 = conn.query_row(
                "SELECT COUNT(*) FROM tracks_fts WHERE track_id = ?1",
                params![inserted],
                |r| r.get(0),
            )?;
            assert_eq!(fts_hits, 1);
            Ok(())
        })
        .unwrap();

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn compilation_across_multiple_artist_folders_groups_into_one_entry() {
        use super::compute_compilation_group_key;
        use crate::server::routes::library::query_library_albums;

        let gk_aa = compute_compilation_group_key("JACKBOYS 2", Some("JACKBOYS"), false, true);
        assert_eq!(gk_aa.as_deref(), Some("jackboys::jackboys 2"));

        let gk_comp = compute_compilation_group_key("Summer Mix", None, true, false);
        assert_eq!(gk_comp.as_deref(), Some("various artists::summer mix"));

        let db = Database::open_in_memory().unwrap();
        db.with_conn(|conn| {
            conn.execute(
                "INSERT INTO local_artists (id, folder_name, display_name, updated_at) VALUES (1, 'Travis Scott', 'Travis Scott', 1), (2, 'Don Toliver', 'Don Toliver', 1)",
                [],
            )?;
            conn.execute(
                "INSERT INTO local_albums (id, artist_id, folder_path, title, owned_tracks, album_artist, group_key, updated_at)
                 VALUES (1, 1, 'C:/Music/Travis Scott/JACKBOYS 2', 'JACKBOYS 2', 3, 'JACKBOYS', 'jackboys::jackboys 2', 10),
                        (2, 2, 'C:/Music/Don Toliver/JACKBOYS 2', 'JACKBOYS 2', 2, 'JACKBOYS', 'jackboys::jackboys 2', 20)",
                [],
            )?;
            let albums = query_library_albums(conn, "", "recent", None)?;
            assert_eq!(albums.len(), 1);
            assert_eq!(albums[0].title, "JACKBOYS 2");
            assert_eq!(albums[0].artist_name, "JACKBOYS");
            assert_eq!(albums[0].owned_tracks, 5);
            assert_eq!(albums[0].grouped_album_ids.len(), 2);
            Ok(())
        })
        .unwrap();
    }

    #[test]
    fn same_album_title_without_album_artist_or_compilation_stays_separate() {
        use super::compute_compilation_group_key;
        use crate::server::routes::library::query_library_albums;

        assert_eq!(
            compute_compilation_group_key("Greatest Hits", None, false, false),
            None
        );
        assert_eq!(
            compute_compilation_group_key("Greatest Hits", Some("Queen"), false, false),
            None
        );

        let db = Database::open_in_memory().unwrap();
        db.with_conn(|conn| {
            conn.execute(
                "INSERT INTO local_artists (id, folder_name, display_name, updated_at) VALUES (1, 'Queen', 'Queen', 1), (2, 'ABBA', 'ABBA', 1)",
                [],
            )?;
            conn.execute(
                "INSERT INTO local_albums (id, artist_id, folder_path, title, owned_tracks, album_artist, group_key, updated_at)
                 VALUES (1, 1, 'C:/Music/Queen/Greatest Hits', 'Greatest Hits', 17, NULL, NULL, 10),
                        (2, 2, 'C:/Music/ABBA/Greatest Hits', 'Greatest Hits', 15, NULL, NULL, 20)",
                [],
            )?;
            let albums = query_library_albums(conn, "", "recent", None)?;
            assert_eq!(albums.len(), 2);
            Ok(())
        })
        .unwrap();
    }
}
