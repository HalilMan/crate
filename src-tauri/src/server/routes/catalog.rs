use crate::catalog::playlist::{import_playlist_from_url, PlaylistImportResponse};
use crate::catalog::{
    CatalogAlbumDetail, CatalogArtistDetail, CatalogSearchResponse, HomeRecommendationsResponse,
};
use crate::server::state::{ApiError, AppState};
use axum::extract::{Path, Query, State};
use axum::Json;
use serde::Deserialize;

#[derive(Deserialize)]
pub struct ImportPlaylistBody {
    pub url: String,
}

pub async fn import_playlist(
    State(st): State<AppState>,
    Json(body): Json<ImportPlaylistBody>,
) -> Result<Json<PlaylistImportResponse>, ApiError> {
    let res = import_playlist_from_url(&st.catalog, &body.url).await?;
    Ok(Json(res))
}

#[derive(Deserialize)]
pub struct SearchQuery {
    pub q: String,
}

pub async fn search_catalog(
    State(st): State<AppState>,
    Query(query): Query<SearchQuery>,
) -> Result<Json<CatalogSearchResponse>, ApiError> {
    let res = st.catalog.search(&query.q).await?;
    Ok(Json(res))
}

pub async fn get_catalog_artist(
    State(st): State<AppState>,
    Path((provider, id)): Path<(String, String)>,
) -> Result<Json<CatalogArtistDetail>, ApiError> {
    let res = st.catalog.artist_detail(&provider, &id).await?;
    Ok(Json(res))
}

#[derive(Deserialize)]
pub struct CatalogAlbumQuery {
    pub local_album_id: Option<i64>,
}

pub async fn get_catalog_album(
    State(st): State<AppState>,
    Path((provider, id)): Path<(String, String)>,
    Query(q): Query<CatalogAlbumQuery>,
) -> Result<Json<CatalogAlbumDetail>, ApiError> {
    let res = st
        .catalog
        .album_detail_with_local_scope(&provider, &id, q.local_album_id)
        .await?;
    Ok(Json(res))
}

#[derive(Deserialize)]
pub struct RecommendationsQuery {
    pub refresh: Option<bool>,
}

pub async fn get_home_recommendations(
    State(st): State<AppState>,
    Query(q): Query<RecommendationsQuery>,
) -> Result<Json<HomeRecommendationsResponse>, ApiError> {
    let res = st
        .catalog
        .home_recommendations(q.refresh.unwrap_or(false))
        .await?;
    Ok(Json(res))
}
