pub mod routes;
pub mod state;

use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{ConnectInfo, Request, State};
use axum::http::{header, HeaderMap, HeaderValue, Method, StatusCode, Uri};
use axum::middleware::{self, Next};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, patch, post};
use axum::{Json, Router};
use rust_embed::RustEmbed;
use state::AppState;
use std::net::SocketAddr;
use tower_http::cors::{AllowHeaders, AllowMethods, AllowOrigin, CorsLayer, ExposeHeaders};

#[derive(RustEmbed)]
#[folder = "../dist"]
struct FrontendAssets;

async fn ws_handler(ws: WebSocketUpgrade, State(st): State<AppState>) -> impl IntoResponse {
    ws.on_upgrade(move |socket| handle_ws(socket, st))
}

async fn handle_ws(mut socket: WebSocket, st: AppState) {
    let mut rx = st.events.subscribe();
    let mut send_task = tokio::spawn(async move {
        while let Ok(val) = rx.recv().await {
            if let Ok(txt) = serde_json::to_string(&val) {
                if socket.send(Message::Text(txt.into())).await.is_err() {
                    break;
                }
            }
        }
    });
    let _ = (&mut send_task).await;
}

async fn static_handler(uri: Uri) -> impl IntoResponse {
    let path = uri.path().trim_start_matches('/');
    let target = if path.is_empty() { "index.html" } else { path };

    if let Some(content) = FrontendAssets::get(target) {
        let mime = mime_guess::from_path(target).first_or_octet_stream();
        return (
            StatusCode::OK,
            [(header::CONTENT_TYPE, mime.as_ref().to_string())],
            content.data.into_owned(),
        )
            .into_response();
    }

    if let Some(index) = FrontendAssets::get("index.html") {
        return (
            StatusCode::OK,
            [(header::CONTENT_TYPE, "text/html; charset=utf-8".to_string())],
            index.data.into_owned(),
        )
            .into_response();
    }

    StatusCode::NOT_FOUND.into_response()
}

pub fn is_direct_local_request(peer: Option<SocketAddr>, headers: &HeaderMap) -> bool {
    const PROXY_HEADERS: [&str; 4] = [
        "x-forwarded-for",
        "forwarded",
        "x-real-ip",
        "cf-connecting-ip",
    ];
    for name in PROXY_HEADERS {
        if headers.contains_key(name) {
            return false;
        }
    }
    matches!(peer, Some(addr) if addr.ip().is_loopback())
}

fn constant_time_eq(a: &str, b: &str) -> bool {
    let ab = a.as_bytes();
    let bb = b.as_bytes();
    if ab.len() != bb.len() {
        return false;
    }
    let mut diff: u8 = 0;
    for (x, y) in ab.iter().zip(bb.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn extract_bearer_token(headers: &HeaderMap) -> Option<String> {
    let val = headers.get(header::AUTHORIZATION)?.to_str().ok()?.trim();
    let rest = val
        .strip_prefix("Bearer ")
        .or_else(|| val.strip_prefix("bearer "))?;
    let trimmed = rest.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed.to_string())
    }
}

fn extract_query_token(uri: &Uri) -> Option<String> {
    let q = uri.query()?;
    for pair in q.split('&') {
        if let Some((k, v)) = pair.split_once('=') {
            if k == "token" && !v.is_empty() {
                if let Ok(decoded) = urlencoding::decode(v) {
                    return Some(decoded.into_owned());
                }
                return Some(v.to_string());
            }
        }
    }
    None
}

