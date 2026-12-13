use crate::missing::diagnostics::{build_missing_diagnostics, MissingDiagnosticsResponse};
use crate::missing::diff::{compute_missing_scan, MissingScanResponse};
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
