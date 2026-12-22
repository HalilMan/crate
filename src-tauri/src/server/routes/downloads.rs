use crate::config::{slskd_bin_path, trash_dir};
use crate::db::DownloadJob;
use crate::forensics::ForensicsReport;
use crate::importer::lyrics::fetch_and_save_lyrics_if_missing;
use crate::importer::tagger::{tag_and_import_file, ImportMetadata};
use crate::library::scanner::{scan_library, upsert_single_local_file};
use crate::missing::diff::remove_imported_track_from_missing_cache;
use crate::server::state::{ApiError, AppState};
use crate::soulseek::client::SlskdClient;
use crate::soulseek::daemon::SlskdStatus;
use crate::soulseek::orchestrator::{search_candidates_for_job, PEER_COOLDOWN_SECS};
use crate::soulseek::query::sanitize_soulseek_query;
use crate::soulseek::ranker::{rank_search_responses, PeerReputation, RankedCandidate};
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::response::IntoResponse;
use axum::Json;
use chrono::Utc;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;
use std::time::Duration;

#[derive(Deserialize)]
pub struct EnqueueItem {
    pub target_artist: String,
    pub target_album: String,
    pub target_track: String,
    pub target_track_number: Option<i64>,
    pub target_disc_number: Option<i64>,
    pub target_duration_ms: Option<i64>,
    pub target_isrc: Option<String>,
    pub catalog_album_id: Option<String>,
    pub catalog_track_id: Option<String>,
    pub cover_url: Option<String>,
    pub replace_local_track_id: Option<i64>,
    pub preferred_peer: Option<String>,
    pub preferred_remote_path: Option<String>,
    #[serde(default)]
    pub require_selection: bool,
}

#[derive(Deserialize)]
pub struct EnqueueBody {
    pub items: Vec<EnqueueItem>,
}

fn row_to_download_job(r: &rusqlite::Row<'_>) -> rusqlite::Result<DownloadJob> {
    Ok(DownloadJob {
        id: r.get(0)?,
        target_artist: r.get(1)?,
        target_album: r.get(2)?,
        target_track: r.get(3)?,
        target_track_number: r.get(4)?,
        target_disc_number: r.get(5)?,
        target_duration_ms: r.get(6)?,
        target_isrc: r.get(7)?,
        catalog_album_id: r.get(8)?,
        catalog_track_id: r.get(9)?,
        cover_url: r.get(10)?,
        replace_local_track_id: r.get(11)?,
        quality_ceiling_json: r.get(12)?,
        status: r.get(13)?,
        progress: r.get(14)?,
        speed_bps: r.get(15)?,
        chosen_peer: r.get(16)?,
        chosen_remote_path: r.get(17)?,
        staging_path: r.get(18)?,
        forensics_json: r.get(19)?,
        candidates_json: r.get(20)?,
        attempts: r.get(21)?,
        error_msg: r.get(22)?,
        imported_path: r.get(23)?,
        explicit_pick: r.get::<_, i64>(24).unwrap_or(0) != 0,
        created_at: r.get(25)?,
        updated_at: r.get(26)?,
    })
}

pub async fn list_jobs(State(st): State<AppState>) -> Result<Json<Vec<DownloadJob>>, ApiError> {
    let jobs = st
        .db
        .run(|conn| {
            let mut stmt = conn.prepare(
                "SELECT id, target_artist, target_album, target_track, target_track_number, target_disc_number,
                        target_duration_ms, target_isrc, catalog_album_id, catalog_track_id, cover_url,
                        replace_local_track_id, quality_ceiling_json, status, progress, speed_bps,
                        chosen_peer, chosen_remote_path, staging_path, forensics_json, candidates_json,
                        attempts, error_msg, imported_path, explicit_pick, created_at, updated_at
                 FROM download_jobs
                 ORDER BY created_at DESC
                 LIMIT 200",
            )?;
            let rows = stmt.query_map([], row_to_download_job)?;
            Ok(rows.flatten().collect::<Vec<_>>())
        })
        .await?;
    Ok(Json(jobs))
}