async fn auth_middleware(State(st): State<AppState>, req: Request, next: Next) -> Response {
    if req.method() == Method::OPTIONS {
        return next.run(req).await;
    }

    let path = req.uri().path();
    if path == "/api/v1/health" {
        return next.run(req).await;
    }

    let needs_protection = path.starts_with("/api/") || path == "/ws" || path.starts_with("/ws/");
    if !needs_protection {
        return next.run(req).await;
    }

    let peer = req
        .extensions()
        .get::<ConnectInfo<SocketAddr>>()
        .map(|c| c.0);
    if is_direct_local_request(peer, req.headers()) {
        return next.run(req).await;
    }

    let (enabled, expected) = {
        let cfg = st.cfg.read().unwrap();
        (cfg.remote_access_enabled, cfg.remote_api_token.clone())
    };

    if !enabled {
        return (
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({ "error": "remote_access_disabled" })),
        )
            .into_response();
    }

    let allow_query_token = path == "/ws"
        || path.starts_with("/ws/")
        || path.starts_with("/api/v1/stream/")
        || path.starts_with("/api/v1/artwork/");
    let supplied = extract_bearer_token(req.headers()).or_else(|| {
        if allow_query_token {
            extract_query_token(req.uri())
        } else {
            None
        }
    });
    let authorized = supplied
        .as_deref()
        .map(|tok| !expected.is_empty() && constant_time_eq(tok, &expected))
        .unwrap_or(false);

    if authorized {
        next.run(req).await
    } else {
        (
            StatusCode::UNAUTHORIZED,
            Json(serde_json::json!({ "error": "unauthorized" })),
        )
            .into_response()
    }
}

fn extract_origin_root(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let parsed = reqwest::Url::parse(trimmed).ok()?;
    let scheme = parsed.scheme();
    let host = parsed.host_str()?;
    match parsed.port() {
        Some(p) => Some(format!("{}://{}:{}", scheme, host, p).to_ascii_lowercase()),
        None => Some(format!("{}://{}", scheme, host).to_ascii_lowercase()),
    }
}

fn is_allowed_origin(origin: &HeaderValue, cfg: &crate::config::AppConfig) -> bool {
    let Ok(s) = origin.to_str() else {
        return false;
    };
    let lower = s.trim().to_ascii_lowercase();
    if matches!(
        lower.as_str(),
        "https://localhost"
            | "http://localhost"
            | "capacitor://localhost"
            | "tauri://localhost"
            | "http://tauri.localhost"
            | "https://tauri.localhost"
    ) {
        return true;
    }
    if let Ok(parsed) = reqwest::Url::parse(&lower) {
        if matches!(parsed.scheme(), "http" | "https")
            && matches!(parsed.host_str(), Some("localhost" | "127.0.0.1"))
            && parsed.username().is_empty()
            && parsed.password().is_none()
            && parsed.path() == "/"
            && parsed.query().is_none()
            && parsed.fragment().is_none()
        {
            return true;
        }
    }
    if let Some(configured) = extract_origin_root(&cfg.remote_public_url) {
        if lower == configured {
            return true;
        }
    }
    false
}

