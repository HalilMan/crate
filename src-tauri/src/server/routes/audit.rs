use crate::config::{
    generate_hex_key, incoming_dir, save_config, slskd_staging_complete_dir,
    slskd_staging_incomplete_dir, PublicSettings,
};
use crate::db::LocalTrack;
use crate::forensics::audit_audio_file;
use crate::library::scanner::scan_library;
use crate::server::is_direct_local_request;
use crate::server::state::{ApiError, AppState};
use axum::extract::{ConnectInfo, FromRequestParts, Path, Query, State};
use axum::http::request::Parts;
use axum::http::{HeaderMap, StatusCode};
use axum::response::IntoResponse;
use axum::Json;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::net::SocketAddr;
use std::path::PathBuf;

#[derive(Serialize)]
pub struct AuditSummary {
    pub total_tracks: i64,
    pub mp3_tracks: Vec<LocalTrack>,
    pub lossy_tracks: Vec<LocalTrack>,
    pub wav_tracks: Vec<LocalTrack>,
    pub suspect_tracks: Vec<LocalTrack>,
    pub verified_hires_count: i64,
    pub verified_cd_count: i64,
    pub unverified_flac_count: i64,
}

fn query_tracks(conn: &mut rusqlite::Connection, where_clause: &str) -> anyhow::Result<Vec<LocalTrack>> {
    let sql = format!(
        "SELECT t.id, t.album_id, t.artist_id, ar.display_name, al.title,
                t.file_path, t.filename, t.file_size, t.codec, t.bit_depth,
                t.sample_rate, t.bitrate_kbps, t.duration_ms, t.title,
                t.track_number, t.disc_number, t.isrc, t.quality_tier, t.audit_json
         FROM local_tracks t
         JOIN local_artists ar ON ar.id = t.artist_id
         JOIN local_albums al ON al.id = t.album_id
         WHERE {}
         ORDER BY ar.display_name COLLATE NOCASE, al.title COLLATE NOCASE, t.filename",
        where_clause
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map([], |r| {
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
    Ok(rows.flatten().collect())
}

pub async fn get_audit_summary(State(st): State<AppState>) -> Result<Json<AuditSummary>, ApiError> {
    let summary = st
        .db
        .run(|conn| {
            let total_tracks: i64 =
                conn.query_row("SELECT COUNT(*) FROM local_tracks", [], |r| r.get(0))?;
            let verified_hires_count: i64 = conn.query_row(
                "SELECT COUNT(*) FROM local_tracks WHERE quality_tier = 'hires_verified'",
                [],
                |r| r.get(0),
            )?;
            let verified_cd_count: i64 = conn.query_row(
                "SELECT COUNT(*) FROM local_tracks WHERE quality_tier = 'cd_verified'",
                [],
                |r| r.get(0),
            )?;
            let unverified_flac_count: i64 = conn.query_row(
                "SELECT COUNT(*) FROM local_tracks WHERE codec = 'flac' AND quality_tier = 'unverified'",
                [],
                |r| r.get(0),
            )?;
            let mp3_tracks = query_tracks(conn, "LOWER(t.codec) = 'mp3'")?;
            let lossy_tracks = query_tracks(
                conn,
                "(LOWER(t.codec) IN ('mp3', 'aac', 'ogg', 'opus', 'wma')
                  OR (LOWER(t.codec) = 'm4a' AND t.bit_depth IS NULL AND COALESCE(t.bitrate_kbps, 0) < 500))",
            )?;
            let wav_tracks = query_tracks(conn, "LOWER(t.codec) = 'wav'")?;
            let suspect_tracks = query_tracks(conn, "t.quality_tier = 'suspect'")?;
            Ok(AuditSummary {
                total_tracks,
                mp3_tracks,
                lossy_tracks,
                wav_tracks,
                suspect_tracks,
                verified_hires_count,
                verified_cd_count,
                unverified_flac_count,
            })
        })
        .await?;
    Ok(Json(summary))
}

pub async fn audit_single_track(
    State(st): State<AppState>,
    Path(track_id): Path<i64>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let file_path: String = st
        .db
        .run(move |conn| {
            Ok(conn.query_row(
                "SELECT file_path FROM local_tracks WHERE id = ?1",
                params![track_id],
                |r| r.get(0),
            )?)
        })
        .await?;

    let report = tokio::task::spawn_blocking(move || audit_audio_file(&PathBuf::from(file_path)))
        .await??;
    let tier = report.recommended_quality_tier().to_string();
    let json_str = serde_json::to_string(&report)?;

    let track = st
        .db
        .run(move |conn| {
            conn.execute(
                "UPDATE local_tracks SET quality_tier = ?1, audit_json = ?2 WHERE id = ?3",
                params![tier, json_str, track_id],
            )?;
            let mut list = query_tracks(conn, &format!("t.id = {}", track_id))?;
            Ok(list.pop().ok_or_else(|| anyhow::anyhow!("Track missing"))?)
        })
        .await?;

    Ok(Json(serde_json::json!({ "track": track, "report": report })))
}

#[derive(Deserialize)]
pub struct BatchQuery {
    pub limit: Option<i64>,
}

pub async fn audit_batch_flacs(
    State(st): State<AppState>,
    Query(q): Query<BatchQuery>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let limit = q.limit.unwrap_or(25).clamp(1, 100);
    let targets: Vec<(i64, String)> = st
        .db
        .run(move |conn| {
            let mut stmt = conn.prepare(
                "SELECT id, file_path FROM local_tracks
                 WHERE codec = 'flac' AND quality_tier = 'unverified'
                 LIMIT ?1",
            )?;
            let rows = stmt.query_map(params![limit], |r| Ok((r.get(0)?, r.get(1)?)))?;
            Ok(rows.flatten().collect())
        })
        .await?;

    let mut audited = 0usize;
    for (id, fp) in targets {
        if let Ok(Ok(report)) =
            tokio::task::spawn_blocking(move || audit_audio_file(&PathBuf::from(fp))).await
        {
            let tier = report.recommended_quality_tier().to_string();
            let json_str = serde_json::to_string(&report)?;
            let _ = st
                .db
                .run(move |conn| {
                    conn.execute(
                        "UPDATE local_tracks SET quality_tier = ?1, audit_json = ?2 WHERE id = ?3",
                        params![tier, json_str, id],
                    )?;
                    Ok(())
                })
                .await;
            audited += 1;
        }
    }

    Ok(Json(serde_json::json!({ "audited": audited })))
}

pub async fn get_settings(State(st): State<AppState>) -> Json<PublicSettings> {
    let cfg = st.cfg.read().unwrap();
    Json(PublicSettings::from(&*cfg))
}

#[derive(Deserialize)]
pub struct UpdateSettingsBody {
    pub library_path: Option<String>,
    pub soulseek_username: Option<String>,
    pub soulseek_password: Option<String>,
    pub listen_port: Option<u16>,
    pub upnp_enabled: Option<bool>,
    pub allow_lossy_fallback: Option<bool>,
    pub prefer_hires_24bit: Option<bool>,
    pub manual_source_selection: Option<bool>,
    pub forensics_mode: Option<String>,
    pub fetch_lyrics_on_import: Option<bool>,
    pub max_concurrent_downloads: Option<usize>,
    pub min_peer_speed_kbps: Option<u64>,
    pub auto_clear_completed_mins: Option<u64>,
    pub filename_template: Option<String>,
    pub minimize_to_tray_on_close: Option<bool>,
    pub desktop_notifications_on_import: Option<bool>,
    pub excluded_share_dirs: Option<Vec<String>>,
    pub local_only_folders: Option<Vec<String>>,
    pub launch_at_startup: Option<bool>,
    pub remote_public_url: Option<String>,
    pub remote_access_enabled: Option<bool>,
    pub custom_titlebar: Option<bool>,
    pub app_icon: Option<String>,
}

pub async fn update_settings(
    State(st): State<AppState>,
    Json(body): Json<UpdateSettingsBody>,
) -> Result<Json<PublicSettings>, ApiError> {
    let mut needs_slskd_restart = false;
    let mut launch_changed: Option<bool> = None;
    let mut custom_titlebar_changed: Option<bool> = None;
    let mut app_icon_changed: Option<String> = None;
    let mut lib_path_changed = false;
    let updated = {
        let mut cfg = st.cfg.write().unwrap();
        if let Some(lp) = body.library_path {
            let trimmed = lp.trim().to_string();
            if !trimmed.is_empty() && cfg.library_path != trimmed {
                cfg.library_path = trimmed;
                lib_path_changed = true;
                needs_slskd_restart = true;
            }
        }
        if let Some(u) = body.soulseek_username {
            if cfg.soulseek_username != u {
                cfg.soulseek_username = u;
                needs_slskd_restart = true;
            }
        }
        if let Some(p) = body.soulseek_password {
            if !p.is_empty() {
                cfg.soulseek_password = p;
                needs_slskd_restart = true;
            }
        }
        if let Some(lp) = body.listen_port {
            if cfg.listen_port != lp {
                cfg.listen_port = lp;
                needs_slskd_restart = true;
            }
        }
        if let Some(upnp) = body.upnp_enabled {
            if cfg.upnp_enabled != upnp {
                cfg.upnp_enabled = upnp;
                needs_slskd_restart = true;
            }
        }
        if let Some(lf) = body.allow_lossy_fallback {
            cfg.allow_lossy_fallback = lf;
        }
        if let Some(hr) = body.prefer_hires_24bit {
            cfg.prefer_hires_24bit = hr;
        }
        if let Some(ms) = body.manual_source_selection {
            cfg.manual_source_selection = ms;
        }
        if let Some(fm) = body.forensics_mode {
            let norm = if fm.eq_ignore_ascii_case("strict") {
                "strict"
            } else {
                "smart"
            };
            cfg.forensics_mode = norm.to_string();
        }
        if let Some(fl) = body.fetch_lyrics_on_import {
            cfg.fetch_lyrics_on_import = fl;
        }
        if let Some(mc) = body.max_concurrent_downloads {
            cfg.max_concurrent_downloads = mc.clamp(1, 4);
        }
        if let Some(mps) = body.min_peer_speed_kbps {
            cfg.min_peer_speed_kbps = mps;
        }
        if let Some(acm) = body.auto_clear_completed_mins {
            cfg.auto_clear_completed_mins = acm;
        }
        if let Some(ft) = body.filename_template {
            let trimmed = ft.trim().to_string();
            if !trimmed.is_empty() {
                cfg.filename_template = trimmed;
            }
        }
        if let Some(mtt) = body.minimize_to_tray_on_close {
            cfg.minimize_to_tray_on_close = mtt;
        }
        if let Some(dni) = body.desktop_notifications_on_import {
            cfg.desktop_notifications_on_import = dni;
        }
        if let Some(esd) = body.excluded_share_dirs {
            let cleaned: Vec<String> = esd
                .into_iter()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .collect();
            if cfg.excluded_share_dirs != cleaned {
                cfg.excluded_share_dirs = cleaned;
                needs_slskd_restart = true;
            }
        }
        if let Some(lof) = body.local_only_folders {
            cfg.local_only_folders = lof
                .into_iter()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .collect();
        }
        if let Some(la) = body.launch_at_startup {
            if cfg.launch_at_startup != la {
                cfg.launch_at_startup = la;
                launch_changed = Some(la);
            }
        }
        if let Some(url) = body.remote_public_url {
            cfg.remote_public_url = url.trim().trim_end_matches('/').to_string();
        }
        if let Some(ra) = body.remote_access_enabled {
            cfg.remote_access_enabled = ra;
        }
        if let Some(ct) = body.custom_titlebar {
            if cfg.custom_titlebar != ct {
                cfg.custom_titlebar = ct;
                custom_titlebar_changed = Some(ct);
            }
        }
        if let Some(ai) = body.app_icon {
            let norm = crate::config::normalize_app_icon(&ai).to_string();
            if cfg.app_icon != norm {
                cfg.app_icon = norm.clone();
                app_icon_changed = Some(norm);
            }
        }
        save_config(&cfg)?;
        cfg.clone()
    };

    if lib_path_changed {
        let db = st.db.clone();
        let cfg_scan = updated.clone();
        let ev = st.events.clone();
        tokio::spawn(async move {
            let _ = scan_library(db, cfg_scan, ev).await;
        });
    }

    if let Some(enable) = launch_changed {
        use tauri_plugin_autostart::ManagerExt;
        if let Some(handle) = st.app_handle.read().unwrap().as_ref() {
            let al = handle.autolaunch();
            let res = if enable { al.enable() } else { al.disable() };
            if let Err(err) = res {
                tracing::warn!("Failed to update Windows startup registration: {}", err);
            }
        }
    }

    if let Some(use_custom) = custom_titlebar_changed {
        use tauri::Manager;
        if let Some(handle) = st.app_handle.read().unwrap().as_ref() {
            if let Some(win) = handle.get_webview_window("main") {
                if let Err(err) = win.set_decorations(!use_custom) {
                    tracing::warn!("Failed to update window decorations: {}", err);
                }
            }
        }
    }

    if let Some(variant) = app_icon_changed {
        if let Some(handle) = st.app_handle.read().unwrap().as_ref() {
            crate::apply_app_icon(handle, &variant);
        }
    }

    if needs_slskd_restart && !st.slskd.is_paused() {
        let _ = st.slskd.restart(&updated);
    }

    Ok(Json(PublicSettings::from(&updated)))
}

#[derive(Deserialize)]
pub struct UiZoomBody {
    pub zoom: f64,
}

pub async fn set_ui_zoom(
    State(st): State<AppState>,
    Json(body): Json<UiZoomBody>,
) -> Json<serde_json::Value> {
    use tauri::Manager;
    let clamped = body.zoom.clamp(0.8, 1.5);
    let mut applied_native = false;
    if let Some(handle) = st.app_handle.read().unwrap().as_ref() {
        if let Some(win) = handle.get_webview_window("main") {
            if win.set_zoom(clamped).is_ok() {
                applied_native = true;
            }
        }
    }
    Json(serde_json::json!({ "applied_native": applied_native, "zoom": clamped }))
}

pub async fn get_window_state(
    State(st): State<AppState>,
    headers: HeaderMap,
    OptionalPeerAddr(peer): OptionalPeerAddr,
) -> axum::response::Response {
    use tauri::Manager;
    if !is_direct_local_request(peer, &headers) {
        return (
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "Window state is only available from local desktop" })),
        )
            .into_response();
    }
    let mut maximized = false;
    if let Some(handle) = st.app_handle.read().unwrap().as_ref() {
        if let Some(win) = handle.get_webview_window("main") {
            maximized = win.is_maximized().unwrap_or(false);
        }
    }
    Json(serde_json::json!({ "maximized": maximized })).into_response()
}