pub async fn enqueue_downloads(
    State(st): State<AppState>,
    Json(body): Json<EnqueueBody>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let now = Utc::now().timestamp();
    let jobs: Vec<DownloadJob> = st
        .db
        .run(move |conn| {
            let tx = conn.transaction()?;
            let mut created = Vec::new();
            for item in body.items {
                let id = uuid::Uuid::new_v4().to_string();
                let explicit_pick = item.preferred_peer.is_some() && item.preferred_remote_path.is_some();
                let initial_status = if item.require_selection {
                    "awaiting_selection"
                } else {
                    "queued"
                };
                tx.execute(
                    "INSERT INTO download_jobs (
                        id, target_artist, target_album, target_track, target_track_number, target_disc_number,
                        target_duration_ms, target_isrc, catalog_album_id, catalog_track_id, cover_url,
                        replace_local_track_id, status, progress, speed_bps, chosen_peer, chosen_remote_path,
                        attempts, explicit_pick, created_at, updated_at
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, 0.0, 0, ?14, ?15, 0, ?16, ?17, ?17)",
                    params![
                        id,
                        item.target_artist,
                        item.target_album,
                        item.target_track,
                        item.target_track_number,
                        item.target_disc_number,
                        item.target_duration_ms,
                        item.target_isrc,
                        item.catalog_album_id,
                        item.catalog_track_id,
                        item.cover_url,
                        item.replace_local_track_id,
                        initial_status,
                        item.preferred_peer,
                        item.preferred_remote_path,
                        if explicit_pick { 1 } else { 0 },
                        now
                    ],
                )?;
                created.push(DownloadJob {
                    id,
                    target_artist: item.target_artist,
                    target_album: item.target_album,
                    target_track: item.target_track,
                    target_track_number: item.target_track_number,
                    target_disc_number: item.target_disc_number,
                    target_duration_ms: item.target_duration_ms,
                    target_isrc: item.target_isrc,
                    catalog_album_id: item.catalog_album_id,
                    catalog_track_id: item.catalog_track_id,
                    cover_url: item.cover_url,
                    replace_local_track_id: item.replace_local_track_id,
                    quality_ceiling_json: None,
                    status: initial_status.to_string(),
                    progress: 0.0,
                    speed_bps: 0,
                    chosen_peer: item.preferred_peer,
                    chosen_remote_path: item.preferred_remote_path,
                    staging_path: None,
                    forensics_json: None,
                    candidates_json: None,
                    attempts: 0,
                    error_msg: None,
                    imported_path: None,
                    explicit_pick,
                    created_at: now,
                    updated_at: now,
                });
            }
            tx.commit()?;
            Ok(created)
        })
        .await?;

    let _ = st
        .events
        .send(serde_json::json!({ "type": "job_updated", "data": { "queued": jobs.len() } }));
    Ok(Json(serde_json::json!({ "queued": jobs.len(), "jobs": jobs })))
}

async fn is_slskd_live(st: &AppState, cfg: &crate::config::AppConfig) -> bool {
    if st.slskd.is_paused() {
        return false;
    }
    let client = SlskdClient::with_limiter(
        cfg.slskd_port,
        cfg.slskd_api_key.clone(),
        st.slskd_limiter.clone(),
    );
    client.get_application().await.is_ok()
}

