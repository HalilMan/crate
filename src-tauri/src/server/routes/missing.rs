use crate::missing::diagnostics::{build_missing_diagnostics, MissingDiagnosticsResponse};
use crate::missing::diff::{compute_missing_scan, MissingScanResponse};
use crate::missing::radar::{compute_new_drops, dismiss_radar_drop, RadarResponse};
use crate::server::state::{ApiError, AppState};
use axum::extract::{Query, State};
use axum::Json;
use serde::Deserialize;

#[derive(Deserialize)]
pub struct RefreshQuery {
    pub refresh: Option<bool>,
}

pub async fn scan_missing(
    State(st): State<AppState>,
    Query(q): Query<RefreshQuery>,
) -> Result<Json<MissingScanResponse>, ApiError> {
    let res = compute_missing_scan(&st.catalog, q.refresh.unwrap_or(true)).await?;
    Ok(Json(res))
}

pub async fn get_missing_summary(
    State(st): State<AppState>,
) -> Result<Json<MissingScanResponse>, ApiError> {
    let res = compute_missing_scan(&st.catalog, false).await?;
    Ok(Json(res))
}

pub async fn get_missing_diagnostics(
    State(st): State<AppState>,
    Query(q): Query<RefreshQuery>,
) -> Result<Json<MissingDiagnosticsResponse>, ApiError> {
    let res = build_missing_diagnostics(&st.catalog, q.refresh.unwrap_or(false)).await?;
    Ok(Json(res))
}

pub async fn get_radar_new_drops(
    State(st): State<AppState>,
    Query(q): Query<RefreshQuery>,
) -> Result<Json<RadarResponse>, ApiError> {
    let res = compute_new_drops(&st.catalog, q.refresh.unwrap_or(false)).await?;
    Ok(Json(res))
}

pub async fn refresh_radar_new_drops(
    State(st): State<AppState>,
) -> Result<Json<RadarResponse>, ApiError> {
    let res = compute_new_drops(&st.catalog, true).await?;
    let _ = st.events.send(serde_json::json!({
        "type": "radar_new_drops",
        "data": { "count": res.releases.len() }
    }));
    Ok(Json(res))
}

#[derive(Deserialize)]
pub struct DismissRadarBody {
    pub release_id: String,
}

pub async fn dismiss_radar_release(
    State(st): State<AppState>,
    Json(body): Json<DismissRadarBody>,
) -> Result<Json<serde_json::Value>, ApiError> {
    dismiss_radar_drop(&st.db, &body.release_id).await?;
    Ok(Json(serde_json::json!({ "ok": true })))
}