#[derive(Deserialize)]
pub struct WindowActionBody {
    pub action: String,
}

pub async fn window_action(
    State(st): State<AppState>,
    headers: HeaderMap,
    OptionalPeerAddr(peer): OptionalPeerAddr,
    Json(body): Json<WindowActionBody>,
) -> axum::response::Response {
    use tauri::Manager;
    if !is_direct_local_request(peer, &headers) {
        return (
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "Window controls are only available from local desktop" })),
        )
            .into_response();
    }
    let Some(handle) = st.app_handle.read().unwrap().clone() else {
        return Json(serde_json::json!({ "ok": false, "maximized": false })).into_response();
    };
    let Some(win) = handle.get_webview_window("main") else {
        return Json(serde_json::json!({ "ok": false, "maximized": false })).into_response();
    };

    let ok = match body.action.as_str() {
        "minimize" => win.minimize().is_ok(),
        "toggle_maximize" => {
            if win.is_maximized().unwrap_or(false) {
                win.unmaximize().is_ok()
            } else {
                win.maximize().is_ok()
            }
        }
        "close" => win.close().is_ok(),
        "start_dragging" => win.start_dragging().is_ok(),
        _ => false,
    };
    let maximized = win.is_maximized().unwrap_or(false);
    Json(serde_json::json!({ "ok": ok, "maximized": maximized })).into_response()
}