pub async fn delete_job(
    State(st): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<serde_json::Value>, ApiError> {
    if let Ok(job) = load_job_by_id(&st.db, &id).await {
        if let (Some(peer), Some(path)) =
            (job.chosen_peer.as_deref(), job.chosen_remote_path.as_deref())
        {
            if !st.slskd.is_paused() {
                let cfg = st.cfg.read().unwrap().clone();
                let client = SlskdClient::with_limiter(
                    cfg.slskd_port,
                    cfg.slskd_api_key,
                    st.slskd_limiter.clone(),
                );
                if let Ok(list) = client.get_downloads().await {
                    for u in list {
                        if u.username == peer {
                            for d in u.directories {
                                for f in d.files {
                                    if f.filename == path {
                                        client.cancel_download(peer, &f.id).await;
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    st.db
        .run(move |conn| {
            conn.execute("DELETE FROM download_jobs WHERE id = ?1", params![id])?;
            Ok(())
        })
        .await?;
    Ok(Json(serde_json::json!({ "ok": true })))
}

pub async fn retry_job(
    State(st): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let now = Utc::now().timestamp();
    st.db
        .run(move |conn| {
            conn.execute(
                "UPDATE download_jobs
                 SET status = 'queued', chosen_peer = NULL, chosen_remote_path = NULL,
                     explicit_pick = 0, error_msg = NULL, progress = 0.0, speed_bps = 0,
                     attempts = attempts + 1, updated_at = ?2
                 WHERE id = ?1",
                params![id, now],
            )?;
            Ok(())
        })
        .await?;
    let _ = st
        .events
        .send(serde_json::json!({ "type": "job_updated", "data": {} }));
    Ok(Json(serde_json::json!({ "ok": true })))
}

pub async fn retry_failed_jobs(
    State(st): State<AppState>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let now = Utc::now().timestamp();
    let count = st
        .db
        .run(move |conn| {
            let n = conn.execute(
                "UPDATE download_jobs
                 SET status = 'queued', chosen_peer = NULL, chosen_remote_path = NULL,
                     explicit_pick = 0, error_msg = NULL, progress = 0.0, speed_bps = 0,
                     attempts = attempts + 1, updated_at = ?1
                 WHERE status = 'failed'",
                params![now],
            )?;
            Ok(n)
        })
        .await?;
    let _ = st
        .events
        .send(serde_json::json!({ "type": "job_updated", "data": {} }));
    Ok(Json(serde_json::json!({ "retried": count })))
}

#[derive(Deserialize)]
pub struct CandidatesQuery {
    pub q: Option<String>,
    pub refresh: Option<bool>,
}

#[derive(Serialize)]
pub struct JobCandidatesResponse {
    pub job_id: String,
    pub query_used: String,
    pub swarm_ceiling_label: String,
    pub candidates: Vec<RankedCandidate>,
    pub from_cache: bool,
}

async fn load_job_by_id(db: &crate::db::Database, id: &str) -> Result<DownloadJob, ApiError> {
    let id_c = id.to_string();
    let job = db
        .run(move |conn| {
            Ok(conn.query_row(
                "SELECT id, target_artist, target_album, target_track, target_track_number, target_disc_number,
                        target_duration_ms, target_isrc, catalog_album_id, catalog_track_id, cover_url,
                        replace_local_track_id, quality_ceiling_json, status, progress, speed_bps,
                        chosen_peer, chosen_remote_path, staging_path, forensics_json, candidates_json,
                        attempts, error_msg, imported_path, explicit_pick, created_at, updated_at
                 FROM download_jobs WHERE id = ?1",
                params![id_c],
                row_to_download_job,
            )?)
        })
        .await?;
    Ok(job)
}

pub async fn get_job_candidates(
    State(st): State<AppState>,
    Path(id): Path<String>,
    Query(query): Query<CandidatesQuery>,
) -> Result<Json<JobCandidatesResponse>, ApiError> {
    let job = load_job_by_id(&st.db, &id).await?;
    let custom_q = query.q.as_deref().map(str::trim).filter(|s| !s.is_empty());
    let force_refresh = query.refresh.unwrap_or(false);

    if custom_q.is_none() && !force_refresh {
        if let Some(raw) = job.candidates_json.as_deref() {
            if let Ok(saved) = serde_json::from_str::<Vec<RankedCandidate>>(raw) {
                if !saved.is_empty() {
                    let ceiling = job
                        .quality_ceiling_json
                        .as_deref()
                        .and_then(|s| serde_json::from_str::<serde_json::Value>(s).ok())
                        .and_then(|v| v.get("label").and_then(|l| l.as_str()).map(str::to_string))
                        .unwrap_or_else(|| "Saved search results".to_string());
                    return Ok(Json(JobCandidatesResponse {
                        job_id: job.id,
                        query_used: format!("{} {}", job.target_artist, job.target_track)
                            .trim()
                            .to_string(),
                        swarm_ceiling_label: ceiling,
                        candidates: saved,
                        from_cache: true,
                    }));
                }
            }
        }
    }

    let cfg = st.cfg.read().unwrap().clone();
    if !is_slskd_live(&st, &cfg).await {
        return Err(anyhow::anyhow!(
            "Soulseek engine (slskd) is not running or unreachable. Check Settings."
        )
        .into());
    }

    let (query_used, swarm_ceiling_label, candidates) =
        search_candidates_for_job(&st.db, &cfg, &st.slskd_limiter, &job, custom_q).await?;

    Ok(Json(JobCandidatesResponse {
        job_id: job.id,
        query_used,
        swarm_ceiling_label,
        candidates,
        from_cache: false,
    }))
}

#[derive(Deserialize)]
pub struct SelectCandidateBody {
    pub username: Option<String>,
    pub filename: Option<String>,
    pub size: Option<i64>,
    #[serde(default)]
    pub next_best: bool,
}

pub async fn select_job_candidate(
    State(st): State<AppState>,
    Path(id): Path<String>,
    Json(body): Json<SelectCandidateBody>,
) -> Result<axum::response::Response, ApiError> {
    let job = load_job_by_id(&st.db, &id).await?;
    let cfg = st.cfg.read().unwrap().clone();

    // Cancel any active slskd transfer for the old peer/path
    if let (Some(old_peer), Some(old_path)) =
        (job.chosen_peer.as_deref(), job.chosen_remote_path.as_deref())
    {
        if !st.slskd.is_paused() {
            let client = SlskdClient::with_limiter(
                cfg.slskd_port,
                cfg.slskd_api_key.clone(),
                st.slskd_limiter.clone(),
            );
            if let Ok(list) = client.get_downloads().await {
                for u in list {
                    if u.username == old_peer {
                        for d in u.directories {
                            for f in d.files {
                                if f.filename == old_path {
                                    client.cancel_download(old_peer, &f.id).await;
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    let mut saved: Vec<RankedCandidate> = job
        .candidates_json
        .as_deref()
        .and_then(|s| serde_json::from_str::<Vec<RankedCandidate>>(s).ok())
        .unwrap_or_default();

    let (chosen_user, chosen_file, explicit_pick_flag) = if body.next_best {
        if let (Some(cur_u), Some(cur_f)) =
            (job.chosen_peer.as_deref(), job.chosen_remote_path.as_deref())
        {
            saved.retain(|c| !(c.username == cur_u && c.filename == cur_f));
        }
        let next = saved
            .iter()
            .find(|c| !c.peer_on_cooldown && !c.is_fallback_match)
            .or_else(|| saved.iter().find(|c| !c.peer_on_cooldown))
            .or_else(|| saved.first())
            .cloned();
        let Some(next) = next else {
            return Ok((
                StatusCode::BAD_REQUEST,
                "No more saved candidates — click Pick Source to run a new search",
            )
                .into_response());
        };
        (next.username, next.filename, 0i64)
    } else {
        let Some(u) = body.username.as_deref().map(str::trim).filter(|s| !s.is_empty()) else {
            return Ok((StatusCode::BAD_REQUEST, "Missing username").into_response());
        };
        let Some(f) = body.filename.as_deref().map(str::trim).filter(|s| !s.is_empty()) else {
            return Ok((StatusCode::BAD_REQUEST, "Missing filename").into_response());
        };
        let existing_idx = saved
            .iter()
            .position(|c| c.username == u && c.filename == f);
        if let Some(idx) = existing_idx {
            let mut picked = saved.remove(idx);
            if let Some(sz) = body.size {
                if picked.size == 0 {
                    picked.size = sz;
                }
            }
            saved.insert(0, picked);
        } else {
            saved.insert(
                0,
                RankedCandidate {
                    username: u.to_string(),
                    filename: f.to_string(),
                    directory: String::new(),
                    size: body.size.unwrap_or(0),
                    codec: f.rsplit('.').next().unwrap_or("flac").to_ascii_lowercase(),
                    bit_depth: None,
                    sample_rate: None,
                    bitrate_kbps: None,
                    duration_sec: job.target_duration_ms.map(|m| m / 1000),
                    has_free_slot: true,
                    queue_length: 0,
                    upload_speed_bps: 0,
                    score: 100.0,
                    is_outlier_suspect: false,
                    is_lossy: false,
                    title_similarity: 1.0,
                    duration_diff_sec: Some(0),
                    is_fallback_match: false,
                    quality_tier: 0,
                    peer_fake_count: 0,
                    artist_match: true,
                    peer_reject_count: 0,
                    peer_on_cooldown: false,
                    peer_unreliable: false,
                },
            );
        }
        (u.to_string(), f.to_string(), 1i64)
    };

    let updated_candidates_json = serde_json::to_string(&saved).ok();
    let now = Utc::now().timestamp();
    let id_c = id.clone();
    st.db
        .run(move |conn| {
            conn.execute(
                "UPDATE download_jobs
                 SET chosen_peer = ?2, chosen_remote_path = ?3, candidates_json = ?4,
                     status = 'queued', progress = 0.0, speed_bps = 0, attempts = 0,
                     explicit_pick = ?5, error_msg = NULL, updated_at = ?6
                 WHERE id = ?1",
                params![id_c, chosen_user, chosen_file, updated_candidates_json, explicit_pick_flag, now],
            )?;
            Ok(())
        })
        .await?;

    let updated = load_job_by_id(&st.db, &id).await?;
    let _ = st
        .events
        .send(serde_json::json!({ "type": "job_updated", "data": { "id": id } }));
    Ok(Json(updated).into_response())
}

async fn import_single_suspect_job(
    st: &AppState,
    cfg: &crate::config::AppConfig,
    job: &DownloadJob,
) -> anyhow::Result<PathBuf> {
    let staging = job
        .staging_path
        .as_deref()
        .map(PathBuf::from)
        .ok_or_else(|| anyhow::anyhow!("Staging file missing"))?;
    let report: ForensicsReport = serde_json::from_str(
        job.forensics_json
            .as_deref()
            .ok_or_else(|| anyhow::anyhow!("Forensics report missing"))?,
    )?;
    let imported_dest = tag_and_import_file(
        cfg,
        &st.db,
        &staging,
        ImportMetadata {
            artist: job.target_artist.clone(),
            album: job.target_album.clone(),
            title: job.target_track.clone(),
            track_number: job.target_track_number.map(|n| n as u32),
            disc_number: job.target_disc_number.map(|n| n as u32),
            isrc: job.target_isrc.clone(),
            cover_url: job.cover_url.clone(),
            replace_local_track_id: job.replace_local_track_id,
        },
        &report,
    )
    .await?;

    if cfg.fetch_lyrics_on_import {
        let _ = fetch_and_save_lyrics_if_missing(
            &imported_dest,
            &job.target_artist,
            &job.target_track,
            &job.target_album,
            job.target_duration_ms,
        )
        .await;
    }

    let imported_path_str = imported_dest.to_string_lossy().to_string();
    let now = Utc::now().timestamp();
    let id_for_db = job.id.clone();
    let peer = job.chosen_peer.clone();
    let rpath = job.chosen_remote_path.clone();
    let art = job.target_artist.clone();
    let alb = job.target_album.clone();
    let trk = job.target_track.clone();
    st.db
        .run(move |conn| {
            conn.execute(
                "UPDATE download_jobs SET status = 'completed', imported_path = ?2, error_msg = NULL, updated_at = ?3 WHERE id = ?1",
                params![id_for_db, imported_path_str, now],
            )?;
            conn.execute(
                "INSERT INTO import_history (job_id, imported_path, source_peer, source_remote_path, target_artist, target_album, target_track, imported_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![id_for_db, imported_path_str, peer, rpath, art, alb, trk, now],
            )?;
            Ok(())
        })
        .await?;

    remove_imported_track_from_missing_cache(
        &st.db,
        job.catalog_track_id.as_deref(),
        job.catalog_album_id.as_deref(),
        &job.target_artist,
        &job.target_album,
        &job.target_track,
    )
    .await;

    Ok(imported_dest)
}

pub async fn approve_suspect_job(
    State(st): State<AppState>,
    Path(id): Path<String>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let job = load_job_by_id(&st.db, &id).await?;
    let cfg = st.cfg.read().unwrap().clone();
    let dest = import_single_suspect_job(&st, &cfg, &job).await?;
    let audit_override = job
        .forensics_json
        .as_deref()
        .and_then(|s| serde_json::from_str::<ForensicsReport>(s).ok())
        .map(|rep| (rep.recommended_quality_tier().to_string(), job.forensics_json.clone()));
    if upsert_single_local_file(
        st.db.clone(),
        cfg.clone(),
        dest,
        job.replace_local_track_id,
        audit_override,
        st.events.clone(),
    )
    .await
    .ok()
    .flatten()
    .is_none()
    {
        let _ = scan_library(st.db.clone(), cfg, st.events.clone()).await;
    }
    let _ = st
        .events
        .send(serde_json::json!({ "type": "import_complete", "data": { "id": id } }));
    Ok(Json(serde_json::json!({ "ok": true })))
}

pub async fn approve_all_suspect_jobs(
    State(st): State<AppState>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let jobs: Vec<DownloadJob> = st
        .db
        .run(|conn| {
            let mut stmt = conn.prepare(
                "SELECT id, target_artist, target_album, target_track, target_track_number, target_disc_number,
                        target_duration_ms, target_isrc, catalog_album_id, catalog_track_id, cover_url,
                        replace_local_track_id, quality_ceiling_json, status, progress, speed_bps,
                        chosen_peer, chosen_remote_path, staging_path, forensics_json, candidates_json,
                        attempts, error_msg, imported_path, explicit_pick, created_at, updated_at
                 FROM download_jobs WHERE status = 'needs_review'
                 ORDER BY updated_at ASC",
            )?;
            let rows = stmt.query_map([], row_to_download_job)?;
            Ok(rows.flatten().collect::<Vec<_>>())
        })
        .await?;

    let cfg = st.cfg.read().unwrap().clone();
    let mut approved = 0usize;
    let mut errors: Vec<String> = Vec::new();
    let mut fallback_full_scan = false;
    for job in jobs {
        match import_single_suspect_job(&st, &cfg, &job).await {
            Ok(dest) => {
                approved += 1;
                let audit_override = job
                    .forensics_json
                    .as_deref()
                    .and_then(|s| serde_json::from_str::<ForensicsReport>(s).ok())
                    .map(|rep| (rep.recommended_quality_tier().to_string(), job.forensics_json.clone()));
                if upsert_single_local_file(
                    st.db.clone(),
                    cfg.clone(),
                    dest,
                    job.replace_local_track_id,
                    audit_override,
                    st.events.clone(),
                )
                .await
                .ok()
                .flatten()
                .is_none()
                {
                    fallback_full_scan = true;
                }
            }
            Err(e) => errors.push(format!("{}: {}", job.target_track, e)),
        }
    }

    if approved > 0 {
        if fallback_full_scan {
            let _ = scan_library(st.db.clone(), cfg, st.events.clone()).await;
        }
        let _ = st
            .events
            .send(serde_json::json!({ "type": "import_complete", "data": { "approved": approved } }));
    }

    Ok(Json(serde_json::json!({ "approved": approved, "failed": errors })))
}

fn move_file_to_trash(fp: &std::path::Path, trash_dest: &std::path::Path) -> std::io::Result<()> {
    if std::fs::rename(fp, trash_dest).is_ok() {
        return Ok(());
    }
    std::fs::copy(fp, trash_dest)?;
    std::fs::remove_file(fp)?;
    Ok(())
}

pub async fn trash_and_repick_job(
    State(st): State<AppState>,
    Path(id): Path<String>,
) -> Result<axum::response::Response, ApiError> {
    let job = load_job_by_id(&st.db, &id).await?;
    let cfg = st.cfg.read().unwrap().clone();

    let id_lookup = id.clone();
    let hist_entry: Option<(String, Option<String>, Option<String>)> = st
        .db
        .run(move |conn| {
            let row = conn.query_row(
                "SELECT imported_path, source_peer, source_remote_path
                 FROM import_history
                 WHERE job_id = ?1
                 ORDER BY imported_at DESC
                 LIMIT 1",
                params![id_lookup],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            );
            Ok(row.ok())
        })
        .await?;

    let target_file_str = hist_entry
        .as_ref()
        .map(|h| h.0.clone())
        .or_else(|| job.imported_path.clone());
    let bad_peer = hist_entry
        .as_ref()
        .and_then(|h| h.1.clone())
        .or_else(|| job.chosen_peer.clone());
    let bad_remote = hist_entry
        .as_ref()
        .and_then(|h| h.2.clone())
        .or_else(|| job.chosen_remote_path.clone());

    if let Some(fp_str) = target_file_str {
        let fp = PathBuf::from(&fp_str);
        if fp.exists() {
            let tdir = trash_dir(std::path::Path::new(&cfg.library_path));
            let _ = std::fs::create_dir_all(&tdir);
            let fname = fp
                .file_name()
                .map(|n| n.to_string_lossy().to_string())
                .unwrap_or_else(|| "trashed_import.bin".to_string());
            let trash_dest = tdir.join(format!("{}_{}", Utc::now().timestamp(), fname));
            if let Err(e) = move_file_to_trash(&fp, &trash_dest) {
                tracing::warn!(
                    "Failed to move {:?} to trash {:?}: {}",
                    fp,
                    trash_dest,
                    e
                );
                return Err(ApiError(anyhow::anyhow!(
                    "Failed to move imported file to .trash: {}",
                    e
                )));
            }
        }
        let fp_db = fp_str.clone();
        let _ = st
            .db
            .run(move |conn| {
                conn.execute(
                    "DELETE FROM local_tracks WHERE file_path = ?1",
                    params![fp_db],
                )?;
                Ok(())
            })
            .await;
    }

    let mut saved: Vec<RankedCandidate> = job
        .candidates_json
        .as_deref()
        .and_then(|s| serde_json::from_str::<Vec<RankedCandidate>>(s).ok())
        .unwrap_or_default();
    if let (Some(ref bp), Some(ref br)) = (&bad_peer, &bad_remote) {
        saved.retain(|c| !(c.username == *bp && c.filename == *br));
    }
    let updated_candidates_json = serde_json::to_string(&saved).ok();

    let now = Utc::now().timestamp();
    let id_upd = id.clone();
    st.db
        .run(move |conn| {
            if let Some(peer) = bad_peer {
                let cd = now + PEER_COOLDOWN_SECS;
                let _ = conn.execute(
                    "INSERT INTO peer_reputation (username, reject_count, cooldown_until, last_seen)
                     VALUES (?1, 1, ?2, ?3)
                     ON CONFLICT(username) DO UPDATE SET
                        reject_count = peer_reputation.reject_count + 1,
                        cooldown_until = MAX(peer_reputation.cooldown_until, ?2),
                        last_seen = ?3",
                    params![peer, cd, now],
                );
            }
            conn.execute(
                "UPDATE download_jobs
                 SET status = 'awaiting_selection',
                     progress = 0.0,
                     speed_bps = 0,
                     chosen_peer = NULL,
                     chosen_remote_path = NULL,
                     imported_path = NULL,
                     explicit_pick = 0,
                     candidates_json = ?2,
                     error_msg = 'Previous import trashed — pick another Soulseek source',
                     updated_at = ?3
                 WHERE id = ?1",
                params![id_upd, updated_candidates_json, now],
            )?;
            Ok(())
        })
        .await?;

    let _ = scan_library(st.db.clone(), cfg, st.events.clone()).await;
    let updated = load_job_by_id(&st.db, &id).await?;
    let _ = st
        .events
        .send(serde_json::json!({ "type": "job_updated", "data": { "id": id } }));
    Ok(Json(updated).into_response())
}

pub async fn clear_completed_jobs(
    State(st): State<AppState>,
) -> Result<Json<serde_json::Value>, ApiError> {
    st.db
        .run(|conn| {
            conn.execute("DELETE FROM download_jobs WHERE status = 'completed'", [])?;
            Ok(())
        })
        .await?;
    Ok(Json(serde_json::json!({ "ok": true })))
}

pub async fn clear_failed_jobs(
    State(st): State<AppState>,
) -> Result<Json<serde_json::Value>, ApiError> {
    st.db
        .run(|conn| {
            conn.execute("DELETE FROM download_jobs WHERE status = 'failed'", [])?;
            Ok(())
        })
        .await?;
    Ok(Json(serde_json::json!({ "ok": true })))
}

#[derive(Deserialize)]
pub struct SlskSearchQ {
    pub q: String,
}

#[derive(Serialize)]
pub struct SoulseekSearchResponse {
    pub query: String,
    pub swarm_ceiling_label: String,
    pub total_results: usize,
    pub candidates: Vec<RankedCandidate>,
}

pub async fn direct_soulseek_search(
    State(st): State<AppState>,
    Query(query): Query<SlskSearchQ>,
) -> Result<Json<SoulseekSearchResponse>, ApiError> {
    let cfg = st.cfg.read().unwrap().clone();
    if !is_slskd_live(&st, &cfg).await {
        return Err(anyhow::anyhow!(
            "Soulseek engine (slskd) is not running or unreachable. Check Settings."
        )
        .into());
    }
    let client = SlskdClient::with_limiter(
        cfg.slskd_port,
        cfg.slskd_api_key.clone(),
        st.slskd_limiter.clone(),
    );
    let clean_q = sanitize_soulseek_query(&query.q);
    let search_q = if clean_q.len() >= 2 { clean_q } else { query.q.clone() };
    let mut resps = client
        .search_and_wait(&search_q, Duration::from_secs(15), 15)
        .await?;
    if resps.is_empty() {
        if let Ok(broad) = client
            .search_and_wait_opts(&search_q, Duration::from_secs(15), 15, false)
            .await
        {
            resps = broad;
        }
    }

    let reps: HashMap<String, PeerReputation> = st
        .db
        .run(|conn| {
            let mut m = HashMap::new();
            let mut st_rep = conn.prepare(
                "SELECT username, avg_speed_bps, completed_count, stall_count, fake_count, reject_count, cooldown_until
                 FROM peer_reputation",
            )?;
            let rows = st_rep.query_map([], |r| {
                Ok(PeerReputation {
                    username: r.get(0)?,
                    avg_speed_bps: r.get(1)?,
                    completed_count: r.get(2)?,
                    stall_count: r.get(3)?,
                    fake_count: r.get(4)?,
                    reject_count: r.get(5)?,
                    cooldown_until: r.get(6)?,
                })
            })?;
            for rep in rows.flatten() {
                m.insert(rep.username.clone(), rep);
            }
            Ok(m)
        })
        .await?;

    let ranked = rank_search_responses(
        &resps,
        None,
        None,
        None,
        None,
        cfg.prefer_hires_24bit,
        cfg.allow_lossy_fallback,
        &reps,
    );

    Ok(Json(SoulseekSearchResponse {
        query: search_q,
        swarm_ceiling_label: ranked.swarm_ceiling_label,
        total_results: ranked.candidates.len(),
        candidates: ranked.candidates,
    }))
}

pub async fn get_slskd_status(State(st): State<AppState>) -> Json<SlskdStatus> {
    let cfg = st.cfg.read().unwrap().clone();
    let installed = slskd_bin_path().exists();
    let paused = st.slskd.is_paused();
    let mut running = st.slskd.is_process_running();
    let mut connected = false;
    let mut logged_in = false;
    let mut err = st.slskd.last_error();

    if !paused {
        let client = SlskdClient::with_limiter(
            cfg.slskd_port,
            cfg.slskd_api_key.clone(),
            st.slskd_limiter.clone(),
        );
        match client.get_application().await {
            Ok(app) => {
                running = true;
                err = None;
                if let Some(srv) = app.server {
                    connected = srv.is_connected.unwrap_or(false);
                    logged_in = srv.is_logged_in.unwrap_or(false);
                }
            }
            Err(e) => {
                if running && err.is_none() {
                    err = Some(e.to_string());
                }
            }
        }
    }

    let (upnp_mapped, upnp_error) = st.slskd.upnp_status();

    Json(SlskdStatus {
        installed,
        running,
        paused_by_user: paused,
        connected,
        logged_in,
        username_configured: !cfg.soulseek_username.is_empty() && !cfg.soulseek_password.is_empty(),
        listen_port: cfg.listen_port,
        upnp_enabled: cfg.upnp_enabled,
        upnp_mapped,
        upnp_error,
        shared_directories: vec![cfg.library_path],
        error: err,
    })
}

pub async fn pause_slskd(State(st): State<AppState>) -> Json<SlskdStatus> {
    st.slskd.pause();
    let _ = st.events.send(serde_json::json!({ "type": "slskd_status", "data": {} }));
    get_slskd_status(State(st)).await
}

pub async fn resume_slskd(State(st): State<AppState>) -> Json<SlskdStatus> {
    let cfg = st.cfg.read().unwrap().clone();
    let _ = st.slskd.resume(&cfg);
    let _ = st.events.send(serde_json::json!({ "type": "slskd_status", "data": {} }));
    get_slskd_status(State(st)).await
}

#[derive(Serialize)]
pub struct PeerReputationRow {
    pub username: String,
    pub avg_speed_bps: i64,
    pub completed_count: i64,
    pub stall_count: i64,
    pub fake_count: i64,
    pub reject_count: i64,
    pub cooldown_until: i64,
    pub is_cooled_down: bool,
    pub last_seen: i64,
}

pub async fn list_peer_reputations(
    State(st): State<AppState>,
) -> Result<Json<Vec<PeerReputationRow>>, ApiError> {
    let now = Utc::now().timestamp();
    let rows = st
        .db
        .run(move |conn| {
            let mut stmt = conn.prepare(
                "SELECT username, avg_speed_bps, completed_count, stall_count, fake_count, reject_count, cooldown_until, last_seen
                 FROM peer_reputation
                 ORDER BY cooldown_until DESC, (reject_count + fake_count + stall_count) DESC, completed_count DESC, username ASC
                 LIMIT 200",
            )?;
            let mapped = stmt.query_map([], |r| {
                let cu: i64 = r.get(6)?;
                Ok(PeerReputationRow {
                    username: r.get(0)?,
                    avg_speed_bps: r.get(1)?,
                    completed_count: r.get(2)?,
                    stall_count: r.get(3)?,
                    fake_count: r.get(4)?,
                    reject_count: r.get(5)?,
                    cooldown_until: cu,
                    is_cooled_down: cu > now,
                    last_seen: r.get(7)?,
                })
            })?;
            Ok(mapped.flatten().collect::<Vec<_>>())
        })
        .await?;
    Ok(Json(rows))
}

#[derive(Deserialize)]
pub struct ResetPeersQuery {
    pub scope: Option<String>,
}

pub async fn reset_peer_reputation(
    State(st): State<AppState>,
    Path(username): Path<String>,
) -> Result<Json<serde_json::Value>, ApiError> {
    st.db
        .run(move |conn| {
            conn.execute("DELETE FROM peer_reputation WHERE username = ?1", params![username])?;
            Ok(())
        })
        .await?;
    Ok(Json(serde_json::json!({ "ok": true })))
}

pub async fn reset_all_peer_reputations(
    State(st): State<AppState>,
    Query(q): Query<ResetPeersQuery>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let only_cooldown = q.scope.as_deref() == Some("cooldown");
    let now = Utc::now().timestamp();
    let removed = st
        .db
        .run(move |conn| {
            let n = if only_cooldown {
                conn.execute(
                    "DELETE FROM peer_reputation WHERE cooldown_until > ?1",
                    params![now],
                )?
            } else {
                conn.execute("DELETE FROM peer_reputation", [])?
            };
            Ok(n)
        })
        .await?;
    Ok(Json(serde_json::json!({ "ok": true, "removed": removed })))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn move_file_to_trash_preserves_source_if_copy_fails() {
        let dir = std::env::temp_dir().join(format!("mm_trash_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let src = dir.join("song.flac");
        std::fs::write(&src, b"keep-me").unwrap();

        let bad_dest = dir.join("nonexistent_dir").join("song.flac");
        assert!(move_file_to_trash(&src, &bad_dest).is_err());
        assert!(src.exists(), "source file must remain if trash move/copy fails");

        let ok_dest = dir.join("trashed.flac");
        assert!(move_file_to_trash(&src, &ok_dest).is_ok());
        assert!(!src.exists());
        assert!(ok_dest.exists());

        let _ = std::fs::remove_dir_all(&dir);
    }
}
