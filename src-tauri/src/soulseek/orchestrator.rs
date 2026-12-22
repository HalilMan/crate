use crate::config::{incoming_dir, slskd_staging_complete_dir, AppConfig};
use crate::db::{Database, DownloadJob};
use crate::forensics::identity::{read_embedded_identity, verify_embedded_identity, IdentityVerdict};
use crate::forensics::{audit_audio_file, ForensicsReport, VerdictKind};
use crate::importer::lyrics::fetch_and_save_lyrics_if_missing;
use crate::importer::tagger::{tag_and_import_file, ImportMetadata};
use crate::library::scanner::{scan_library, upsert_single_local_file};
use crate::missing::diff::remove_imported_track_from_missing_cache;
use crate::soulseek::client::{SharedSearchLimiter, SlskdClient, SlskdSearchResponse};
use crate::soulseek::daemon::SlskdManager;
use crate::soulseek::query::{
    build_album_pack_queries, build_deduped_search_queries, sanitize_soulseek_query,
};
use crate::soulseek::ranker::{
    rank_search_responses, truncate_candidates_preserving_artist, PeerReputation, RankedCandidate,
};
use chrono::Utc;
use rusqlite::params;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, RwLock};
use std::time::{Duration, Instant};
use tokio::sync::{broadcast, Mutex, Notify};

pub const MAX_CONCURRENT_TRANSFERS: usize = 3;
pub type ActivePeers = Arc<Mutex<HashSet<String>>>;

#[derive(Clone)]
struct DynamicWorkerPool {
    active: Arc<AtomicUsize>,
    notify: Arc<Notify>,
    cfg: Arc<RwLock<AppConfig>>,
}

struct WorkerPermit {
    active: Arc<AtomicUsize>,
    notify: Arc<Notify>,
}

impl Drop for WorkerPermit {
    fn drop(&mut self) {
        self.active.fetch_sub(1, Ordering::Release);
        self.notify.notify_one();
    }
}

impl DynamicWorkerPool {
    fn new(cfg: Arc<RwLock<AppConfig>>) -> Self {
        Self {
            active: Arc::new(AtomicUsize::new(0)),
            notify: Arc::new(Notify::new()),
            cfg,
        }
    }

    fn limit(&self) -> usize {
        self.cfg
            .read()
            .unwrap()
            .max_concurrent_downloads
            .clamp(1, 4)
    }

    fn has_capacity(&self) -> bool {
        self.active.load(Ordering::Acquire) < self.limit()
    }

    async fn acquire(&self) -> WorkerPermit {
        loop {
            let notified = self.notify.notified();
            let limit = self.limit();
            let acquired = self
                .active
                .try_update(Ordering::AcqRel, Ordering::Acquire, |cur| {
                    if cur < limit {
                        Some(cur + 1)
                    } else {
                        None
                    }
                })
                .is_ok();
            if acquired {
                return WorkerPermit {
                    active: self.active.clone(),
                    notify: self.notify.clone(),
                };
            }
            tokio::select! {
                _ = notified => {}
                _ = tokio::time::sleep(Duration::from_secs(2)) => {}
            }
        }
    }
}

pub fn filter_by_min_peer_speed(candidates: &mut Vec<RankedCandidate>, min_kbps: u64) {
    if min_kbps == 0 {
        return;
    }
    let min_bps = (min_kbps * 1024) as i64;
    candidates.retain(|c| c.upload_speed_bps == 0 || c.upload_speed_bps >= min_bps);
}

pub fn prefer_non_busy_peers(candidates: &mut Vec<RankedCandidate>, busy: &HashSet<String>) {
    if busy.is_empty() {
        return;
    }
    candidates.sort_by(|a, b| {
        let a_tier = if a.is_fallback_match { 99u8 } else { a.quality_tier };
        let b_tier = if b.is_fallback_match { 99u8 } else { b.quality_tier };
        let a_busy = u8::from(busy.contains(&a.username));
        let b_busy = u8::from(busy.contains(&b.username));
        a_tier.cmp(&b_tier).then(a_busy.cmp(&b_busy))
    });
}

#[derive(Debug, Clone)]
pub struct AlbumPackAssignment {
    pub username: String,
    #[allow(dead_code)]
    pub directory: String,
    pub matched_jobs: HashMap<String, RankedCandidate>,
    pub quality_tier: u8,
    pub peer_fake_count: i64,
    pub has_free_slot: bool,
    pub queue_length: i64,
    pub upload_speed_bps: i64,
    #[allow(dead_code)]
    pub ceiling_label: String,
}

pub fn is_19_8khz_suspect_flac(report: &ForensicsReport) -> bool {
    report.verdict == VerdictKind::Suspect
        && report
            .reason
            .as_deref()
            .map(|r| r.contains("SUSPECT_19_8KHZ_CUTOFF"))
            .unwrap_or(false)
        && report.codec.eq_ignore_ascii_case("flac")
        && report.bit_depth.unwrap_or(16) == 16
        && report.sample_rate.unwrap_or(44100) <= 48_000
}

pub fn should_defer_19_8_suspect_for_consensus(
    report: &ForensicsReport,
    forensics_mode: &str,
    explicit_pick: bool,
    has_more_candidates: bool,
    same_cutoff_peers: usize,
) -> bool {
    forensics_mode.eq_ignore_ascii_case("smart")
        && !explicit_pick
        && has_more_candidates
        && is_19_8khz_suspect_flac(report)
        && same_cutoff_peers < 2
}

pub fn apply_smart_19_8_policy(
    report: &mut ForensicsReport,
    forensics_mode: &str,
    same_cutoff_peers: usize,
) -> bool {
    if !forensics_mode.eq_ignore_ascii_case("smart") || !is_19_8khz_suspect_flac(report) {
        return false;
    }
    if report.md5_valid == Some(true) || same_cutoff_peers >= 2 {
        report.verdict = VerdictKind::Pass;
        report.reason = Some("Master roll-off ~19.8 kHz (verified FLAC)".to_string());
        return true;
    }
    false
}

pub async fn recover_orphaned_jobs_on_startup(
    db: &Database,
    events: &broadcast::Sender<serde_json::Value>,
) {
    let now = Utc::now().timestamp();
    let recovered_ids: Vec<String> = db
        .run(move |conn| {
            let mut stmt = conn.prepare(
                "SELECT id FROM download_jobs
                 WHERE status IN ('verifying', 'downloading', 'searching', 'importing')",
            )?;
            let ids: Vec<String> = stmt
                .query_map([], |r| r.get::<_, String>(0))?
                .flatten()
                .collect();

            if !ids.is_empty() {
                conn.execute(
                    "UPDATE download_jobs
                     SET status = 'failed',
                         progress = 0.0,
                         speed_bps = 0,
                         error_msg = 'Interrupted by restart — click Retry',
                         updated_at = ?1
                     WHERE status IN ('verifying', 'downloading', 'searching', 'importing')",
                    params![now],
                )?;
            }

            // Clear any legacy .opus chosen_remote_path so retries pick supported codecs
            conn.execute(
                "UPDATE download_jobs
                 SET chosen_peer = NULL,
                     chosen_remote_path = NULL,
                     explicit_pick = 0,
                     updated_at = ?1
                 WHERE LOWER(COALESCE(chosen_remote_path, '')) LIKE '%.opus'
                   AND status NOT IN ('completed')",
                params![now],
            )?;

            Ok(ids)
        })
        .await
        .unwrap_or_default();

    if !recovered_ids.is_empty() {
        tracing::warn!(
            "Recovered {} orphaned in-flight download job(s) from previous session",
            recovered_ids.len()
        );
        let _ = events.send(serde_json::json!({
            "type": "job_updated",
            "data": { "recovered": recovered_ids.len() }
        }));
    }
}

async fn mark_non_terminal_jobs_failed(
    db: &Database,
    events: &broadcast::Sender<serde_json::Value>,
    job_ids: &[String],
    reason: &str,
) {
    let ids = job_ids.to_vec();
    let msg = reason.to_string();
    let now = Utc::now().timestamp();
    let _ = db
        .run(move |conn| {
            for id in ids {
                conn.execute(
                    "UPDATE download_jobs
                     SET status = 'failed',
                         progress = 0.0,
                         speed_bps = 0,
                         error_msg = ?2,
                         updated_at = ?3
                     WHERE id = ?1
                       AND status NOT IN ('completed', 'failed', 'needs_review', 'awaiting_selection')",
                    params![id, msg, now],
                )?;
            }
            Ok(())
        })
        .await;
    let _ = events.send(serde_json::json!({
        "type": "job_updated",
        "data": { "error": reason }
    }));
}