pub async fn get_health() -> Json<serde_json::Value> {
    Json(serde_json::json!({
        "ok": true,
        "app": "Crate",
        "version": env!("CARGO_PKG_VERSION"),
    }))
}

pub struct OptionalPeerAddr(pub Option<SocketAddr>);

impl<S: Send + Sync> FromRequestParts<S> for OptionalPeerAddr {
    type Rejection = std::convert::Infallible;

    async fn from_request_parts(parts: &mut Parts, _state: &S) -> Result<Self, Self::Rejection> {
        let addr = parts.extensions.get::<ConnectInfo<SocketAddr>>().map(|c| c.0);
        Ok(Self(addr))
    }
}

#[derive(Serialize)]
pub struct RemotePairingResponse {
    pub url: String,
    pub token: String,
    pub remote_access_enabled: bool,
    pub server_port: u16,
}

pub async fn get_remote_pairing(
    State(st): State<AppState>,
    headers: HeaderMap,
    OptionalPeerAddr(peer): OptionalPeerAddr,
) -> axum::response::Response {
    if !is_direct_local_request(peer, &headers) {
        return (
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "Pairing is only available from local desktop" })),
        )
            .into_response();
    }
    let cfg = st.cfg.read().unwrap();
    Json(RemotePairingResponse {
        url: cfg.remote_public_url.clone(),
        token: cfg.remote_api_token.clone(),
        remote_access_enabled: cfg.remote_access_enabled,
        server_port: cfg.server_port,
    })
    .into_response()
}