pub fn build_router(state: AppState) -> Router {
    let cfg_for_cors = state.cfg.clone();
    let cors = CorsLayer::new()
        .allow_origin(AllowOrigin::predicate(move |origin, _parts| {
            let cfg = cfg_for_cors.read().unwrap();
            is_allowed_origin(origin, &cfg)
        }))
        .allow_methods(AllowMethods::list([
            Method::GET,
            Method::POST,
            Method::PATCH,
            Method::PUT,
            Method::DELETE,
            Method::OPTIONS,
        ]))
        .allow_headers(AllowHeaders::list([
            header::AUTHORIZATION,
            header::CONTENT_TYPE,
            header::ACCEPT,
        ]))
        .expose_headers(ExposeHeaders::list([
            header::CONTENT_TYPE,
            header::CONTENT_LENGTH,
            header::ACCEPT_RANGES,
            header::CONTENT_RANGE,
        ]));

    Router::new()
        .route("/ws", get(ws_handler))
        // Health & Remote Pairing
        .route("/api/v1/health", get(routes::audit::get_health))
        .route("/api/v1/remote/pairing", get(routes::audit::get_remote_pairing))
        .route(
            "/api/v1/remote/regenerate-token",
            post(routes::audit::regenerate_remote_token),
        )
        // Library
        .route("/api/v1/library/stats", get(routes::library::get_stats))
        .route("/api/v1/library/scan", post(routes::library::trigger_scan))
        .route("/api/v1/library/artists", get(routes::library::list_artists))
        .route("/api/v1/library/artists/follow", post(routes::library::follow_catalog_artist))
        .route("/api/v1/library/artists/{id}", get(routes::library::get_artist_detail))
        .route("/api/v1/library/artists/{id}", patch(routes::library::patch_artist))
        .route("/api/v1/library/albums", get(routes::library::list_albums))
        .route("/api/v1/library/albums/{id}", get(routes::library::get_album_detail))
        .route("/api/v1/library/albums/{id}", patch(routes::library::patch_album))
        .route("/api/v1/library/albums/{id}/pairs", get(routes::library::get_album_pairs))
        .route("/api/v1/library/albums/{id}/pairs", post(routes::library::add_album_pair))
        .route(
            "/api/v1/library/albums/{id}/pairs/{other_id}",
            delete(routes::library::remove_album_pair),
        )
        .route("/api/v1/library/tracks", get(routes::library::search_local_tracks))
        .route("/api/v1/artwork/artist/{id}", get(routes::library::artwork_artist))
        .route("/api/v1/artwork/album/{id}", get(routes::library::artwork_album))
        .route("/api/v1/library/reveal", post(routes::library::reveal_in_explorer))
        .route(
            "/api/v1/library/albums/{id}/fix-cover",
            post(routes::library::fix_album_cover),
        )
        .route("/api/v1/stream/local/{id}", get(routes::library::stream_local_track))
        // Catalog
        .route("/api/v1/catalog/search", get(routes::catalog::search_catalog))
        .route(
            "/api/v1/catalog/artist/resolve",
            get(routes::catalog::resolve_catalog_artist),
        )
        .route(
            "/api/v1/catalog/artist/{provider}/{id}",
            get(routes::catalog::get_catalog_artist),
        )
        .route(
            "/api/v1/catalog/album/{provider}/{id}",
            get(routes::catalog::get_catalog_album),
        )
        .route(
            "/api/v1/catalog/import-playlist",
            post(routes::catalog::import_playlist),
        )
        .route(
            "/api/v1/catalog/recommendations",
            get(routes::catalog::get_home_recommendations),
        )
        // Missing & New Releases Radar
        .route("/api/v1/missing/scan", post(routes::missing::scan_missing))
        .route("/api/v1/missing/summary", get(routes::missing::get_missing_summary))
        .route("/api/v1/missing/diagnostics", get(routes::missing::get_missing_diagnostics))
        .route("/api/v1/radar/new-drops", get(routes::missing::get_radar_new_drops))
        .route("/api/v1/radar/refresh", post(routes::missing::refresh_radar_new_drops))
        .route("/api/v1/radar/dismiss", post(routes::missing::dismiss_radar_release))
        // Downloads & slskd
        .route("/api/v1/downloads", get(routes::downloads::list_jobs))
        .route("/api/v1/downloads/enqueue", post(routes::downloads::enqueue_downloads))
        .route("/api/v1/downloads/{id}", delete(routes::downloads::delete_job))
        .route("/api/v1/downloads/{id}/retry", post(routes::downloads::retry_job))
        .route("/api/v1/downloads/{id}/approve", post(routes::downloads::approve_suspect_job))
        .route(
            "/api/v1/downloads/approve-all-suspect",
            post(routes::downloads::approve_all_suspect_jobs),
        )
        .route(
            "/api/v1/downloads/{id}/trash-and-repick",
            post(routes::downloads::trash_and_repick_job),
        )
        .route(
            "/api/v1/downloads/{id}/candidates",
            get(routes::downloads::get_job_candidates),
        )
        .route(
            "/api/v1/downloads/{id}/select-candidate",
            post(routes::downloads::select_job_candidate),
        )
        .route(
            "/api/v1/downloads/retry-failed",
            post(routes::downloads::retry_failed_jobs),
        )
        .route(
            "/api/v1/downloads/clear-completed",
            post(routes::downloads::clear_completed_jobs),
        )
        .route(
            "/api/v1/downloads/clear-failed",
            post(routes::downloads::clear_failed_jobs),
        )
        .route(
            "/api/v1/downloads/peers",
            get(routes::downloads::list_peer_reputations)
                .delete(routes::downloads::reset_all_peer_reputations),
        )
        .route(
            "/api/v1/downloads/peers/{username}",
            delete(routes::downloads::reset_peer_reputation),
        )
        .route("/api/v1/soulseek/search", post(routes::downloads::direct_soulseek_search))
        .route("/api/soulseek/status", get(routes::downloads::get_slskd_status))
        .route("/api/v1/slskd/status", get(routes::downloads::get_slskd_status))
        .route("/api/v1/slskd/pause", post(routes::downloads::pause_slskd))
        .route("/api/v1/slskd/resume", post(routes::downloads::resume_slskd))
        // Audit, Settings & System
        .route("/api/v1/audit/summary", get(routes::audit::get_audit_summary))
        .route("/api/v1/audit/track/{id}", post(routes::audit::audit_single_track))
        .route("/api/v1/audit/batch", post(routes::audit::audit_batch_flacs))
        .route("/api/v1/settings", get(routes::audit::get_settings))
        .route("/api/v1/settings", patch(routes::audit::update_settings))
        .route("/api/v1/system/pick-folder", post(routes::audit::pick_library_folder))
        .route("/api/v1/system/cleanup-staging", post(routes::audit::cleanup_staging))
        .route("/api/v1/ui/zoom", post(routes::audit::set_ui_zoom))
        .route("/api/v1/ui/window/state", get(routes::audit::get_window_state))
        .route("/api/v1/ui/window/action", post(routes::audit::window_action))
        .route("/api/v1/updater/check", get(routes::audit::check_desktop_update))
        .route("/api/v1/updater/install", post(routes::audit::install_desktop_update))
        .fallback(static_handler)
        .layer(middleware::from_fn_with_state(state.clone(), auth_middleware))
        .layer(cors)
        .with_state(state)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::catalog::CatalogService;
    use crate::config::AppConfig;
    use crate::db::Database;
    use crate::soulseek::client::new_search_limiter;
    use crate::soulseek::daemon::SlskdManager;
    use axum::body::Body;
    use std::net::{IpAddr, Ipv4Addr};
    use std::sync::{Arc, RwLock};
    use tokio::sync::broadcast;
    use tower::ServiceExt;

    fn test_state(remote_enabled: bool) -> AppState {
        let tmp = std::env::temp_dir().join(format!("crate_auth_test_{}.db", uuid::Uuid::new_v4()));
        let db = Database::open(&tmp).expect("open test db");
        let mut cfg = AppConfig::default();
        cfg.remote_api_token = "0123456789abcdef0123456789abcdef".to_string();
        cfg.remote_public_url = "https://crate.example.com".to_string();
        cfg.remote_access_enabled = remote_enabled;
        let catalog = CatalogService::new(db.clone());
        let (events, _) = broadcast::channel(16);
        AppState {
            db,
            cfg: Arc::new(RwLock::new(cfg)),
            catalog,
            slskd: SlskdManager::new(),
            slskd_limiter: new_search_limiter(4500),
            events,
            app_handle: Arc::new(RwLock::new(None)),
        }
    }

    fn req_with_peer(
        method: Method,
        uri: &str,
        peer: SocketAddr,
        headers: Vec<(&str, &str)>,
    ) -> Request<Body> {
        let mut builder = Request::builder().method(method).uri(uri);
        for (k, v) in headers {
            builder = builder.header(k, v);
        }
        let mut req = builder.body(Body::empty()).unwrap();
        req.extensions_mut().insert(ConnectInfo(peer));
        req
    }

    #[tokio::test]
    async fn loopback_bypasses_auth_and_exposes_pairing() {
        let app = build_router(test_state(true));
        let lo = SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), 51000);

        let res_settings = app
            .clone()
            .oneshot(req_with_peer(Method::GET, "/api/v1/settings", lo, vec![]))
            .await
            .unwrap();
        assert_eq!(res_settings.status(), StatusCode::OK);

        let res_pairing = app
            .oneshot(req_with_peer(
                Method::GET,
                "/api/v1/remote/pairing",
                lo,
                vec![],
            ))
            .await
            .unwrap();
        assert_eq!(res_pairing.status(), StatusCode::OK);
    }

    #[tokio::test]
    async fn proxied_requests_require_token_and_block_pairing() {
        let app = build_router(test_state(true));
        let lo = SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), 51001);

        // /api/v1/health is public
        let res_health = app
            .clone()
            .oneshot(req_with_peer(
                Method::GET,
                "/api/v1/health",
                lo,
                vec![("x-forwarded-for", "203.0.113.5")],
            ))
            .await
            .unwrap();
        assert_eq!(res_health.status(), StatusCode::OK);

        // Missing token behind Caddy returns 401
        let res_unauth = app
            .clone()
            .oneshot(req_with_peer(
                Method::GET,
                "/api/v1/settings",
                lo,
                vec![("x-forwarded-for", "203.0.113.5")],
            ))
            .await
            .unwrap();
        assert_eq!(res_unauth.status(), StatusCode::UNAUTHORIZED);

        // Valid Bearer token succeeds on API
        let res_bearer = app
            .clone()
            .oneshot(req_with_peer(
                Method::GET,
                "/api/v1/settings",
                lo,
                vec![
                    ("x-forwarded-for", "203.0.113.5"),
                    ("authorization", "Bearer 0123456789abcdef0123456789abcdef"),
                ],
            ))
            .await
            .unwrap();
        assert_eq!(res_bearer.status(), StatusCode::OK);

        // Query token is rejected on standard API routes
        let res_query_api = app
            .clone()
            .oneshot(req_with_peer(
                Method::GET,
                "/api/v1/settings?token=0123456789abcdef0123456789abcdef",
                lo,
                vec![("forwarded", "for=203.0.113.5;proto=https")],
            ))
            .await
            .unwrap();
        assert_eq!(res_query_api.status(), StatusCode::UNAUTHORIZED);

        // Query token is allowed on media/artwork/WS routes
        let res_query_media = app
            .clone()
            .oneshot(req_with_peer(
                Method::GET,
                "/api/v1/artwork/album/999999?token=0123456789abcdef0123456789abcdef",
                lo,
                vec![("forwarded", "for=203.0.113.5;proto=https")],
            ))
            .await
            .unwrap();
        assert_ne!(res_query_media.status(), StatusCode::UNAUTHORIZED);

        // Pairing endpoint must still forbid proxied access even with valid token
        let res_pair_remote = app
            .oneshot(req_with_peer(
                Method::GET,
                "/api/v1/remote/pairing",
                lo,
                vec![
                    ("x-forwarded-for", "203.0.113.5"),
                    ("authorization", "Bearer 0123456789abcdef0123456789abcdef"),
                ],
            ))
            .await
            .unwrap();
        assert_eq!(res_pair_remote.status(), StatusCode::FORBIDDEN);
    }

    #[tokio::test]
    async fn disabled_remote_access_blocks_proxied_even_with_valid_token() {
        let app = build_router(test_state(false));
        let lo = SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), 51002);

        let res = app
            .clone()
            .oneshot(req_with_peer(
                Method::GET,
                "/api/v1/settings",
                lo,
                vec![
                    ("x-forwarded-for", "203.0.113.5"),
                    ("authorization", "Bearer 0123456789abcdef0123456789abcdef"),
                ],
            ))
            .await
            .unwrap();
        assert_eq!(res.status(), StatusCode::FORBIDDEN);

        // Origin CORS check accepts configured remote_public_url and Capacitor origins
        let cors_res = app
            .oneshot(req_with_peer(
                Method::OPTIONS,
                "/api/v1/settings",
                lo,
                vec![
                    ("origin", "https://crate.example.com"),
                    ("access-control-request-method", "GET"),
                ],
            ))
            .await
            .unwrap();
        assert_eq!(
            cors_res
                .headers()
                .get("access-control-allow-origin")
                .and_then(|v| v.to_str().ok()),
            Some("https://crate.example.com")
        );
    }

    #[test]
    fn is_allowed_origin_validates_loopback_ports() {
        let cfg = AppConfig::default();
        assert!(is_allowed_origin(
            &HeaderValue::from_static("http://localhost:5173"),
            &cfg
        ));
        assert!(is_allowed_origin(
            &HeaderValue::from_static("http://127.0.0.1:8080"),
            &cfg
        ));
        assert!(!is_allowed_origin(
            &HeaderValue::from_static("http://localhost:evil"),
            &cfg
        ));
        assert!(!is_allowed_origin(
            &HeaderValue::from_static("http://127.0.0.1:evil"),
            &cfg
        ));
        assert!(!is_allowed_origin(
            &HeaderValue::from_static("https://evil.example.com"),
            &cfg
        ));
    }
}