pub fn spawn_download_orchestrator(
    db: Database,
    cfg: Arc<RwLock<AppConfig>>,
    slskd_mgr: Arc<SlskdManager>,
    search_limiter: SharedSearchLimiter,
    events: broadcast::Sender<serde_json::Value>,
) {
    tokio::spawn(async move {
        recover_orphaned_jobs_on_startup(&db, &events).await;
        let pool = DynamicWorkerPool::new(cfg.clone());
        let active_peers: ActivePeers = Arc::new(Mutex::new(HashSet::new()));
        let mut last_prune = Instant::now();

        loop {
            if last_prune.elapsed() >= Duration::from_secs(60) {
                last_prune = Instant::now();
                let mins = cfg.read().unwrap().auto_clear_completed_mins;
                if mins > 0 {
                    let cutoff = Utc::now().timestamp() - (mins as i64) * 60;
                    let pruned = db
                        .run(move |conn| {
                            let n = conn.execute(
                                "DELETE FROM download_jobs WHERE status = 'completed' AND updated_at < ?1",
                                params![cutoff],
                            )?;
                            Ok(n)
                        })
                        .await
                        .unwrap_or(0);
                    if pruned > 0 {
                        let _ = events.send(serde_json::json!({
                            "type": "job_updated",
                            "data": { "pruned": pruned }
                        }));
                    }
                }
            }

            if !pool.has_capacity() {
                tokio::time::sleep(Duration::from_millis(400)).await;
                continue;
            }
            if slskd_mgr.is_paused() {
                tokio::time::sleep(Duration::from_secs(2)).await;
                continue;
            }
            let cfg_snap = cfg.read().unwrap().clone();
            if cfg_snap.soulseek_username.is_empty() || cfg_snap.soulseek_password.is_empty() {
                tokio::time::sleep(Duration::from_secs(2)).await;
                continue;
            }

            let batch = claim_next_queued_batch(&db).await;
            if batch.is_empty() {
                tokio::time::sleep(Duration::from_millis(900)).await;
                continue;
            }

            if batch.len() >= 2 && !cfg_snap.manual_source_selection {
                let db_b = db.clone();
                let cfg_b = cfg_snap.clone();
                let lim_b = search_limiter.clone();
                let ev_b = events.clone();
                let pool_b = pool.clone();
                let ap_b = active_peers.clone();
                tokio::spawn(async move {
                    let batch_ids: Vec<String> = batch.iter().map(|j| j.id.clone()).collect();
                    if let Err(e) =
                        process_album_batch(&db_b, &cfg_b, &lim_b, &ev_b, batch, pool_b, ap_b).await
                    {
                        let msg = format!("Album batch error: {}", e);
                        tracing::error!("{}", msg);
                        mark_non_terminal_jobs_failed(&db_b, &ev_b, &batch_ids, &msg).await;
                    }
                });
            } else {
                for job in batch {
                    let permit = pool.acquire().await;
                    let db_j = db.clone();
                    let cfg_j = cfg_snap.clone();
                    let lim_j = search_limiter.clone();
                    let ev_j = events.clone();
                    let ap_j = active_peers.clone();
                    tokio::spawn(async move {
                        let _permit = permit;
                        let jid = job.id.clone();
                        if let Err(e) =
                            process_single_job(&db_j, &cfg_j, &lim_j, &ev_j, job, &ap_j).await
                        {
                            let msg = format!("Download job error: {}", e);
                            tracing::error!("Job {} failed: {}", jid, msg);
                            mark_non_terminal_jobs_failed(&db_j, &ev_j, &[jid], &msg).await;
                        }
                    });
                }
            }
        }
    });
}