pub async fn regenerate_remote_token(
    State(st): State<AppState>,
    headers: HeaderMap,
    OptionalPeerAddr(peer): OptionalPeerAddr,
) -> Result<axum::response::Response, ApiError> {
    if !is_direct_local_request(peer, &headers) {
        return Ok((
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "Token regeneration is only available from local desktop" })),
        )
            .into_response());
    }
    let updated = {
        let mut cfg = st.cfg.write().unwrap();
        cfg.remote_api_token = generate_hex_key(32);
        save_config(&cfg)?;
        cfg.clone()
    };
    Ok(Json(RemotePairingResponse {
        url: updated.remote_public_url,
        token: updated.remote_api_token,
        remote_access_enabled: updated.remote_access_enabled,
        server_port: updated.server_port,
    })
    .into_response())
}

#[derive(Serialize)]
pub struct UpdaterCheckResponse {
    pub current_version: String,
    pub available: bool,
    pub version: Option<String>,
    pub notes: Option<String>,
    pub pub_date: Option<String>,
    pub error: Option<String>,
}

pub async fn check_desktop_update(State(st): State<AppState>) -> Json<UpdaterCheckResponse> {
    use tauri_plugin_updater::UpdaterExt;
    let current_version = env!("CARGO_PKG_VERSION").to_string();
    let handle = st.app_handle.read().unwrap().clone();
    let Some(handle) = handle else {
        return Json(UpdaterCheckResponse {
            current_version,
            available: false,
            version: None,
            notes: None,
            pub_date: None,
            error: Some("Desktop updater is unavailable in headless mode".to_string()),
        });
    };

    let updater = match handle.updater() {
        Ok(u) => u,
        Err(e) => {
            return Json(UpdaterCheckResponse {
                current_version,
                available: false,
                version: None,
                notes: None,
                pub_date: None,
                error: Some(e.to_string()),
            });
        }
    };

    match updater.check().await {
        Ok(Some(upd)) => Json(UpdaterCheckResponse {
            current_version,
            available: true,
            version: Some(upd.version.clone()),
            notes: upd.body.clone(),
            pub_date: upd.date.map(|d| d.to_string()),
            error: None,
        }),
        Ok(None) => Json(UpdaterCheckResponse {
            current_version,
            available: false,
            version: None,
            notes: None,
            pub_date: None,
            error: None,
        }),
        Err(e) => Json(UpdaterCheckResponse {
            current_version,
            available: false,
            version: None,
            notes: None,
            pub_date: None,
            error: Some(e.to_string()),
        }),
    }
}

pub async fn install_desktop_update(
    State(st): State<AppState>,
    headers: HeaderMap,
    OptionalPeerAddr(peer): OptionalPeerAddr,
) -> axum::response::Response {
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::Arc;
    use tauri_plugin_updater::UpdaterExt;

    if !is_direct_local_request(peer, &headers) {
        return (
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "Desktop updates can only be installed locally" })),
        )
            .into_response();
    }

    let handle = st.app_handle.read().unwrap().clone();
    let Some(handle) = handle else {
        return (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": "Desktop updater is unavailable in headless mode" })),
        )
            .into_response();
    };

    let events = st.events.clone();
    let slskd = st.slskd.clone();

    tokio::spawn(async move {
        let _ = events.send(serde_json::json!({
            "type": "updater_progress",
            "data": { "stage": "checking", "percent": 0.0, "downloaded": 0, "total": null }
        }));

        let updater = match handle.updater() {
            Ok(u) => u,
            Err(e) => {
                let _ = events.send(serde_json::json!({
                    "type": "updater_progress",
                    "data": { "stage": "error", "error": e.to_string() }
                }));
                return;
            }
        };

        let update = match updater.check().await {
            Ok(Some(u)) => u,
            Ok(None) => {
                let _ = events.send(serde_json::json!({
                    "type": "updater_progress",
                    "data": { "stage": "up_to_date" }
                }));
                return;
            }
            Err(e) => {
                let _ = events.send(serde_json::json!({
                    "type": "updater_progress",
                    "data": { "stage": "error", "error": e.to_string() }
                }));
                return;
            }
        };

        let downloaded_acc = Arc::new(AtomicU64::new(0));
        let dl_counter = downloaded_acc.clone();
        let ev_chunk = events.clone();
        let ev_done = events.clone();

        let res = update
            .download_and_install(
                move |chunk_len, content_len| {
                    let prev = dl_counter.fetch_add(chunk_len as u64, Ordering::Relaxed);
                    let cur = prev + chunk_len as u64;
                    let pct = content_len
                        .filter(|&t| t > 0)
                        .map(|t| ((cur as f64 / t as f64) * 100.0).min(100.0))
                        .unwrap_or(0.0);
                    let _ = ev_chunk.send(serde_json::json!({
                        "type": "updater_progress",
                        "data": {
                            "stage": "downloading",
                            "downloaded": cur,
                            "total": content_len,
                            "percent": pct
                        }
                    }));
                },
                move || {
                    let _ = ev_done.send(serde_json::json!({
                        "type": "updater_progress",
                        "data": { "stage": "installing", "percent": 100.0 }
                    }));
                },
            )
            .await;

        match res {
            Ok(()) => {
                // Cleanly stop slskd before relaunching Crate
                slskd.stop();
                handle.restart();
            }
            Err(e) => {
                let _ = events.send(serde_json::json!({
                    "type": "updater_progress",
                    "data": { "stage": "error", "error": e.to_string() }
                }));
            }
        }
    });

    Json(serde_json::json!({ "started": true })).into_response()
}