fn row_to_job(r: &rusqlite::Row<'_>) -> rusqlite::Result<DownloadJob> {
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

pub async fn claim_next_queued_batch(db: &Database) -> Vec<DownloadJob> {
    db.run(|conn| {
        let tx = conn.transaction()?;
        let first = {
            let mut stmt = tx.prepare(
                "SELECT id, target_artist, target_album, target_track, target_track_number, target_disc_number,
                        target_duration_ms, target_isrc, catalog_album_id, catalog_track_id, cover_url,
                        replace_local_track_id, quality_ceiling_json, status, progress, speed_bps,
                        chosen_peer, chosen_remote_path, staging_path, forensics_json, candidates_json,
                        attempts, error_msg, imported_path, explicit_pick, created_at, updated_at
                 FROM download_jobs
                 WHERE status = 'queued'
                 ORDER BY created_at ASC
                 LIMIT 1",
            )?;
            let res = stmt.query_map([], row_to_job)?.next().and_then(|r| r.ok());
            res
        };
        let Some(first_job) = first else {
            return Ok(vec![]);
        };

        let mut list = if first_job.chosen_peer.is_some()
            || first_job.explicit_pick
            || first_job.target_album.trim().is_empty()
            || first_job.target_artist.eq_ignore_ascii_case("Soulseek Direct")
        {
            vec![first_job]
        } else {
            let mut st_all = tx.prepare(
                "SELECT id, target_artist, target_album, target_track, target_track_number, target_disc_number,
                        target_duration_ms, target_isrc, catalog_album_id, catalog_track_id, cover_url,
                        replace_local_track_id, quality_ceiling_json, status, progress, speed_bps,
                        chosen_peer, chosen_remote_path, staging_path, forensics_json, candidates_json,
                        attempts, error_msg, imported_path, explicit_pick, created_at, updated_at
                 FROM download_jobs
                 WHERE status = 'queued'
                   AND chosen_peer IS NULL
                   AND explicit_pick = 0
                   AND LOWER(TRIM(target_artist)) = LOWER(TRIM(?1))
                   AND LOWER(TRIM(target_album)) = LOWER(TRIM(?2))
                 ORDER BY COALESCE(target_disc_number, 1) ASC, COALESCE(target_track_number, 999) ASC, created_at ASC
                 LIMIT 50",
            )?;
            let rows = st_all.query_map(
                params![first_job.target_artist, first_job.target_album],
                row_to_job,
            )?;
            let collected: Vec<DownloadJob> = rows.flatten().collect();
            if collected.is_empty() {
                vec![first_job]
            } else {
                collected
            }
        };

        let now = Utc::now().timestamp();
        for job in &mut list {
            tx.execute(
                "UPDATE download_jobs
                 SET status = 'searching', progress = 0.0, speed_bps = 0, updated_at = ?2
                 WHERE id = ?1 AND status = 'queued'",
                params![job.id, now],
            )?;
            job.status = "searching".to_string();
        }
        tx.commit()?;
        Ok(list)
    })
    .await
    .unwrap_or_default()
}

async fn update_job_status(
    db: &Database,
    events: &broadcast::Sender<serde_json::Value>,
    job_id: &str,
    status: &str,
    progress: f64,
    speed_bps: i64,
    peer: Option<&str>,
    remote_path: Option<&str>,
    error_msg: Option<&str>,
) {
    let id = job_id.to_string();
    let st = status.to_string();
    let p = peer.map(|s| s.to_string());
    let rp = remote_path.map(|s| s.to_string());
    let err = error_msg.map(|s| s.to_string());
    let now = Utc::now().timestamp();

    let _ = db
        .run(move |conn| {
            conn.execute(
                "UPDATE download_jobs
                 SET status = ?2, progress = ?3, speed_bps = ?4,
                     chosen_peer = COALESCE(?5, chosen_peer),
                     chosen_remote_path = COALESCE(?6, chosen_remote_path),
                     error_msg = ?7, updated_at = ?8
                 WHERE id = ?1",
                params![id, st, progress, speed_bps, p, rp, err, now],
            )?;
            Ok(())
        })
        .await;

    let _ = events.send(serde_json::json!({
        "type": "transfer_update",
        "data": {
            "id": job_id,
            "status": status,
            "progress": progress,
            "speed_bps": speed_bps,
            "chosen_peer": peer,
            "error_msg": error_msg
        }
    }));
}

pub async fn load_reputations(db: &Database) -> HashMap<String, PeerReputation> {
    db.run(|conn| {
        let mut map = HashMap::new();
        let mut st = conn.prepare(
            "SELECT username, avg_speed_bps, completed_count, stall_count, fake_count, reject_count, cooldown_until
             FROM peer_reputation",
        )?;
        let rows = st.query_map([], |r| {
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
            map.insert(rep.username.clone(), rep);
        }
        Ok(map)
    })
    .await
    .unwrap_or_default()
}

pub const PEER_COOLDOWN_SECS: i64 = 30 * 60;

async fn record_peer_outcome(
    db: &Database,
    username: &str,
    speed_bps: i64,
    fake: bool,
    stall: bool,
    rejected: bool,
) {
    let user = username.to_string();
    let now = Utc::now().timestamp();
    let cooldown_until = if rejected || fake {
        now + PEER_COOLDOWN_SECS
    } else {
        0
    };
    let success = !fake && !stall && !rejected;
    let _ = db
        .run(move |conn| {
            conn.execute(
                "INSERT INTO peer_reputation (username, avg_speed_bps, completed_count, stall_count, fake_count, reject_count, cooldown_until, last_seen)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
                 ON CONFLICT(username) DO UPDATE SET
                    avg_speed_bps = CASE WHEN excluded.avg_speed_bps > 0 THEN (peer_reputation.avg_speed_bps + excluded.avg_speed_bps)/2 ELSE peer_reputation.avg_speed_bps END,
                    completed_count = peer_reputation.completed_count + excluded.completed_count,
                    stall_count = peer_reputation.stall_count + excluded.stall_count,
                    fake_count = peer_reputation.fake_count + excluded.fake_count,
                    reject_count = peer_reputation.reject_count + excluded.reject_count,
                    cooldown_until = CASE
                        WHEN excluded.completed_count > 0 THEN 0
                        WHEN excluded.cooldown_until > peer_reputation.cooldown_until THEN excluded.cooldown_until
                        ELSE peer_reputation.cooldown_until
                    END,
                    last_seen = excluded.last_seen",
                params![
                    user,
                    speed_bps,
                    if success { 1 } else { 0 },
                    if stall { 1 } else { 0 },
                    if fake { 1 } else { 0 },
                    if rejected { 1 } else { 0 },
                    cooldown_until,
                    now
                ],
            )?;
            Ok(())
        })
        .await;
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TransferPollOutcome {
    InProgress,
    Succeeded,
    Failed,
}

pub fn classify_transfer_state(state: &str) -> TransferPollOutcome {
    let lower = state.to_ascii_lowercase();
    if lower.contains("succeeded") {
        return TransferPollOutcome::Succeeded;
    }
    if lower.contains("errored")
        || lower.contains("rejected")
        || lower.contains("cancelled")
        || lower.contains("canceled")
        || lower.contains("aborted")
        || lower.contains("timedout")
        || lower.contains("failed")
        || (lower.contains("completed") && !lower.contains("succeeded"))
    {
        return TransferPollOutcome::Failed;
    }
    TransferPollOutcome::InProgress
}

async fn save_job_candidates(
    db: &Database,
    job_id: &str,
    candidates: &[RankedCandidate],
    ceiling_label: &str,
) {
    let candidates_json = serde_json::to_string(candidates).ok();
    let ceiling_json = serde_json::to_string(&serde_json::json!({ "label": ceiling_label })).ok();
    let now = Utc::now().timestamp();
    let id = job_id.to_string();
    let _ = db
        .run(move |conn| {
            conn.execute(
                "UPDATE download_jobs SET candidates_json = ?2, quality_ceiling_json = ?3, updated_at = ?4 WHERE id = ?1",
                params![id, candidates_json, ceiling_json, now],
            )?;
            Ok(())
        })
        .await;
}

pub async fn search_candidates_for_job(
    db: &Database,
    cfg: &AppConfig,
    limiter: &SharedSearchLimiter,
    job: &DownloadJob,
    custom_query: Option<&str>,
) -> anyhow::Result<(String, String, Vec<RankedCandidate>)> {
    let client = SlskdClient::with_limiter(cfg.slskd_port, cfg.slskd_api_key.clone(), limiter.clone());
    let reps = load_reputations(db).await;

    let custom = custom_query.map(|s| s.trim()).filter(|s| !s.is_empty());
    let queries: Vec<String> = if let Some(q) = custom {
        let sanitized = sanitize_soulseek_query(q);
        if !sanitized.is_empty() && !sanitized.eq_ignore_ascii_case(q) {
            // Try sanitized first so hostile punctuation like "Pz' First Date" immediately returns results
            vec![sanitized, q.to_string()]
        } else {
            vec![q.to_string()]
        }
    } else {
        build_deduped_search_queries(&job.target_artist, &job.target_album, &job.target_track)
    };

    let mut all_responses: Vec<SlskdSearchResponse> = Vec::new();
    let mut query_used = queries.first().cloned().unwrap_or_default();
    let mut best_rank = None;

    for (idx, q) in queries.into_iter().enumerate() {
        query_used = q.clone();
        // Stage 0 keeps slskd filterResponses=true for focus; broader relaxation stages pass filterResponses=false
        let filter_responses = idx == 0 && custom.is_none();
        if let Ok(resps) = client
            .search_and_wait_opts(&q, Duration::from_secs(15), 15, filter_responses)
            .await
        {
            if custom.is_some() && resps.is_empty() && idx == 0 {
                // Continue to next query if any
            }
            all_responses.extend(resps);
            let ranked = rank_search_responses(
                &all_responses,
                if custom.is_some() {
                    None
                } else {
                    Some(&job.target_artist)
                },
                if custom.is_some() {
                    None
                } else {
                    Some(&job.target_track)
                },
                if custom.is_some() || job.target_album.is_empty() {
                    None
                } else {
                    Some(&job.target_album)
                },
                if custom.is_some() {
                    None
                } else {
                    job.target_duration_ms
                },
                cfg.prefer_hires_24bit,
                cfg.allow_lossy_fallback,
                &reps,
            );
            let strong_count = ranked
                .candidates
                .iter()
                .filter(|c| {
                    if custom.is_some() {
                        !c.is_fallback_match && c.quality_tier <= 2 && !c.peer_on_cooldown
                    } else {
                        is_auto_download_eligible(c, &job.target_artist)
                    }
                })
                .count();
            best_rank = Some(ranked);
            if strong_count >= 5 {
                break;
            }
        }
    }

    let (ceiling_label, mut candidates) = match best_rank {
        Some(r) => (r.swarm_ceiling_label, r.candidates),
        None => ("No matching peers".to_string(), vec![]),
    };

    truncate_candidates_preserving_artist(&mut candidates, 60);

    save_job_candidates(db, &job.id, &candidates, &ceiling_label).await;

    Ok((query_used, ceiling_label, candidates))
}

pub fn is_auto_download_eligible(cand: &RankedCandidate, target_artist: &str) -> bool {
    if target_artist.eq_ignore_ascii_case("Soulseek Direct") {
        return !cand.peer_on_cooldown;
    }
    !cand.is_fallback_match
        && cand.artist_match
        && cand.title_similarity >= 0.60
        && cand.quality_tier <= 2
        && !cand.peer_on_cooldown
}

pub fn filter_auto_download_candidates(
    candidates: &[RankedCandidate],
    target_artist: &str,
) -> Vec<RankedCandidate> {
    candidates
        .iter()
        .filter(|c| is_auto_download_eligible(c, target_artist))
        .cloned()
        .collect()
}

pub fn select_best_album_pack_peers(
    jobs: &[DownloadJob],
    responses: &[SlskdSearchResponse],
    prefer_hires_24bit: bool,
    allow_lossy_fallback: bool,
    reputations: &HashMap<String, PeerReputation>,
) -> (Vec<AlbumPackAssignment>, HashMap<String, (String, Vec<RankedCandidate>)>) {
    let mut per_job_ranked: HashMap<String, (String, Vec<RankedCandidate>)> = HashMap::new();
    // (username, directory) -> job_id -> best candidate in that folder
    struct FolderAcc {
        matched_jobs: HashMap<String, RankedCandidate>,
        worst_tier: u8,
        fake_count: i64,
        has_free_slot: bool,
        queue_length: i64,
        upload_speed_bps: i64,
        ceiling_label: String,
    }
    let mut packs: HashMap<(String, String), FolderAcc> = HashMap::new();

    for job in jobs {
        let ranked = rank_search_responses(
            responses,
            Some(&job.target_artist),
            Some(&job.target_track),
            if job.target_album.is_empty() {
                None
            } else {
                Some(&job.target_album)
            },
            job.target_duration_ms,
            prefer_hires_24bit,
            allow_lossy_fallback,
            reputations,
        );

        for cand in &ranked.candidates {
            if !is_auto_download_eligible(cand, &job.target_artist) {
                continue;
            }
            let key = (cand.username.clone(), cand.directory.clone());
            let entry = packs.entry(key).or_insert_with(|| FolderAcc {
                matched_jobs: HashMap::new(),
                worst_tier: cand.quality_tier,
                fake_count: cand.peer_fake_count,
                has_free_slot: cand.has_free_slot,
                queue_length: cand.queue_length,
                upload_speed_bps: cand.upload_speed_bps,
                ceiling_label: ranked.swarm_ceiling_label.clone(),
            });
            match entry.matched_jobs.get(&job.id) {
                Some(existing) if existing.quality_tier <= cand.quality_tier => {}
                _ => {
                    entry.worst_tier = entry.worst_tier.max(cand.quality_tier);
                    entry.matched_jobs.insert(job.id.clone(), cand.clone());
                }
            }
        }

        let mut cands = ranked.candidates;
        if cands.len() > 30 {
            cands.truncate(30);
        }
        per_job_ranked.insert(job.id.clone(), (ranked.swarm_ceiling_label, cands));
    }

    let mut assignments: Vec<AlbumPackAssignment> = packs
        .into_iter()
        .filter(|(_, acc)| acc.matched_jobs.len() >= 2)
        .map(|((username, directory), acc)| AlbumPackAssignment {
            username,
            directory,
            matched_jobs: acc.matched_jobs,
            quality_tier: acc.worst_tier,
            peer_fake_count: acc.fake_count,
            has_free_slot: acc.has_free_slot,
            queue_length: acc.queue_length,
            upload_speed_bps: acc.upload_speed_bps,
            ceiling_label: acc.ceiling_label,
        })
        .collect();

    assignments.sort_by(|a, b| {
        (a.peer_fake_count > 0)
            .cmp(&(b.peer_fake_count > 0))
            .then_with(|| a.quality_tier.cmp(&b.quality_tier))
            .then_with(|| b.matched_jobs.len().cmp(&a.matched_jobs.len()))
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
    });

    (assignments, per_job_ranked)
}

async fn process_album_batch(
    db: &Database,
    cfg: &AppConfig,
    limiter: &SharedSearchLimiter,
    events: &broadcast::Sender<serde_json::Value>,
    jobs: Vec<DownloadJob>,
    pool: DynamicWorkerPool,
    active_peers: ActivePeers,
) -> anyhow::Result<()> {
    let client = SlskdClient::with_limiter(cfg.slskd_port, cfg.slskd_api_key.clone(), limiter.clone());
    let reps = load_reputations(db).await;

    for j in &jobs {
        update_job_status(db, events, &j.id, "searching", 0.0, 0, None, None, None).await;
    }

    let artist = &jobs[0].target_artist;
    let album = &jobs[0].target_album;
    let queries = build_album_pack_queries(artist, album);

    let mut all_responses: Vec<SlskdSearchResponse> = Vec::new();
    for (q, filter_responses) in queries {
        if let Ok(resps) = client
            .search_and_wait_opts(&q, Duration::from_secs(15), 20, filter_responses)
            .await
        {
            all_responses.extend(resps);
            let (packs, _) = select_best_album_pack_peers(
                &jobs,
                &all_responses,
                cfg.prefer_hires_24bit,
                cfg.allow_lossy_fallback && jobs.iter().all(|j| j.replace_local_track_id.is_none()),
                &reps,
            );
            if let Some(best) = packs.first() {
                let coverage_ok = best.matched_jobs.len() * 5 >= jobs.len() * 4;
                if best.peer_fake_count == 0
                    && best.quality_tier <= 1
                    && best.has_free_slot
                    && coverage_ok
                {
                    break;
                }
            }
        }
    }

    let (packs, mut per_job_ranked) = select_best_album_pack_peers(
        &jobs,
        &all_responses,
        cfg.prefer_hires_24bit,
        cfg.allow_lossy_fallback && jobs.iter().all(|j| j.replace_local_track_id.is_none()),
        &reps,
    );

    let best_pack = packs.into_iter().next();
    let bad_pack_peers: Arc<Mutex<HashSet<String>>> = Arc::new(Mutex::new(HashSet::new()));
    let mut handles = Vec::with_capacity(jobs.len());

    for job in jobs {
        let mut cands = Vec::new();
        let mut ceiling_label = "No matching peers".to_string();

        if let Some((lbl, list)) = per_job_ranked.remove(&job.id) {
            ceiling_label = lbl;
            cands = list;
        }

        if let Some(pack) = &best_pack {
            let bad = bad_pack_peers.lock().await;
            if !bad.contains(&pack.username) {
                if let Some(pack_cand) = pack.matched_jobs.get(&job.id) {
                    cands.retain(|c| !(c.username == pack_cand.username && c.filename == pack_cand.filename));
                    cands.insert(0, pack_cand.clone());
                }
            }
        }

        truncate_candidates_preserving_artist(&mut cands, 60);

        let permit = pool.acquire().await;
        let db_j = db.clone();
        let cfg_j = cfg.clone();
        let lim_j = limiter.clone();
        let ev_j = events.clone();
        let cl_j = client.clone();
        let bad_j = bad_pack_peers.clone();
        let ap_j = active_peers.clone();

        handles.push(tokio::spawn(async move {
            let _permit = permit;
            let jid = job.id.clone();
            let res: anyhow::Result<()> = async {
                if !cands.is_empty() {
                    save_job_candidates(&db_j, &job.id, &cands, &ceiling_label).await;
                    let mut strong = filter_auto_download_candidates(&cands, &job.target_artist);
                    {
                        let bad = bad_j.lock().await;
                        strong.retain(|c| !bad.contains(&c.username));
                    }
                    if !strong.is_empty() {
                        let failed_peer = execute_job_with_candidates(
                            &db_j, &cfg_j, &ev_j, &cl_j, &job, strong, false, &ap_j,
                        )
                        .await?;
                        if let Some(fp) = failed_peer {
                            bad_j.lock().await.insert(fp);
                        }
                        return Ok(());
                    }
                }
                process_single_job(&db_j, &cfg_j, &lim_j, &ev_j, job, &ap_j).await
            }
            .await;

            if let Err(e) = res {
                let msg = format!("Album track error: {}", e);
                tracing::error!("Job {} failed: {}", jid, msg);
                mark_non_terminal_jobs_failed(&db_j, &ev_j, &[jid], &msg).await;
            }
        }));
    }

    for h in handles {
        let _ = h.await;
    }

    Ok(())
}

async fn process_single_job(
    db: &Database,
    cfg: &AppConfig,
    limiter: &SharedSearchLimiter,
    events: &broadcast::Sender<serde_json::Value>,
    job: DownloadJob,
    active_peers: &ActivePeers,
) -> anyhow::Result<()> {
    let client = SlskdClient::with_limiter(cfg.slskd_port, cfg.slskd_api_key.clone(), limiter.clone());

    let saved_candidates: Vec<RankedCandidate> = job
        .candidates_json
        .as_deref()
        .and_then(|s| serde_json::from_str::<Vec<RankedCandidate>>(s).ok())
        .unwrap_or_default();

    let explicit_pick = job.explicit_pick;
    let mut candidates: Vec<RankedCandidate> = if let (Some(p), Some(rp)) =
        (job.chosen_peer.as_deref(), job.chosen_remote_path.as_deref())
    {
        let mut picked_first: Vec<RankedCandidate> = if let Some(found) = saved_candidates
            .iter()
            .find(|c| c.username == p && c.filename == rp)
            .cloned()
        {
            vec![found]
        } else {
            vec![RankedCandidate {
                username: p.to_string(),
                filename: rp.to_string(),
                directory: String::new(),
                size: 0,
                codec: rp.rsplit('.').next().unwrap_or("flac").to_ascii_lowercase(),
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
            }]
        };
        if !explicit_pick {
            // Keep remaining auto-downloadable candidates alive behind Next Peer so failover works
            for c in &saved_candidates {
                if !(c.username == p && c.filename == rp)
                    && is_auto_download_eligible(c, &job.target_artist)
                {
                    picked_first.push(c.clone());
                }
            }
        }
        picked_first
    } else {
        vec![]
    };

    if candidates.is_empty() {
        update_job_status(db, events, &job.id, "searching", 0.0, 0, None, None, None).await;
        let allow_lossy = cfg.allow_lossy_fallback && job.replace_local_track_id.is_none();
        let effective_cfg = AppConfig {
            allow_lossy_fallback: allow_lossy,
            ..cfg.clone()
        };
        let (_q, _ceil, found) =
            search_candidates_for_job(db, &effective_cfg, limiter, &job, None).await?;
        candidates = found;

        if cfg.manual_source_selection && !candidates.is_empty() {
            update_job_status(
                db,
                events,
                &job.id,
                "awaiting_selection",
                0.0,
                0,
                None,
                None,
                None,
            )
            .await;
            return Ok(());
        }
    }

    if candidates.is_empty() {
        update_job_status(
            db,
            events,
            &job.id,
            "failed",
            0.0,
            0,
            None,
            None,
            Some("No matching Soulseek peers found — try Pick Source with a shorter query"),
        )
        .await;
        return Ok(());
    }

    let exec_candidates = if explicit_pick {
        candidates
    } else {
        let strong = filter_auto_download_candidates(&candidates, &job.target_artist);
        if strong.is_empty() {
            update_job_status(
                db,
                events,
                &job.id,
                "awaiting_selection",
                0.0,
                0,
                None,
                None,
                Some("No verified artist match found — use Pick Source to inspect candidates"),
            )
            .await;
            return Ok(());
        }
        strong
    };

    let _ = execute_job_with_candidates(
        db,
        cfg,
        events,
        &client,
        &job,
        exec_candidates,
        explicit_pick,
        active_peers,
    )
    .await?;
    Ok(())
}

enum CandidateAttemptOutcome {
    Continue,
    Break,
    Return(Option<String>),
}

/// Executes candidate failover + transfer + DSP forensics + import.
/// Returns `Ok(Some(first_failed_peer))` if candidate[0] failed/was fake (so album pack can drop it).
async fn execute_job_with_candidates(
    db: &Database,
    cfg: &AppConfig,
    events: &broadcast::Sender<serde_json::Value>,
    client: &SlskdClient,
    job: &DownloadJob,
    candidates: Vec<RankedCandidate>,
    explicit_pick: bool,
    active_peers: &ActivePeers,
) -> anyhow::Result<Option<String>> {
    let mut candidates = if explicit_pick {
        candidates
    } else {
        filter_auto_download_candidates(&candidates, &job.target_artist)
    };
    if !explicit_pick && job.replace_local_track_id.is_some() {
        // Lossy upgrade hunt strictly requires verified lossless replacements
        candidates.retain(|c| !c.is_lossy);
    }
    if !explicit_pick && cfg.min_peer_speed_kbps > 0 {
        filter_by_min_peer_speed(&mut candidates, cfg.min_peer_speed_kbps);
    }
    if candidates.is_empty() {
        update_job_status(
            db,
            events,
            &job.id,
            "awaiting_selection",
            0.0,
            0,
            None,
            None,
            Some(if job.replace_local_track_id.is_some() {
                "No lossless upgrade candidate found — use Pick Source"
            } else {
                "No verified artist match found — use Pick Source to inspect candidates"
            }),
        )
        .await;
        return Ok(None);
    }

    if !explicit_pick {
        let busy = active_peers.lock().await.clone();
        prefer_non_busy_peers(&mut candidates, &busy);
    }

    let max_tries = if explicit_pick { 1 } else { candidates.len().min(10) };
    let mut last_error: Option<String> = None;
    let mut first_cand_failed_peer: Option<String> = None;
    let mut cutoff_19_8_peers: HashSet<String> = HashSet::new();
    let mut deferred_19_8_suspect: Option<(RankedCandidate, PathBuf, ForensicsReport, Option<String>)> =
        None;

    for idx in 0..max_tries {
        let cand = candidates[idx].clone();
        let has_more_candidates = idx + 1 < max_tries;
        let has_later_free_slot = candidates[idx + 1..max_tries]
            .iter()
            .any(|c| c.has_free_slot && c.quality_tier <= 2);

        {
            active_peers.lock().await.insert(cand.username.clone());
        }

        let attempt_res: anyhow::Result<CandidateAttemptOutcome> = async {

        update_job_status(
            db,
            events,
            &job.id,
            "downloading",
            0.0,
            0,
            Some(&cand.username),
            Some(&cand.filename),
            None,
        )
        .await;

        if let Err(e) = client
            .enqueue_download(&cand.username, &cand.filename, cand.size)
            .await
        {
            if idx == 0 {
                first_cand_failed_peer = Some(cand.username.clone());
            }
            let msg = format!("Peer {} rejected: {}", cand.username, e);
            last_error = Some(msg.clone());
            record_peer_outcome(db, &cand.username, 0, false, false, true).await;
            update_job_status(
                db,
                events,
                &job.id,
                if explicit_pick || !has_more_candidates {
                    "failed"
                } else {
                    "searching"
                },
                0.0,
                0,
                Some(&cand.username),
                Some(&cand.filename),
                Some(&msg),
            )
            .await;
            return Ok(CandidateAttemptOutcome::Continue);
        }

        let started = Instant::now();
        let mut last_progress_time = Instant::now();
        let mut low_speed_since: Option<Instant> = None;
        let mut last_bytes = 0i64;
        let mut completed_ok = false;

        loop {
            tokio::time::sleep(Duration::from_millis(1500)).await;

            // Abort immediately if user clicked Pick Source, Next Peer, or Cancel
            let job_id_chk = job.id.clone();
            let current_db_state: Option<(String, Option<String>, Option<String>)> = db
                .run(move |conn| {
                    let row = conn.query_row(
                        "SELECT status, chosen_peer, chosen_remote_path FROM download_jobs WHERE id = ?1",
                        params![job_id_chk],
                        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                    );
                    Ok(row.ok())
                })
                .await
                .unwrap_or(None);

            let still_mine = match current_db_state {
                Some((st, cp, crp)) => {
                    st == "downloading"
                        && cp.as_deref() == Some(cand.username.as_str())
                        && crp.as_deref() == Some(cand.filename.as_str())
                }
                None => false,
            };

            let list = client.get_downloads().await.unwrap_or_default();
            let mut matched_file = None;
            for u in list {
                if u.username == cand.username {
                    for d in u.directories {
                        for f in d.files {
                            if f.filename == cand.filename {
                                matched_file = Some(f);
                                break;
                            }
                        }
                    }
                }
            }

            if !still_mine {
                if let Some(tf) = matched_file {
                    client.cancel_download(&cand.username, &tf.id).await;
                }
                return Ok(CandidateAttemptOutcome::Return(first_cand_failed_peer.clone()));
            }

            let Some(tf) = matched_file else {
                if started.elapsed() > Duration::from_secs(30) {
                    if idx == 0 {
                        first_cand_failed_peer = Some(cand.username.clone());
                    }
                    let msg = format!("Peer {} transfer disappeared / timed out", cand.username);
                    last_error = Some(msg.clone());
                    record_peer_outcome(db, &cand.username, 0, false, false, true).await;
                    if has_more_candidates && !explicit_pick {
                        update_job_status(
                            db,
                            events,
                            &job.id,
                            "searching",
                            0.0,
                            0,
                            Some(&cand.username),
                            Some(&cand.filename),
                            Some(&msg),
                        )
                        .await;
                    }
                    break;
                }
                continue;
            };
            let transfer_id = tf.id.clone();

            let st_lower = tf.state.to_ascii_lowercase();
            let speed = tf.average_speed as i64;
            update_job_status(
                db,
                events,
                &job.id,
                "downloading",
                tf.percent_complete,
                speed,
                Some(&cand.username),
                Some(&cand.filename),
                None,
            )
            .await;

            match classify_transfer_state(&tf.state) {
                TransferPollOutcome::Succeeded => {
                    completed_ok = true;
                    break;
                }
                TransferPollOutcome::Failed => {
                    if idx == 0 {
                        first_cand_failed_peer = Some(cand.username.clone());
                    }
                    let msg = format!("Peer {} failed ({})", cand.username, tf.state);
                    last_error = Some(msg.clone());
                    record_peer_outcome(db, &cand.username, 0, false, false, true).await;
                    if has_more_candidates && !explicit_pick {
                        update_job_status(
                            db,
                            events,
                            &job.id,
                            "searching",
                            0.0,
                            0,
                            Some(&cand.username),
                            Some(&cand.filename),
                            Some(&msg),
                        )
                        .await;
                    }
                    break;
                }
                TransferPollOutcome::InProgress => {}
            }

            if tf.bytes_transferred > last_bytes {
                last_bytes = tf.bytes_transferred;
                last_progress_time = Instant::now();
            }

            let is_queued = st_lower.contains("queued");
            if !is_queued && tf.bytes_transferred > 0 {
                if speed < 20_480 {
                    low_speed_since.get_or_insert_with(Instant::now);
                } else {
                    low_speed_since = None;
                }
            } else {
                low_speed_since = None;
            }

            let queued_too_long_vs_free =
                is_queued && has_later_free_slot && started.elapsed() > Duration::from_secs(45);
            let queued_timeout = is_queued && started.elapsed() > Duration::from_secs(90);
            let handshake_timeout = !is_queued
                && tf.bytes_transferred == 0
                && started.elapsed() > Duration::from_secs(45);
            let too_slow = low_speed_since
                .map(|t| t.elapsed() > Duration::from_secs(30))
                .unwrap_or(false);
            let stalled_bytes =
                tf.bytes_transferred > 0 && last_progress_time.elapsed() > Duration::from_secs(30);

            if queued_too_long_vs_free
                || queued_timeout
                || handshake_timeout
                || too_slow
                || stalled_bytes
            {
                if idx == 0 {
                    first_cand_failed_peer = Some(cand.username.clone());
                }
                let reason = if queued_too_long_vs_free || queued_timeout {
                    format!("Peer {} queued too long — switching peer", cand.username)
                } else if handshake_timeout {
                    format!("Peer {} stuck at 0 bytes (no data) — switching peer", cand.username)
                } else if too_slow {
                    format!("Peer {} too slow (<20 KB/s) — switching peer", cand.username)
                } else {
                    format!("Peer {} stalled — switching peer", cand.username)
                };
                last_error = Some(reason.clone());
                client.cancel_download(&cand.username, &transfer_id).await;
                record_peer_outcome(db, &cand.username, speed, false, true, false).await;
                if has_more_candidates && !explicit_pick {
                    update_job_status(
                        db,
                        events,
                        &job.id,
                        "searching",
                        0.0,
                        0,
                        Some(&cand.username),
                        Some(&cand.filename),
                        Some(&reason),
                    )
                    .await;
                }
                break;
            }
        }

        if !completed_ok {
            return Ok(CandidateAttemptOutcome::Continue);
        }

        let staging_root = slskd_staging_complete_dir();
        let legacy_root = incoming_dir(Path::new(&cfg.library_path)).join("slskd");
        let local_dl_path = locate_downloaded_file(&staging_root, &cand.filename, cand.size)
            .or_else(|| locate_downloaded_file(&legacy_root, &cand.filename, cand.size));
        let Some(local_dl_path) = local_dl_path else {
            if idx == 0 {
                first_cand_failed_peer = Some(cand.username.clone());
            }
            last_error = Some(format!("Downloaded file from {} missing on disk", cand.username));
            record_peer_outcome(db, &cand.username, 0, false, true, false).await;
            return Ok(CandidateAttemptOutcome::Continue);
        };

        update_job_status(
            db,
            events,
            &job.id,
            "verifying",
            100.0,
            0,
            Some(&cand.username),
            Some(&cand.filename),
            None,
        )
        .await;

        let path_for_dsp = local_dl_path.clone();
        let report_res = tokio::time::timeout(
            Duration::from_secs(20),
            tokio::task::spawn_blocking(move || audit_audio_file(&path_for_dsp)),
        )
        .await;
        let mut report = match report_res {
            Ok(Ok(Ok(rep))) => rep,
            Err(_elapsed) => {
                let reason = format!(
                    "DSP verification timed out after 20s for {} ({}) — switching peer",
                    cand.username, cand.codec
                );
                tracing::warn!("{}", reason);
                let _ = std::fs::remove_file(&local_dl_path);
                if idx == 0 {
                    first_cand_failed_peer = Some(cand.username.clone());
                }
                last_error = Some(reason.clone());
                record_peer_outcome(db, &cand.username, 0, false, true, false).await;
                if has_more_candidates && !explicit_pick {
                    update_job_status(
                        db,
                        events,
                        &job.id,
                        "searching",
                        0.0,
                        0,
                        Some(&cand.username),
                        Some(&cand.filename),
                        Some(&reason),
                    )
                    .await;
                }
                return Ok(CandidateAttemptOutcome::Continue);
            }
            Ok(Ok(Err(e))) => {
                let reason = format!("Unsupported/corrupt audio decode ({}): {}", cand.codec, e);
                tracing::warn!("DSP audit failed for {} ({}): {}", cand.username, cand.filename, reason);
                let _ = std::fs::remove_file(&local_dl_path);
                if idx == 0 {
                    first_cand_failed_peer = Some(cand.username.clone());
                }
                last_error = Some(reason.clone());
                record_peer_outcome(db, &cand.username, 0, false, false, true).await;
                if has_more_candidates && !explicit_pick {
                    update_job_status(
                        db,
                        events,
                        &job.id,
                        "searching",
                        0.0,
                        0,
                        Some(&cand.username),
                        Some(&cand.filename),
                        Some(&reason),
                    )
                    .await;
                }
                return Ok(CandidateAttemptOutcome::Continue);
            }
            Ok(Err(e)) => {
                let reason = format!("DSP worker error: {}", e);
                let _ = std::fs::remove_file(&local_dl_path);
                last_error = Some(reason);
                return Ok(CandidateAttemptOutcome::Continue);
            }
        };
        // Enforce lossless replacement for lossy-upgrade hunt jobs
        if job.replace_local_track_id.is_some()
            && !matches!(
                report.codec.to_ascii_lowercase().as_str(),
                "flac" | "wav" | "alac" | "aiff"
            )
        {
            let _ = std::fs::remove_file(&local_dl_path);
            let reason = format!(
                "Lossy upgrade requires lossless audio (got {}) — switching peer",
                report.codec.to_uppercase()
            );
            last_error = Some(reason.clone());
            record_peer_outcome(db, &cand.username, 0, true, false, false).await;
            return Ok(CandidateAttemptOutcome::Continue);
        }

        if is_19_8khz_suspect_flac(&report) {
            cutoff_19_8_peers.insert(cand.username.clone());
            if !explicit_pick {
                apply_smart_19_8_policy(&mut report, &cfg.forensics_mode, cutoff_19_8_peers.len());
            }
        }

        let report_json = serde_json::to_string(&report).ok();

        db.run({
            let id = job.id.clone();
            let rj = report_json.clone();
            let sp = local_dl_path.to_string_lossy().to_string();
            move |conn| {
                conn.execute(
                    "UPDATE download_jobs SET forensics_json = ?2, staging_path = ?3 WHERE id = ?1",
                    params![id, rj, sp],
                )?;
                Ok(())
            }
        })
        .await?;

        match report.verdict {
            VerdictKind::Fail => {
                if idx == 0 {
                    first_cand_failed_peer = Some(cand.username.clone());
                }
                let _ = std::fs::remove_file(&local_dl_path);
                last_error = report.reason.clone();
                record_peer_outcome(db, &cand.username, 0, true, false, false).await;
                update_job_status(
                    db,
                    events,
                    &job.id,
                    "searching",
                    0.0,
                    0,
                    Some(&cand.username),
                    Some(&cand.filename),
                    report.reason.as_deref(),
                )
                .await;
                return Ok(CandidateAttemptOutcome::Continue);
            }
            VerdictKind::Suspect => {
                if should_defer_19_8_suspect_for_consensus(
                    &report,
                    &cfg.forensics_mode,
                    explicit_pick,
                    has_more_candidates,
                    cutoff_19_8_peers.len(),
                ) {
                    if deferred_19_8_suspect.is_none() {
                        deferred_19_8_suspect = Some((
                            cand.clone(),
                            local_dl_path.clone(),
                            report.clone(),
                            report_json.clone(),
                        ));
                    }
                    update_job_status(
                        db,
                        events,
                        &job.id,
                        "searching",
                        0.0,
                        0,
                        Some(&cand.username),
                        Some(&cand.filename),
                        Some("19.8 kHz cutoff (no MD5) — verifying against a 2nd peer"),
                    )
                    .await;
                    return Ok(CandidateAttemptOutcome::Continue);
                }
                if let Some((_, prev_path, _, _)) = deferred_19_8_suspect.take() {
                    if prev_path != local_dl_path {
                        let _ = std::fs::remove_file(prev_path);
                    }
                }
                update_job_status(
                    db,
                    events,
                    &job.id,
                    "needs_review",
                    100.0,
                    0,
                    Some(&cand.username),
                    Some(&cand.filename),
                    report.reason.as_deref(),
                )
                .await;
                return Ok(CandidateAttemptOutcome::Return(first_cand_failed_peer.clone()));
            }
            VerdictKind::Pass => {
                if let Some((_, prev_path, _, _)) = deferred_19_8_suspect.take() {
                    if prev_path != local_dl_path {
                        let _ = std::fs::remove_file(prev_path);
                    }
                }
            }
        }

        // Post-download embedded tag identity gate (before tag_and_import_file overwrites tags)
        if !explicit_pick {
            let id_path = local_dl_path.clone();
            let embedded =
                tokio::task::spawn_blocking(move || read_embedded_identity(&id_path)).await?;
            if let IdentityVerdict::Mismatch(reason) = verify_embedded_identity(
                &embedded,
                &job.target_artist,
                &job.target_track,
                job.target_isrc.as_deref(),
            ) {
                tracing::warn!(
                    "{} (peer={}, remote={})",
                    reason,
                    cand.username,
                    cand.filename
                );
                let _ = std::fs::remove_file(&local_dl_path);
                if idx == 0 {
                    first_cand_failed_peer = Some(cand.username.clone());
                }
                last_error = Some(reason.clone());
                if has_more_candidates {
                    update_job_status(
                        db,
                        events,
                        &job.id,
                        "searching",
                        0.0,
                        0,
                        Some(&cand.username),
                        Some(&cand.filename),
                        Some(&reason),
                    )
                    .await;
                }
                return Ok(CandidateAttemptOutcome::Continue);
            }
        }

        update_job_status(
            db,
            events,
            &job.id,
            "importing",
            100.0,
            0,
            Some(&cand.username),
            Some(&cand.filename),
            None,
        )
        .await;

        let imported_dest = match tag_and_import_file(
            cfg,
            db,
            &local_dl_path,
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
        .await
        {
            Ok(p) => p,
            Err(e) => {
                let reason = format!("Import failed: {}", e);
                last_error = Some(reason.clone());
                if has_more_candidates && !explicit_pick {
                    return Ok(CandidateAttemptOutcome::Continue);
                }
                return Ok(CandidateAttemptOutcome::Break);
            }
        };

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
        let _ = db
            .run({
                let jid = job.id.clone();
                let ip = imported_path_str.clone();
                let sp = cand.username.clone();
                let srp = cand.filename.clone();
                let art = job.target_artist.clone();
                let alb = job.target_album.clone();
                let trk = job.target_track.clone();
                let now = Utc::now().timestamp();
                move |conn| {
                    conn.execute(
                        "UPDATE download_jobs SET imported_path = ?2, updated_at = ?3 WHERE id = ?1",
                        params![jid, ip, now],
                    )?;
                    conn.execute(
                        "INSERT INTO import_history (job_id, imported_path, source_peer, source_remote_path, target_artist, target_album, target_track, imported_at)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                        params![jid, ip, sp, srp, art, alb, trk, now],
                    )?;
                    Ok(())
                }
            })
            .await;

        record_peer_outcome(db, &cand.username, cand.upload_speed_bps, false, false, false).await;
        update_job_status(
            db,
            events,
            &job.id,
            "completed",
            100.0,
            0,
            Some(&cand.username),
            Some(&cand.filename),
            None,
        )
        .await;
        let audit_override = Some((
            report.recommended_quality_tier().to_string(),
            report_json.clone(),
        ));
        if upsert_single_local_file(
            db.clone(),
            cfg.clone(),
            imported_dest,
            job.replace_local_track_id,
            audit_override,
            events.clone(),
        )
        .await
        .ok()
        .flatten()
        .is_none()
        {
            let _ = scan_library(db.clone(), cfg.clone(), events.clone()).await;
        }
        remove_imported_track_from_missing_cache(
            db,
            job.catalog_track_id.as_deref(),
            job.catalog_album_id.as_deref(),
            &job.target_artist,
            &job.target_album,
            &job.target_track,
        )
        .await;
        let _ = events.send(serde_json::json!({ "type": "import_complete", "data": { "id": job.id } }));
        Ok(CandidateAttemptOutcome::Return(first_cand_failed_peer.clone()))
        }
        .await;

        {
            active_peers.lock().await.remove(&cand.username);
        }

        match attempt_res? {
            CandidateAttemptOutcome::Continue => continue,
            CandidateAttemptOutcome::Break => break,
            CandidateAttemptOutcome::Return(res) => return Ok(res),
        }
    }

    if let Some((s_cand, s_path, s_report, s_json)) = deferred_19_8_suspect {
        let _ = db
            .run({
                let id = job.id.clone();
                let rj = s_json;
                let sp = s_path.to_string_lossy().to_string();
                move |conn| {
                    conn.execute(
                        "UPDATE download_jobs SET forensics_json = ?2, staging_path = ?3 WHERE id = ?1",
                        params![id, rj, sp],
                    )?;
                    Ok(())
                }
            })
            .await;
        update_job_status(
            db,
            events,
            &job.id,
            "needs_review",
            100.0,
            0,
            Some(&s_cand.username),
            Some(&s_cand.filename),
            s_report.reason.as_deref(),
        )
        .await;
        return Ok(first_cand_failed_peer);
    }

    update_job_status(
        db,
        events,
        &job.id,
        "failed",
        0.0,
        0,
        None,
        None,
        Some(
            last_error
                .as_deref()
                .unwrap_or("All candidate peers failed transfer or DSP forensics"),
        ),
    )
    .await;
    Ok(first_cand_failed_peer)
}

fn locate_downloaded_file(dl_root: &Path, remote_path: &str, expected_size: i64) -> Option<PathBuf> {
    let mut parts = remote_path.rsplit(['\\', '/']);
    let fname = parts.next()?;
    let remote_parent = parts.next().filter(|s| !s.is_empty());

    let mut best: Option<(bool, bool, Option<std::time::SystemTime>, PathBuf)> = None;
    for entry in walkdir::WalkDir::new(dl_root).into_iter().flatten() {
        if !entry.file_type().is_file() {
            continue;
        }
        if !entry.file_name().to_string_lossy().eq_ignore_ascii_case(fname) {
            continue;
        }
        let path = entry.into_path();
        let parent_match = remote_parent
            .and_then(|rp| {
                path.parent()
                    .and_then(|p| p.file_name())
                    .map(|n| n.to_string_lossy().eq_ignore_ascii_case(rp))
            })
            .unwrap_or(false);
        let meta = std::fs::metadata(&path).ok();
        let size_match = expected_size > 0
            && meta
                .as_ref()
                .map(|m| m.len() == expected_size as u64)
                .unwrap_or(false);
        let mtime = meta.and_then(|m| m.modified().ok());

        let is_better = match &best {
            None => true,
            Some((bp, bs, bm, _)) => (parent_match, size_match, mtime) > (*bp, *bs, *bm),
        };
        if is_better {
            best = Some((parent_match, size_match, mtime, path));
        }
    }
    best.map(|(_, _, _, p)| p)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::soulseek::client::SlskdFileEntry;

    fn mk_job(id: &str, track: &str, dur_sec: i64) -> DownloadJob {
        DownloadJob {
            id: id.to_string(),
            target_artist: "Childish Gambino".to_string(),
            target_album: "Awaken, My Love!".to_string(),
            target_track: track.to_string(),
            target_track_number: Some(1),
            target_disc_number: Some(1),
            target_duration_ms: Some(dur_sec * 1000),
            target_isrc: None,
            catalog_album_id: None,
            catalog_track_id: None,
            cover_url: None,
            replace_local_track_id: None,
            quality_ceiling_json: None,
            status: "queued".to_string(),
            progress: 0.0,
            speed_bps: 0,
            chosen_peer: None,
            chosen_remote_path: None,
            staging_path: None,
            forensics_json: None,
            candidates_json: None,
            attempts: 0,
            error_msg: None,
            imported_path: None,
            explicit_pick: false,
            created_at: 0,
            updated_at: 0,
        }
    }

    #[test]
    fn whole_album_single_peer_grouping_prefers_fastest_complete_pack_peer() {
        let jobs = vec![
            mk_job("j1", "Me and Your Mama", 379),
            mk_job("j2", "Have Some Love", 158),
            mk_job("j3", "Redbone", 326),
        ];

        let responses = vec![
            // Peer holding only 1 track very fast
            SlskdSearchResponse {
                username: "single_track_fast".to_string(),
                has_free_upload_slot: true,
                queue_length: 0,
                upload_speed: 25_000_000,
                files: vec![SlskdFileEntry {
                    filename: "Music\\Childish Gambino\\Awaken, My Love!\\01 - Me and Your Mama.flac".to_string(),
                    size: 40_000_000,
                    bit_rate: None,
                    bit_depth: Some(24),
                    sample_rate: Some(96000),
                    length: Some(379),
                    extension: Some("flac".to_string()),
                    is_locked: false,
                }],
                locked_files: vec![],
            },
            // Complete pack peer with slower speed than single_track_fast, queued behind pack_fast_free
            SlskdSearchResponse {
                username: "pack_slow".to_string(),
                has_free_upload_slot: true,
                queue_length: 0,
                upload_speed: 1_500_000,
                files: vec![
                    SlskdFileEntry {
                        filename: "Music\\Childish Gambino\\Awaken, My Love!\\01 - Me and Your Mama.flac".to_string(),
                        size: 40_000_000,
                        bit_rate: None,
                        bit_depth: Some(24),
                        sample_rate: Some(96000),
                        length: Some(379),
                        extension: Some("flac".to_string()),
                        is_locked: false,
                    },
                    SlskdFileEntry {
                        filename: "Music\\Childish Gambino\\Awaken, My Love!\\02 - Have Some Love.flac".to_string(),
                        size: 20_000_000,
                        bit_rate: None,
                        bit_depth: Some(24),
                        sample_rate: Some(96000),
                        length: Some(158),
                        extension: Some("flac".to_string()),
                        is_locked: false,
                    },
                    SlskdFileEntry {
                        filename: "Music\\Childish Gambino\\Awaken, My Love!\\06 - Redbone.flac".to_string(),
                        size: 35_000_000,
                        bit_rate: None,
                        bit_depth: Some(24),
                        sample_rate: Some(96000),
                        length: Some(326),
                        extension: Some("flac".to_string()),
                        is_locked: false,
                    },
                ],
                locked_files: vec![],
            },
            // Fastest clean free-slot complete pack peer
            SlskdSearchResponse {
                username: "pack_fast_free".to_string(),
                has_free_upload_slot: true,
                queue_length: 0,
                upload_speed: 13_500_000,
                files: vec![
                    SlskdFileEntry {
                        filename: "Lossless\\Childish Gambino\\Awaken, My Love!\\01 - Me and Your Mama.flac".to_string(),
                        size: 40_000_000,
                        bit_rate: None,
                        bit_depth: Some(24),
                        sample_rate: Some(96000),
                        length: Some(379),
                        extension: Some("flac".to_string()),
                        is_locked: false,
                    },
                    SlskdFileEntry {
                        filename: "Lossless\\Childish Gambino\\Awaken, My Love!\\02 - Have Some Love.flac".to_string(),
                        size: 20_000_000,
                        bit_rate: None,
                        bit_depth: Some(24),
                        sample_rate: Some(96000),
                        length: Some(158),
                        extension: Some("flac".to_string()),
                        is_locked: false,
                    },
                    SlskdFileEntry {
                        filename: "Lossless\\Childish Gambino\\Awaken, My Love!\\06 - Redbone.flac".to_string(),
                        size: 35_000_000,
                        bit_rate: None,
                        bit_depth: Some(24),
                        sample_rate: Some(96000),
                        length: Some(326),
                        extension: Some("flac".to_string()),
                        is_locked: false,
                    },
                ],
                locked_files: vec![],
            },
        ];

        let (packs, per_job) = select_best_album_pack_peers(&jobs, &responses, true, true, &HashMap::new());
        assert_eq!(packs.len(), 2);
        assert_eq!(packs[0].username, "pack_fast_free");
        assert_eq!(packs[0].matched_jobs.len(), 3);
        assert_eq!(packs[0].quality_tier, 0);
        assert!(per_job.contains_key("j2"));
    }

    #[test]
    fn auto_download_filter_blocks_pz_wrong_song_fallbacks() {
        let pz_intercontinental = DownloadJob {
            target_artist: "Pz'".to_string(),
            target_album: "Intercontinental".to_string(),
            ..mk_job("pz-intercontinental", "Intercontinental", 180)
        };
        let pz_first_date = DownloadJob {
            target_artist: "Pz'".to_string(),
            target_album: "First Date".to_string(),
            ..mk_job("pz-first-date", "First Date", 171)
        };

        let responses = vec![
            SlskdSearchResponse {
                username: "luxury_peer".to_string(),
                has_free_upload_slot: true,
                queue_length: 0,
                upload_speed: 6_000_000,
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
            },
            SlskdSearchResponse {
                username: "blink_peer".to_string(),
                has_free_upload_slot: true,
                queue_length: 0,
                upload_speed: 12_000_000,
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
        ];

        for job in [&pz_intercontinental, &pz_first_date] {
            let ranked = rank_search_responses(
                &responses,
                Some(&job.target_artist),
                Some(&job.target_track),
                Some(&job.target_album),
                job.target_duration_ms,
                true,
                true,
                &HashMap::new(),
            );
            assert!(
                !ranked.candidates.is_empty(),
                "candidates should still be retained for manual Pick Source"
            );
            let auto_eligible = filter_auto_download_candidates(&ranked.candidates, &job.target_artist);
            assert!(
                auto_eligible.is_empty(),
                "wrong-artist/wrong-song candidate must NEVER be auto-downloaded for {}",
                job.target_track
            );
        }

        let (packs, _) = select_best_album_pack_peers(
            &[pz_intercontinental, pz_first_date],
            &responses,
            true,
            true,
            &HashMap::new(),
        );
        assert!(packs.is_empty());
    }

    #[test]
    fn terminal_transfer_state_catches_completed_aborted_and_skips_cooled_down_peers() {
        assert_eq!(classify_transfer_state("Completed, Succeeded"), TransferPollOutcome::Succeeded);
        assert_eq!(classify_transfer_state("Completed, Aborted"), TransferPollOutcome::Failed);
        assert_eq!(classify_transfer_state("Completed, Rejected"), TransferPollOutcome::Failed);
        assert_eq!(classify_transfer_state("Completed, Errored"), TransferPollOutcome::Failed);
        assert_eq!(classify_transfer_state("Aborted"), TransferPollOutcome::Failed);
        assert_eq!(classify_transfer_state("InProgress"), TransferPollOutcome::InProgress);
        assert_eq!(classify_transfer_state("Queued, Remotely"), TransferPollOutcome::InProgress);

        let cooled_cand = RankedCandidate {
            username: "paradox1977".to_string(),
            filename: "Music\\Childish Gambino\\01 - Have Some Love.flac".to_string(),
            directory: "Music\\Childish Gambino".to_string(),
            size: 20_000_000,
            codec: "flac".to_string(),
            bit_depth: Some(16),
            sample_rate: Some(44100),
            bitrate_kbps: None,
            duration_sec: Some(158),
            has_free_slot: true,
            queue_length: 0,
            upload_speed_bps: 10_000_000,
            score: 1000.0,
            is_outlier_suspect: false,
            is_lossy: false,
            title_similarity: 1.0,
            duration_diff_sec: Some(0),
            is_fallback_match: false,
            quality_tier: 0,
            peer_fake_count: 0,
            artist_match: true,
            peer_reject_count: 1,
            peer_on_cooldown: true,
            peer_unreliable: false,
        };
        assert!(!is_auto_download_eligible(&cooled_cand, "Childish Gambino"));
    }

    #[test]
    fn smart_19_8_policy_accepts_verified_or_consensus_and_strict_pauses() {
        let base_report = || ForensicsReport {
            verdict: VerdictKind::Suspect,
            reason: Some(
                "SUSPECT_19_8KHZ_CUTOFF: Sharp ~19.8kHz cutoff (possible 320k transcode or lossy-beat master — review or approve)"
                    .to_string(),
            ),
            codec: "flac".to_string(),
            bit_depth: Some(16),
            sample_rate: Some(44100),
            md5_valid: Some(true),
            zero_padded_ratio: None,
            detected_cutoff_hz: Some(19_800.0),
            cliff_drop_db: Some(30.0),
            upper_floor_db: Some(-78.0),
            spectrum_bins_db: vec![-90.0; 128],
            max_freq_hz: 22_050.0,
        };

        // Smart mode + MD5 OK -> auto-imported with soft advisory note
        let mut r1 = base_report();
        assert!(apply_smart_19_8_policy(&mut r1, "smart", 1));
        assert_eq!(r1.verdict, VerdictKind::Pass);
        assert!(r1.reason.as_deref().unwrap_or("").contains("Master roll-off ~19.8 kHz"));

        // Smart mode + unverified MD5 + 2 agreeing peers -> auto-imported
        let mut r2 = base_report();
        r2.md5_valid = None;
        assert!(!apply_smart_19_8_policy(&mut r2, "smart", 1));
        assert!(apply_smart_19_8_policy(&mut r2, "smart", 2));
        assert_eq!(r2.verdict, VerdictKind::Pass);

        // Strict mode pauses ~19.8kHz as Suspect even with MD5 OK
        let mut r3 = base_report();
        assert!(!apply_smart_19_8_policy(&mut r3, "strict", 3));
        assert_eq!(r3.verdict, VerdictKind::Suspect);

        // Consensus deferral: Smart mode + 1st peer without MD5 + more candidates -> defer to check 2nd peer
        let mut r4 = base_report();
        r4.md5_valid = None;
        assert!(should_defer_19_8_suspect_for_consensus(&r4, "smart", false, true, 1));
        assert!(!should_defer_19_8_suspect_for_consensus(&r4, "smart", true, true, 1));
        assert!(!should_defer_19_8_suspect_for_consensus(&r4, "smart", false, false, 1));
        assert!(!should_defer_19_8_suspect_for_consensus(&r4, "strict", false, true, 1));
    }

    #[test]
    fn locate_downloaded_file_prefers_parent_dir_and_size() {
        let dir = std::env::temp_dir().join(format!("crate_loc_{}", uuid::Uuid::new_v4()));
        let wrong_dir = dir.join("Other Album");
        let right_dir = dir.join("Target Album");
        std::fs::create_dir_all(&wrong_dir).unwrap();
        std::fs::create_dir_all(&right_dir).unwrap();

        let wrong_file = wrong_dir.join("01 - Intro.flac");
        let right_file = right_dir.join("01 - Intro.flac");
        std::fs::write(&wrong_file, vec![0u8; 100]).unwrap();
        std::fs::write(&right_file, vec![0u8; 250]).unwrap();

        let found = locate_downloaded_file(
            &dir,
            "Music\\Artist\\Target Album\\01 - Intro.flac",
            250,
        )
        .unwrap();
        assert_eq!(found, right_file);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn claim_next_queued_batch_is_atomic_and_prevents_double_claim() {
        let db = Database::open_in_memory().unwrap();
        let mut a1 = mk_job("a1", "Track 1", 180);
        let mut a2 = mk_job("a2", "Track 2", 200);
        let mut b1 = mk_job("b1", "Other", 210);
        a1.target_track_number = Some(1);
        a2.target_track_number = Some(2);
        b1.target_artist = "Other Artist".to_string();
        b1.target_album = "Other Album".to_string();

        db.with_conn(|conn| {
            for (idx, j) in [&a1, &a2, &b1].into_iter().enumerate() {
                conn.execute(
                    "INSERT INTO download_jobs (id, target_artist, target_album, target_track, target_track_number, status, created_at, updated_at)
                     VALUES (?1, ?2, ?3, ?4, ?5, 'queued', ?6, ?6)",
                    params![j.id, j.target_artist, j.target_album, j.target_track, j.target_track_number, idx as i64 + 1],
                )?;
            }
            Ok(())
        })
        .unwrap();

        let first_claim = claim_next_queued_batch(&db).await;
        assert_eq!(first_claim.len(), 2);
        assert_eq!(first_claim[0].id, "a1");
        assert_eq!(first_claim[1].id, "a2");

        // Second claim immediately sees only the remaining distinct album/job
        let second_claim = claim_next_queued_batch(&db).await;
        assert_eq!(second_claim.len(), 1);
        assert_eq!(second_claim[0].id, "b1");

        // Third claim returns empty
        let third_claim = claim_next_queued_batch(&db).await;
        assert!(third_claim.is_empty());
    }

    #[test]
    fn prefer_non_busy_peers_avoids_busy_peer_within_same_tier() {
        let mk_cand = |user: &str, tier: u8, fallback: bool| RankedCandidate {
            username: user.to_string(),
            filename: "01 - Track.flac".to_string(),
            directory: "Dir".to_string(),
            size: 20_000_000,
            codec: "flac".to_string(),
            bit_depth: Some(16),
            sample_rate: Some(44100),
            bitrate_kbps: None,
            duration_sec: Some(180),
            has_free_slot: true,
            queue_length: 0,
            upload_speed_bps: 5_000_000,
            score: 100.0,
            is_outlier_suspect: false,
            is_lossy: false,
            title_similarity: 1.0,
            duration_diff_sec: Some(0),
            is_fallback_match: fallback,
            quality_tier: tier,
            peer_fake_count: 0,
            artist_match: true,
            peer_reject_count: 0,
            peer_on_cooldown: false,
            peer_unreliable: false,
        };

        let mut cands = vec![
            mk_cand("busy_tier0", 0, false),
            mk_cand("idle_tier0", 0, false),
            mk_cand("idle_tier1", 1, false),
        ];
        let mut busy = HashSet::new();
        busy.insert("busy_tier0".to_string());

        prefer_non_busy_peers(&mut cands, &busy);
        assert_eq!(cands[0].username, "idle_tier0");
        assert_eq!(cands[1].username, "busy_tier0");
        assert_eq!(cands[2].username, "idle_tier1");
    }

    #[test]
    fn filter_by_min_peer_speed_keeps_fast_and_unknown_and_drops_slow_peers() {
        let mk_speed = |user: &str, bps: i64| RankedCandidate {
            username: user.to_string(),
            filename: "01 - Track.flac".to_string(),
            directory: "Dir".to_string(),
            size: 20_000_000,
            codec: "flac".to_string(),
            bit_depth: Some(16),
            sample_rate: Some(44100),
            bitrate_kbps: None,
            duration_sec: Some(180),
            has_free_slot: true,
            queue_length: 0,
            upload_speed_bps: bps,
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
        };

        let mut list = vec![
            mk_speed("fast", 500 * 1024),
            mk_speed("slow", 80 * 1024),
            mk_speed("unknown", 0),
        ];
        filter_by_min_peer_speed(&mut list, 200);
        let names: Vec<_> = list.iter().map(|c| c.username.as_str()).collect();
        assert_eq!(names, vec!["fast", "unknown"]);
    }
}