pub async fn pick_library_folder(
    State(st): State<AppState>,
    headers: HeaderMap,
    OptionalPeerAddr(peer): OptionalPeerAddr,
) -> axum::response::Response {
    if !is_direct_local_request(peer, &headers) {
        return (
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "Folder picker is only available on local desktop" })),
        )
            .into_response();
    }
    let current = st.cfg.read().unwrap().library_path.clone();
    let chosen = tokio::task::spawn_blocking(move || {
        let mut dlg = rfd::FileDialog::new().set_title("Select Music Library Folder");
        let cur_path = PathBuf::from(&current);
        if cur_path.exists() {
            dlg = dlg.set_directory(&cur_path);
        }
        dlg.pick_folder()
    })
    .await
    .ok()
    .flatten();

    Json(serde_json::json!({
        "path": chosen.map(|p| p.to_string_lossy().to_string())
    }))
    .into_response()
}

pub async fn cleanup_staging(
    State(st): State<AppState>,
    headers: HeaderMap,
    OptionalPeerAddr(peer): OptionalPeerAddr,
) -> Result<axum::response::Response, ApiError> {
    if !is_direct_local_request(peer, &headers) {
        return Ok((
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "Staging cleanup is only available on local desktop" })),
        )
            .into_response());
    }

    let active_paths: std::collections::HashSet<String> = st
        .db
        .run(|conn| {
            let mut stmt = conn.prepare(
                "SELECT staging_path FROM download_jobs
                 WHERE status IN ('downloading', 'verifying', 'importing', 'needs_review')
                   AND staging_path IS NOT NULL",
            )?;
            let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
            Ok(rows
                .flatten()
                .map(|p| p.to_ascii_lowercase())
                .collect())
        })
        .await?;

    let lib_path = st.cfg.read().unwrap().library_path.clone();
    let dirs_to_clean = vec![
        incoming_dir(&PathBuf::from(&lib_path)),
        slskd_staging_incomplete_dir(),
        slskd_staging_complete_dir(),
    ];

    let (removed_files, freed_bytes) = tokio::task::spawn_blocking(move || {
        let mut removed = 0usize;
        let mut freed = 0u64;
        for dir in dirs_to_clean {
            if !dir.exists() {
                continue;
            }
            for entry in walkdir::WalkDir::new(&dir).into_iter().flatten() {
                if entry.file_type().is_file() {
                    let p_str = entry.path().to_string_lossy().to_ascii_lowercase();
                    if active_paths.contains(&p_str) {
                        continue;
                    }
                    let sz = entry.metadata().map(|m| m.len()).unwrap_or(0);
                    if std::fs::remove_file(entry.path()).is_ok() {
                        removed += 1;
                        freed += sz;
                    }
                }
            }
        }
        (removed, freed)
    })
    .await
    .map_err(|e| ApiError(e.into()))?;

    Ok(Json(serde_json::json!({
        "removed_files": removed_files,
        "freed_bytes": freed_bytes
    }))
    .into_response())
}
