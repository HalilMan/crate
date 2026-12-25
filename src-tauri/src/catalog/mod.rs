pub mod deezer;
pub mod itunes;
pub mod musicbrainz;
pub mod playlist;

use crate::db::Database;
use crate::library::pairs::load_all_album_pairs;
use crate::missing::diff::{
    album_titles_compatible, fuzzy_similarity, is_likely_same_title, normalize_title,
    strip_album_scoped_variants,
};
use anyhow::Result;
use chrono::Utc;
use deezer::DeezerClient;
use futures_util::future::join_all;
use itunes::{upscale_itunes_artwork, ItunesClient};
use musicbrainz::MusicBrainzClient;
use regex::Regex;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::future::Future;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

const CATALOG_HTTP_TIMEOUT: Duration = Duration::from_secs(5);
const CATALOG_HTTP_CONNECT_TIMEOUT: Duration = Duration::from_secs(3);
const CATALOG_REQ_TIMEOUT: Duration = Duration::from_secs(4);
const CATALOG_MB_TIMEOUT: Duration = Duration::from_secs(3);
const CATALOG_ARTIST_BG_HYDRATE_LIMIT: usize = 20;

pub const ALBUM_DETAIL_TTL_SECS: i64 = 7 * 24 * 3600;
pub const ALBUM_DETAIL_RECENT_TTL_SECS: i64 = 24 * 3600;
pub const ARTIST_DETAIL_TTL_SECS: i64 = 24 * 3600;
pub const ARTIST_RESOLVE_TTL_SECS: i64 = 7 * 24 * 3600;
pub const SEARCH_CACHE_TTL_SECS: i64 = 6 * 3600;

fn norm_cache_segment(s: &str) -> String {
    s.trim().to_ascii_lowercase()
}

pub(crate) fn album_detail_cache_key(provider: &str, id: &str) -> String {
    format!(
        "album_detail:{}:{}",
        norm_cache_segment(provider),
        norm_cache_segment(id)
    )
}

pub(crate) fn artist_detail_cache_key(provider: &str, id: &str) -> String {
    format!(
        "artist_detail_v2:{}:{}",
        norm_cache_segment(provider),
        norm_cache_segment(id)
    )
}

pub(crate) fn artist_resolve_cache_key(name: &str) -> String {
    format!("artist_resolve:{}", normalize_title(name))
}

pub(crate) fn search_cache_key(query: &str) -> String {
    let norm = query
        .trim()
        .to_lowercase()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    format!("search_v1:{}", norm)
}

fn album_detail_ttl_secs(release_date: Option<&str>) -> i64 {
    if let Some(raw) = release_date {
        let prefix = raw.trim().get(..10).unwrap_or(raw.trim());
        if let Ok(d) = chrono::NaiveDate::parse_from_str(prefix, "%Y-%m-%d") {
            let age_days = (Utc::now().date_naive() - d).num_days();
            if (0..=60).contains(&age_days) {
                return ALBUM_DETAIL_RECENT_TTL_SECS;
            }
        }
    }
    ALBUM_DETAIL_TTL_SECS
}

struct CachedEntry {
    payload_json: String,
    is_stale: bool,
}

async fn fetch_with_timeout<T>(dur: Duration, fut: impl Future<Output = Result<T>>) -> Option<T> {
    tokio::time::timeout(dur, fut).await.ok()?.ok()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CatalogArtistResult {
    pub provider: String,
    pub id: String,
    pub name: String,
    pub image_url: Option<String>,
    pub local_artist_id: Option<i64>,
    pub in_library: bool,
    pub track_discography: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CatalogAlbumResult {
    pub provider: String,
    pub id: String,
    pub title: String,
    pub artist_id: String,
    pub artist_name: String,
    pub cover_url: Option<String>,
    pub release_type: String,
    pub release_date: Option<String>,
    pub track_count: Option<i64>,
    pub explicit: bool,
    pub local_album_id: Option<i64>,
    pub owned_tracks: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CatalogTrackResult {
    pub provider: String,
    pub id: String,
    pub title: String,
    pub artist_name: String,
    pub album_id: String,
    pub album_title: String,
    pub cover_url: Option<String>,
    pub duration_ms: i64,
    pub track_number: i64,
    pub disc_number: i64,
    pub isrc: Option<String>,
    pub preview_url: Option<String>,
    pub explicit: bool,
    pub local_track_id: Option<i64>,
    pub local_quality_tier: Option<String>,
    pub local_codec: Option<String>,
    #[serde(default)]
    pub shared_from_album_id: Option<i64>,
    #[serde(default)]
    pub shared_from_album_title: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CatalogSearchResponse {
    pub query: String,
    pub corrected_query: Option<String>,
    pub artists: Vec<CatalogArtistResult>,
    pub albums: Vec<CatalogAlbumResult>,
    pub tracks: Vec<CatalogTrackResult>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CatalogArtistDetail {
    pub artist: CatalogArtistResult,
    pub albums: Vec<CatalogAlbumResult>,
    pub eps: Vec<CatalogAlbumResult>,
    pub singles: Vec<CatalogAlbumResult>,
    pub extras: Vec<CatalogAlbumResult>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CatalogAlbumDetail {
    pub album: CatalogAlbumResult,
    pub tracks: Vec<CatalogTrackResult>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HomeRecommendationItem {
    pub provider: String,
    pub id: String,
    pub title: String,
    pub artist_id: String,
    pub artist_name: String,
    pub cover_url: Option<String>,
    pub release_type: String,
    pub release_date: Option<String>,
    pub track_count: Option<i64>,
    pub explicit: bool,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HomeRecommendationsResponse {
    pub generated_at: i64,
    pub recommended: Vec<HomeRecommendationItem>,
    pub discography_gaps: Vec<HomeRecommendationItem>,
}

static RECOMMENDATION_ROTATION_COUNTER: std::sync::atomic::AtomicU64 =
    std::sync::atomic::AtomicU64::new(0);

/// Interleave recommendations across distinct artists so adjacent cards feature
/// different artists, then rotate by `seed` so each new session or refresh surfaces
/// fresh records rather than locking on the same first two covers.
pub fn rotate_recommendations(
    items: Vec<HomeRecommendationItem>,
    seed: u64,
) -> Vec<HomeRecommendationItem> {
    if items.len() <= 1 {
        return items;
    }

    let mut artist_order: Vec<String> = Vec::new();
    let mut buckets: HashMap<String, Vec<HomeRecommendationItem>> = HashMap::new();
    for item in items {
        let key = normalize_title(&item.artist_name);
        if !buckets.contains_key(&key) {
            artist_order.push(key.clone());
        }
        buckets.entry(key).or_default().push(item);
    }

    let mut interleaved: Vec<HomeRecommendationItem> = Vec::new();
    let mut round = 0usize;
    loop {
        let mut pushed = false;
        for key in &artist_order {
            if let Some(list) = buckets.get(key) {
                if round < list.len() {
                    interleaved.push(list[round].clone());
                    pushed = true;
                }
            }
        }
        if !pushed {
            break;
        }
        round += 1;
    }

    let len = interleaved.len();
    if len > 1 {
        let shift = (seed as usize) % len;
        interleaved.rotate_left(shift);
    }
    interleaved
}

pub fn filter_unowned_recommendations(
    items: Vec<HomeRecommendationItem>,
    owned_album_keys: &HashSet<String>,
    owned_catalog_ids: &HashSet<String>,
    limit: usize,
) -> Vec<HomeRecommendationItem> {
    let mut seen_ids: HashSet<String> = HashSet::new();
    let mut seen_keys: HashSet<String> = HashSet::new();
    let mut out = Vec::new();
    for item in items {
        if owned_catalog_ids.contains(&item.id) {
            continue;
        }
        let key = format!(
            "{}::{}",
            normalize_title(&item.artist_name),
            normalize_title(&item.title)
        );
        if owned_album_keys.contains(&key) {
            continue;
        }
        if !seen_ids.insert(item.id.clone()) || !seen_keys.insert(key) {
            continue;
        }
        out.push(item);
        if out.len() >= limit {
            break;
        }
    }
    out
}

#[derive(Clone)]
pub struct CatalogService {
    pub db: Database,
    pub deezer: DeezerClient,
    pub mb: MusicBrainzClient,
    pub itunes: ItunesClient,
    inflight_refreshes: Arc<Mutex<HashSet<String>>>,
}

struct InflightGuard {
    set: Arc<Mutex<HashSet<String>>>,
    key: String,
}

impl Drop for InflightGuard {
    fn drop(&mut self) {
        if let Ok(mut guard) = self.set.lock() {
            guard.remove(&self.key);
        }
    }
}

impl CatalogService {
    pub fn new(db: Database) -> Self {
        let http = reqwest::Client::builder()
            .user_agent("Crate/2.1 (local-music-manager)")
            .connect_timeout(CATALOG_HTTP_CONNECT_TIMEOUT)
            .timeout(CATALOG_HTTP_TIMEOUT)
            .build()
            .unwrap_or_default();
        Self {
            db,
            deezer: DeezerClient::new(http.clone()),
            mb: MusicBrainzClient::new(http.clone()),
            itunes: ItunesClient::new(http),
            inflight_refreshes: Arc::new(Mutex::new(HashSet::new())),
        }
    }

    fn begin_refresh_guard(&self, key: &str) -> Option<InflightGuard> {
        let mut guard = self.inflight_refreshes.lock().ok()?;
        if guard.insert(key.to_string()) {
            Some(InflightGuard {
                set: self.inflight_refreshes.clone(),
                key: key.to_string(),
            })
        } else {
            None
        }
    }

    async fn load_cached_album_details(
        &self,
        album_keys: Vec<String>,
    ) -> HashMap<String, CatalogAlbumDetail> {
        if album_keys.is_empty() {
            return HashMap::new();
        }
        let raw_entries: Vec<(String, String)> = self
            .db
            .run(move |conn| {
                let mut rows_out = Vec::new();
                for chunk in album_keys.chunks(900) {
                    let placeholders = chunk
                        .iter()
                        .enumerate()
                        .map(|(i, _)| format!("?{}", i + 1))
                        .collect::<Vec<_>>()
                        .join(",");
                    let sql = format!(
                        "SELECT cache_key, payload_json FROM catalog_cache WHERE cache_key IN ({})",
                        placeholders
                    );
                    let mut st = conn.prepare(&sql)?;
                    let params_ref: Vec<&dyn rusqlite::ToSql> =
                        chunk.iter().map(|s| s as &dyn rusqlite::ToSql).collect();
                    let rows = st.query_map(params_ref.as_slice(), |r| {
                        Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
                    })?;
                    for row in rows.flatten() {
                        rows_out.push(row);
                    }
                }
                Ok(rows_out)
            })
            .await
            .unwrap_or_default();

        // Deserialize JSON outside the SQLite mutex so concurrent DB calls never stall.
        let mut map = HashMap::with_capacity(raw_entries.len());
        for (k, json) in raw_entries {
            if let Ok(parsed) = serde_json::from_str::<CatalogAlbumDetail>(&json) {
                map.insert(k, parsed);
            }
        }
        map
    }

    async fn get_cached_entry(&self, key: &str) -> Option<CachedEntry> {
        let key = key.to_string();
        let now = Utc::now().timestamp();
        self.db
            .run(move |conn| {
                let res = conn.query_row(
                    "SELECT payload_json, expires_at FROM catalog_cache WHERE cache_key = ?1",
                    params![key],
                    |r| {
                        let payload_json: String = r.get(0)?;
                        let expires_at: i64 = r.get(1)?;
                        Ok(CachedEntry {
                            payload_json,
                            is_stale: expires_at <= now,
                        })
                    },
                );
                Ok(res.ok())
            })
            .await
            .ok()
            .flatten()
    }

    async fn get_cached(&self, key: &str) -> Option<String> {
        let entry = self.get_cached_entry(key).await?;
        if entry.is_stale {
            None
        } else {
            Some(entry.payload_json)
        }
    }

    async fn set_cached(&self, key: &str, provider: &str, payload_json: &str, ttl_secs: i64) {
        let key = key.to_string();
        let provider = provider.to_string();
        let payload = payload_json.to_string();
        let exp = Utc::now().timestamp() + ttl_secs;
        let _ = self
            .db
            .run(move |conn| {
                conn.execute(
                    "INSERT INTO catalog_cache (cache_key, provider, payload_json, expires_at)
                     VALUES (?1, ?2, ?3, ?4)
                     ON CONFLICT(cache_key) DO UPDATE SET payload_json = excluded.payload_json, expires_at = excluded.expires_at",
                    params![key, provider, payload, exp],
                )?;
                Ok(())
            })
            .await;
    }

    #[allow(dead_code)]
    pub async fn search(&self, raw_query: &str) -> Result<CatalogSearchResponse> {
        self.search_with_refresh(raw_query, false).await
    }

    pub async fn search_with_refresh(
        &self,
        raw_query: &str,
        force_refresh: bool,
    ) -> Result<CatalogSearchResponse> {
        let q = raw_query.trim().to_string();
        let cache_key = search_cache_key(&q);
        if !force_refresh {
            if let Some(entry) = self.get_cached_entry(&cache_key).await {
                if let Ok(mut parsed) = serde_json::from_str::<CatalogSearchResponse>(&entry.payload_json) {
                    if entry.is_stale {
                        if let Some(guard) = self.begin_refresh_guard(&cache_key) {
                            let svc = self.clone();
                            let q_bg = q.clone();
                            let k_bg = cache_key.clone();
                            tokio::spawn(async move {
                                let _guard = guard;
                                let _ = svc.fetch_and_cache_search(&q_bg, &k_bg).await;
                            });
                        }
                    }
                    parsed.query = q;
                    self.overlay_local_on_search_response(&mut parsed).await?;
                    return Ok(parsed);
                }
            }
        }

        let mut res = self.fetch_and_cache_search(&q, &cache_key).await?;
        self.overlay_local_on_search_response(&mut res).await?;
        Ok(res)
    }

    async fn fetch_and_cache_search(
        &self,
        q: &str,
        cache_key: &str,
    ) -> Result<CatalogSearchResponse> {
        let (dz_artists_res, dz_albums_res, dz_tracks_res) = tokio::join!(
            tokio::time::timeout(CATALOG_REQ_TIMEOUT, self.deezer.search_artists(q)),
            tokio::time::timeout(CATALOG_REQ_TIMEOUT, self.deezer.search_albums(q)),
            tokio::time::timeout(CATALOG_REQ_TIMEOUT, self.deezer.search_tracks(q))
        );

        let mut artists_raw = match dz_artists_res {
            Ok(Ok(v)) => v,
            Ok(Err(e)) => {
                tracing::warn!(query = %q, error = %e, "deezer search_artists failed");
                Vec::new()
            }
            Err(_) => {
                tracing::warn!(query = %q, "deezer search_artists timed out");
                Vec::new()
            }
        };
        let mut albums_raw = match dz_albums_res {
            Ok(Ok(v)) => v,
            Ok(Err(e)) => {
                tracing::warn!(query = %q, error = %e, "deezer search_albums failed");
                Vec::new()
            }
            Err(_) => {
                tracing::warn!(query = %q, "deezer search_albums timed out");
                Vec::new()
            }
        };
        let tracks_raw = match dz_tracks_res {
            Ok(Ok(v)) => v,
            Ok(Err(e)) => {
                tracing::warn!(query = %q, error = %e, "deezer search_tracks failed");
                Vec::new()
            }
            Err(_) => {
                tracing::warn!(query = %q, "deezer search_tracks timed out");
                Vec::new()
            }
        };

        // Fallback to iTunes if Deezer returned empty (e.g. underground or very fresh drop)
        let mut fallback_albums: Vec<CatalogAlbumResult> = Vec::new();
        let mut provider_tag = "deezer";
        if artists_raw.is_empty() && albums_raw.is_empty() && tracks_raw.is_empty() {
            if let Some(it) =
                fetch_with_timeout(CATALOG_REQ_TIMEOUT, self.itunes.search_albums(q)).await
            {
                provider_tag = "itunes";
                for item in it {
                    if let (Some(cid), Some(title), Some(artist)) =
                        (item.collection_id, item.collection_name, item.artist_name)
                    {
                        fallback_albums.push(CatalogAlbumResult {
                            provider: "itunes".to_string(),
                            id: cid.to_string(),
                            title,
                            artist_id: item.artist_id.unwrap_or(0).to_string(),
                            artist_name: artist,
                            cover_url: upscale_itunes_artwork(item.artwork_url100.as_deref()),
                            release_type: "album".to_string(),
                            release_date: item.release_date,
                            track_count: item.track_count,
                            explicit: item.collection_explicitness.as_deref() == Some("explicit"),
                            local_album_id: None,
                            owned_tracks: 0,
                        });
                    }
                }
            }
        }

        let artists: Vec<CatalogArtistResult> = artists_raw
            .drain(..)
            .map(|a| CatalogArtistResult {
                provider: "deezer".to_string(),
                id: a.id.to_string(),
                name: a.name,
                image_url: a.picture_xl.or(a.picture_big).or(a.picture_medium),
                local_artist_id: None,
                in_library: false,
                track_discography: false,
            })
            .collect();

        let mut albums: Vec<CatalogAlbumResult> = albums_raw
            .drain(..)
            .map(|alb| {
                let art_name = alb
                    .artist
                    .as_ref()
                    .map(|a| a.name.clone())
                    .unwrap_or_default();
                let art_id = alb
                    .artist
                    .as_ref()
                    .map(|a| a.id.to_string())
                    .unwrap_or_default();
                CatalogAlbumResult {
                    provider: "deezer".to_string(),
                    id: alb.id.to_string(),
                    title: alb.title,
                    artist_id: art_id,
                    artist_name: art_name,
                    cover_url: alb.cover_xl.or(alb.cover_big).or(alb.cover_medium),
                    release_type: normalize_record_type(alb.record_type.as_deref(), alb.nb_tracks),
                    release_date: alb.release_date,
                    track_count: alb.nb_tracks,
                    explicit: alb.explicit_lyrics.unwrap_or(false),
                    local_album_id: None,
                    owned_tracks: 0,
                }
            })
            .collect();
        albums.extend(fallback_albums);

        let tracks: Vec<CatalogTrackResult> = tracks_raw
            .into_iter()
            .map(|tr| {
                let art_name = tr.artist.map(|a| a.name).unwrap_or_default();
                let (alb_id, alb_title, cover_url) = tr
                    .album
                    .map(|a| (a.id.to_string(), a.title, a.cover_xl.or(a.cover_big)))
                    .unwrap_or_else(|| (String::new(), String::new(), None));
                CatalogTrackResult {
                    provider: "deezer".to_string(),
                    id: tr.id.to_string(),
                    title: tr.title,
                    artist_name: art_name,
                    album_id: alb_id,
                    album_title: alb_title,
                    cover_url,
                    duration_ms: tr.duration.unwrap_or(0) * 1000,
                    track_number: tr.track_position.unwrap_or(1),
                    disc_number: tr.disk_number.unwrap_or(1),
                    isrc: tr.isrc,
                    preview_url: tr.preview,
                    explicit: tr.explicit_lyrics.unwrap_or(false),
                    local_track_id: None,
                    local_quality_tier: None,
                    local_codec: None,
                    shared_from_album_id: None,
                    shared_from_album_title: None,
                }
            })
            .collect();

        let res = CatalogSearchResponse {
            query: q.to_string(),
            corrected_query: None,
            artists,
            albums,
            tracks,
        };

        if !res.artists.is_empty() || !res.albums.is_empty() || !res.tracks.is_empty() {
            if let Ok(json) = serde_json::to_string(&res) {
                self.set_cached(cache_key, provider_tag, &json, SEARCH_CACHE_TTL_SECS)
                    .await;
            }
        }

        Ok(res)
    }

    async fn overlay_local_on_search_response(
        &self,
        res: &mut CatalogSearchResponse,
    ) -> Result<()> {
        let bundle = self.load_local_lookup().await?;
        for art in &mut res.artists {
            let norm = normalize_title(&art.name);
            let found = bundle.artists.get(&norm);
            art.local_artist_id = found.map(|f| f.0);
            art.in_library = found.is_some();
            art.track_discography = found.map(|f| f.1).unwrap_or(false);
        }
        for alb in &mut res.albums {
            let key = format!(
                "{}::{}",
                normalize_title(&alb.artist_name),
                normalize_title(&alb.title)
            );
            let local_hit = bundle
                .album_by_catalog_id
                .get(&alb.id)
                .and_then(|id_v| bundle.albums.values().find(|(aid, _)| aid == id_v))
                .or_else(|| bundle.albums.get(&key));
            alb.local_album_id = local_hit.map(|h| h.0);
            alb.owned_tracks = local_hit.map(|h| h.1).unwrap_or(0);
        }
        for tr in &mut res.tracks {
            let matched = match_local_track(
                &bundle.tracks,
                None,
                &[],
                &tr.artist_name,
                None,
                if tr.album_title.is_empty() {
                    None
                } else {
                    Some(tr.album_title.as_str())
                },
                Some(tr.track_number),
                &tr.title,
                tr.isrc.as_deref(),
                tr.duration_ms,
            );
            tr.local_track_id = matched.as_ref().map(|m| m.id);
            tr.local_quality_tier = matched.as_ref().map(|m| m.quality_tier.clone());
            tr.local_codec = matched.as_ref().map(|m| m.codec.clone());
            tr.shared_from_album_id = None;
            tr.shared_from_album_title = None;
        }
        Ok(())
    }

    pub async fn resolve_artists_by_name(
        &self,
        raw_name: &str,
        force_refresh: bool,
    ) -> Result<Vec<CatalogArtistResult>> {
        let name = raw_name.trim().to_string();
        if name.is_empty() {
            return Ok(Vec::new());
        }
        let cache_key = artist_resolve_cache_key(&name);
        if !force_refresh {
            if let Some(entry) = self.get_cached_entry(&cache_key).await {
                if let Ok(mut parsed) =
                    serde_json::from_str::<Vec<CatalogArtistResult>>(&entry.payload_json)
                {
                    if entry.is_stale {
                        if let Some(guard) = self.begin_refresh_guard(&cache_key) {
                            let svc = self.clone();
                            let name_bg = name.clone();
                            let k_bg = cache_key.clone();
                            tokio::spawn(async move {
                                let _guard = guard;
                                let _ = svc.fetch_and_cache_artist_resolve(&name_bg, &k_bg).await;
                            });
                        }
                    }
                    let bundle = self.load_local_lookup().await?;
                    for art in &mut parsed {
                        let norm = normalize_title(&art.name);
                        let found = bundle.artists.get(&norm);
                        art.local_artist_id = found.map(|f| f.0);
                        art.in_library = found.is_some();
                        art.track_discography = found.map(|f| f.1).unwrap_or(false);
                    }
                    return Ok(parsed);
                }
            }
        }

        let mut list = self
            .fetch_and_cache_artist_resolve(&name, &cache_key)
            .await?;
        let bundle = self.load_local_lookup().await?;
        for art in &mut list {
            let norm = normalize_title(&art.name);
            let found = bundle.artists.get(&norm);
            art.local_artist_id = found.map(|f| f.0);
            art.in_library = found.is_some();
            art.track_discography = found.map(|f| f.1).unwrap_or(false);
        }
        Ok(list)
    }

    async fn fetch_and_cache_artist_resolve(
        &self,
        name: &str,
        cache_key: &str,
    ) -> Result<Vec<CatalogArtistResult>> {
        let hits = fetch_with_timeout(CATALOG_REQ_TIMEOUT, self.deezer.search_artists(name))
            .await
            .unwrap_or_default();
        let list: Vec<CatalogArtistResult> = hits
            .into_iter()
            .map(|a| CatalogArtistResult {
                provider: "deezer".to_string(),
                id: a.id.to_string(),
                name: a.name,
                image_url: a.picture_xl.or(a.picture_big).or(a.picture_medium),
                local_artist_id: None,
                in_library: false,
                track_discography: false,
            })
            .collect();
        if !list.is_empty() {
            if let Ok(json) = serde_json::to_string(&list) {
                self.set_cached(cache_key, "deezer", &json, ARTIST_RESOLVE_TTL_SECS)
                    .await;
            }
        }
        Ok(list)
    }

    #[allow(dead_code)]
    pub async fn artist_detail(&self, provider: &str, id: &str) -> Result<CatalogArtistDetail> {
        self.artist_detail_with_refresh(provider, id, false).await
    }

    pub async fn artist_detail_with_refresh(
        &self,
        provider: &str,
        id: &str,
        force_refresh: bool,
    ) -> Result<CatalogArtistDetail> {
        let norm_provider = norm_cache_segment(provider);
        let norm_id = norm_cache_segment(id);
        let cache_key = artist_detail_cache_key(&norm_provider, &norm_id);
        if !force_refresh {
            if let Some(entry) = self.get_cached_entry(&cache_key).await {
                if let Ok(mut parsed) =
                    serde_json::from_str::<CatalogArtistDetail>(&entry.payload_json)
                {
                    if entry.is_stale {
                        if let Some(guard) = self.begin_refresh_guard(&cache_key) {
                            let svc = self.clone();
                            let p_bg = norm_provider.clone();
                            let id_bg = norm_id.clone();
                            let k_bg = cache_key.clone();
                            tokio::spawn(async move {
                                let _guard = guard;
                                let _ = svc.fetch_and_cache_artist_detail(&p_bg, &id_bg, &k_bg).await;
                            });
                        }
                    }
                    self.overlay_local_on_artist_detail(&mut parsed).await?;
                    return Ok(parsed);
                }
            }
        }

        let mut detail = self
            .fetch_and_cache_artist_detail(&norm_provider, &norm_id, &cache_key)
            .await?;
        self.overlay_local_on_artist_detail(&mut detail).await?;
        Ok(detail)
    }

    async fn fetch_and_cache_artist_detail(
        &self,
        provider: &str,
        id: &str,
        cache_key: &str,
    ) -> Result<CatalogArtistDetail> {
        if provider != "deezer" {
            return Err(anyhow::anyhow!(
                "Artist detail is currently supported for Deezer (got '{}')",
                provider
            ));
        }

        let (info_res, albums_res) = tokio::join!(
            tokio::time::timeout(CATALOG_REQ_TIMEOUT, self.deezer.artist_info(id)),
            tokio::time::timeout(CATALOG_REQ_TIMEOUT, self.deezer.artist_albums(id)),
        );
        let info = info_res
            .map_err(|_| anyhow::anyhow!("Timed out fetching artist info from Deezer"))??;
        let raw_albums = albums_res
            .map_err(|_| anyhow::anyhow!("Timed out fetching artist albums from Deezer"))??;

        // Fetch MusicBrainz release groups with a tight timeout so a slow/rate-limited
        // MusicBrainz never stalls fast Deezer metadata.
        let mut mb_types: HashMap<String, (String, Vec<String>)> = HashMap::new();
        let mb_fut = async {
            let mb_art = self.mb.search_artist(&info.name).await.ok().flatten()?;
            self.mb.release_groups(&mb_art.id).await.ok()
        };
        if let Ok(Some(rgs)) = tokio::time::timeout(CATALOG_MB_TIMEOUT, mb_fut).await {
            for rg in rgs {
                let norm = normalize_title(&rg.title);
                if let Some(pt) = rg.primary_type {
                    mb_types.insert(norm, (pt.to_ascii_lowercase(), rg.secondary_types));
                }
            }
        }

        // Track raw Deezer record_type + whether MusicBrainz or title forced Extra classification
        struct CandidateMeta {
            album: CatalogAlbumResult,
            raw_record_type: Option<String>,
            mb_classified: bool,
            is_extra: bool,
        }

        // Deduplicate explicit/clean or duplicate editions (prefer explicit)
        let mut deduped: HashMap<String, CandidateMeta> = HashMap::new();
        for alb in raw_albums {
            let norm_t = normalize_title(&alb.title);
            let mut rtype = normalize_record_type(alb.record_type.as_deref(), alb.nb_tracks);
            let mut is_extra = rtype == "compilation" || is_extra_release_title(&alb.title);
            let mut mb_classified = false;
            if let Some((mb_primary, mb_sec)) = mb_types.get(&norm_t) {
                if mb_sec.iter().any(|s| {
                    matches!(
                        s.to_ascii_lowercase().as_str(),
                        "compilation" | "live" | "remix" | "dj-mix" | "mixtape/street"
                    )
                }) {
                    if s_is_non_studio(mb_sec) {
                        is_extra = true;
                        mb_classified = true;
                    }
                } else if mb_primary == "ep" {
                    rtype = "ep".to_string();
                    mb_classified = true;
                } else if mb_primary == "single" {
                    rtype = "single".to_string();
                    mb_classified = true;
                } else if mb_primary == "album" {
                    rtype = "album".to_string();
                    mb_classified = true;
                }
            }
            if is_extra {
                rtype = "compilation".to_string();
            }

            let candidate = CandidateMeta {
                album: CatalogAlbumResult {
                    provider: "deezer".to_string(),
                    id: alb.id.to_string(),
                    title: alb.title,
                    artist_id: id.to_string(),
                    artist_name: info.name.clone(),
                    cover_url: alb.cover_xl.or(alb.cover_big).or(alb.cover_medium),
                    release_type: rtype,
                    release_date: alb.release_date,
                    track_count: alb.nb_tracks.filter(|&n| n > 0),
                    explicit: alb.explicit_lyrics.unwrap_or(false),
                    local_album_id: None,
                    owned_tracks: 0,
                },
                raw_record_type: alb.record_type,
                mb_classified,
                is_extra,
            };

            match deduped.get(&norm_t) {
                Some(existing) if existing.album.explicit && !candidate.album.explicit => {}
                _ => {
                    deduped.insert(norm_t, candidate);
                }
            }
        }

        let mut all_metas: Vec<CandidateMeta> = deduped.into_values().collect();
        // Prioritize Albums -> EPs -> Singles -> Extras, newest first, for hydration
        all_metas.sort_by(|a, b| {
            let bucket = |rt: &str| match rt {
                "album" => 0u8,
                "ep" => 1,
                "single" => 2,
                _ => 3,
            };
            bucket(&a.album.release_type)
                .cmp(&bucket(&b.album.release_type))
                .then_with(|| b.album.release_date.cmp(&a.album.release_date))
        });

        // Hydrate track_count immediately from already-cached album details (zero network stall).
        let cached_keys: Vec<String> = all_metas
            .iter()
            .map(|m| album_detail_cache_key(&m.album.provider, &m.album.id))
            .collect();
        let cached_details = self.load_cached_album_details(cached_keys).await;

        let mut uncached_targets: Vec<(String, String)> = Vec::new();
        for meta in &mut all_metas {
            let k = album_detail_cache_key(&meta.album.provider, &meta.album.id);
            if let Some(full) = cached_details.get(&k) {
                let tc = full
                    .album
                    .track_count
                    .filter(|&n| n > 0)
                    .or_else(|| {
                        if !full.tracks.is_empty() {
                            Some(full.tracks.len() as i64)
                        } else {
                            None
                        }
                    });
                if tc.is_some() {
                    meta.album.track_count = tc;
                }
                if !meta.is_extra && !meta.mb_classified {
                    meta.album.release_type =
                        normalize_record_type(meta.raw_record_type.as_deref(), meta.album.track_count);
                }
            } else if uncached_targets.len() < CATALOG_ARTIST_BG_HYDRATE_LIMIT {
                uncached_targets.push((meta.album.provider.clone(), meta.album.id.clone()));
            }
        }

        // Warm uncached album details in the background so artist pages return fast
        // and never starve search / album requests behind the shared Deezer limiter.
        if !uncached_targets.is_empty() {
            let hydrate_key = format!("artist_hydrate:{}:{}", provider, id);
            if let Some(guard) = self.begin_refresh_guard(&hydrate_key) {
                let svc = self.clone();
                tokio::spawn(async move {
                    let _guard = guard;
                    for chunk in uncached_targets.chunks(4) {
                        let futs = chunk.iter().map(|(prov, aid)| {
                            let p = prov.clone();
                            let id_s = aid.clone();
                            let svc_ref = svc.clone();
                            async move {
                                let _ = fetch_with_timeout(
                                    CATALOG_REQ_TIMEOUT,
                                    svc_ref.get_or_fetch_album_detail_cached(&p, &id_s),
                                )
                                .await;
                            }
                        });
                        join_all(futs).await;
                    }
                });
            }
        }

        let mut albums = Vec::new();
        let mut eps = Vec::new();
        let mut singles = Vec::new();
        let mut extras = Vec::new();
        for meta in all_metas {
            if meta.is_extra {
                extras.push(meta.album);
                continue;
            }
            match meta.album.release_type.as_str() {
                "album" => albums.push(meta.album),
                "ep" => eps.push(meta.album),
                "single" => singles.push(meta.album),
                _ => extras.push(meta.album),
            }
        }
        let sort_desc = |v: &mut Vec<CatalogAlbumResult>| {
            v.sort_by(|a, b| b.release_date.cmp(&a.release_date));
        };
        sort_desc(&mut albums);
        sort_desc(&mut eps);
        sort_desc(&mut singles);
        sort_desc(&mut extras);

        let detail = CatalogArtistDetail {
            artist: CatalogArtistResult {
                provider: "deezer".to_string(),
                id: id.to_string(),
                name: info.name,
                image_url: info.picture_xl.or(info.picture_big).or(info.picture_medium),
                local_artist_id: None,
                in_library: false,
                track_discography: false,
            },
            albums,
            eps,
            singles,
            extras,
        };

        if let Ok(json) = serde_json::to_string(&detail) {
            self.set_cached(cache_key, provider, &json, ARTIST_DETAIL_TTL_SECS)
                .await;
        }
        Ok(detail)
    }

    pub async fn get_or_fetch_album_detail_cached(
        &self,
        provider: &str,
        id: &str,
    ) -> Result<CatalogAlbumDetail> {
        self.get_or_fetch_album_detail_with_refresh(provider, id, false)
            .await
    }

    pub async fn get_or_fetch_album_detail_with_refresh(
        &self,
        provider: &str,
        id: &str,
        force_refresh: bool,
    ) -> Result<CatalogAlbumDetail> {
        let norm_provider = norm_cache_segment(provider);
        let norm_id = norm_cache_segment(id);
        let cache_key = album_detail_cache_key(&norm_provider, &norm_id);
        if !force_refresh {
            if let Some(entry) = self.get_cached_entry(&cache_key).await {
                if let Ok(mut parsed) =
                    serde_json::from_str::<CatalogAlbumDetail>(&entry.payload_json)
                {
                    if parsed.album.track_count.unwrap_or(0) <= 0 && !parsed.tracks.is_empty() {
                        parsed.album.track_count = Some(parsed.tracks.len() as i64);
                    }
                    if entry.is_stale {
                        if let Some(guard) = self.begin_refresh_guard(&cache_key) {
                            let svc = self.clone();
                            let p_bg = norm_provider.clone();
                            let id_bg = norm_id.clone();
                            let k_bg = cache_key.clone();
                            tokio::spawn(async move {
                                let _guard = guard;
                                let _ = svc.fetch_and_cache_album_detail(&p_bg, &id_bg, &k_bg).await;
                            });
                        }
                    }
                    return Ok(parsed);
                }
            }
        }
        self.fetch_and_cache_album_detail(&norm_provider, &norm_id, &cache_key)
            .await
    }

    async fn fetch_and_cache_album_detail(
        &self,
        provider: &str,
        id: &str,
        cache_key: &str,
    ) -> Result<CatalogAlbumDetail> {
        let mut fetched = tokio::time::timeout(
            CATALOG_HTTP_TIMEOUT + Duration::from_secs(1),
            self.fetch_album_detail_uncached(provider, id),
        )
        .await
        .map_err(|_| anyhow::anyhow!("Timed out fetching album details from {}", provider))??;
        if fetched.album.track_count.unwrap_or(0) <= 0 && !fetched.tracks.is_empty() {
            fetched.album.track_count = Some(fetched.tracks.len() as i64);
        }
        let ttl = album_detail_ttl_secs(fetched.album.release_date.as_deref());
        if let Ok(json) = serde_json::to_string(&fetched) {
            self.set_cached(cache_key, provider, &json, ttl).await;
        }
        Ok(fetched)
    }

    #[allow(dead_code)]
    pub async fn album_detail(&self, provider: &str, id: &str) -> Result<CatalogAlbumDetail> {
        self.album_detail_with_options(provider, id, None, false)
            .await
    }

    #[allow(dead_code)]
    pub async fn album_detail_with_local_scope(
        &self,
        provider: &str,
        id: &str,
        scoped_local_album_id: Option<i64>,
    ) -> Result<CatalogAlbumDetail> {
        self.album_detail_with_options(provider, id, scoped_local_album_id, false)
            .await
    }

    pub async fn album_detail_with_options(
        &self,
        provider: &str,
        id: &str,
        scoped_local_album_id: Option<i64>,
        force_refresh: bool,
    ) -> Result<CatalogAlbumDetail> {
        let norm_id = norm_cache_segment(id);
        let mut detail = self
            .get_or_fetch_album_detail_with_refresh(provider, &norm_id, force_refresh)
            .await?;
        self.overlay_local_on_album_detail(&mut detail, &norm_id, scoped_local_album_id)
            .await?;
        Ok(detail)
    }

    async fn overlay_local_on_album_detail(
        &self,
        detail: &mut CatalogAlbumDetail,
        id: &str,
        scoped_local_album_id: Option<i64>,
    ) -> Result<()> {
        let bundle = self.load_local_lookup().await?;

        // Reset ownership fields before re-applying live local DB state
        detail.album.local_album_id = None;
        detail.album.owned_tracks = 0;
        for tr in &mut detail.tracks {
            tr.local_track_id = None;
            tr.local_quality_tier = None;
            tr.local_codec = None;
            tr.shared_from_album_id = None;
            tr.shared_from_album_title = None;
        }

        let key = format!(
            "{}::{}",
            normalize_title(&detail.album.artist_name),
            normalize_title(&detail.album.title)
        );
        let mut effective_local_album_id = scoped_local_album_id
            .or_else(|| bundle.album_by_catalog_id.get(id).copied())
            .or_else(|| bundle.albums.get(&key).map(|h| h.0));

        // Fallback for collab / alias / soundtrack folders (e.g. MFDOOM/Madvillainy, Kanye West/Watch The Throne Deluxe)
        if effective_local_album_id.is_none() {
            let mut title_hits: Vec<i64> = bundle
                .album_meta
                .iter()
                .filter(|(_, (_, title))| album_titles_compatible(title, &detail.album.title))
                .map(|(lid, _)| *lid)
                .collect();
            title_hits.sort_unstable();
            title_hits.dedup();
            if title_hits.len() == 1 {
                effective_local_album_id = Some(title_hits[0]);
            }
        }

        if let Some(lid) = effective_local_album_id {
            detail.album.local_album_id = Some(lid);
            if let Some((_, owned)) = bundle.albums.values().find(|(id_v, _)| *id_v == lid) {
                detail.album.owned_tracks = *owned;
            }
        } else if let Some((lid, owned)) = bundle.albums.get(&key) {
            detail.album.local_album_id = Some(*lid);
            detail.album.owned_tracks = *owned;
        }

        let paired_ids: Vec<i64> = effective_local_album_id
            .and_then(|lid| bundle.pair_map.get(&lid))
            .map(|v| v.iter().map(|(pid, _)| *pid).collect())
            .unwrap_or_default();

        let mut matched_owned = 0i64;
        for tr in &mut detail.tracks {
            if let Some(m) = match_local_track(
                &bundle.tracks,
                effective_local_album_id,
                &paired_ids,
                &tr.artist_name,
                Some(&detail.album.artist_name),
                Some(&detail.album.title),
                Some(tr.track_number),
                &tr.title,
                tr.isrc.as_deref(),
                tr.duration_ms,
            ) {
                tr.local_track_id = Some(m.id);
                tr.local_quality_tier = Some(m.quality_tier);
                tr.local_codec = Some(m.codec);
                if m.is_shared {
                    tr.shared_from_album_id = Some(m.album_id);
                    tr.shared_from_album_title = Some(m.album_title);
                }
                matched_owned += 1;
            }
        }
        let total = detail.album.track_count.unwrap_or(detail.tracks.len() as i64);
        if effective_local_album_id.is_some() {
            detail.album.owned_tracks = if total > 0 {
                matched_owned.min(total)
            } else {
                matched_owned
            };
        } else {
            detail.album.owned_tracks = detail.album.owned_tracks.max(matched_owned);
            if total > 0 {
                detail.album.owned_tracks = detail.album.owned_tracks.min(total);
            }
        }

        Ok(())
    }

    async fn fetch_album_detail_uncached(
        &self,
        provider: &str,
        id: &str,
    ) -> Result<CatalogAlbumDetail> {
        if provider == "itunes" {
            let items = self.itunes.lookup_album(id).await?;
            let col = items
                .iter()
                .find(|i| i.wrapper_type.as_deref() == Some("collection"))
                .cloned()
                .ok_or_else(|| anyhow::anyhow!("iTunes album not found"))?;
            let art_name = col.artist_name.unwrap_or_default();
            let alb_title = col.collection_name.unwrap_or_default();
            let cover = upscale_itunes_artwork(col.artwork_url100.as_deref());
            let tracks = items
                .into_iter()
                .filter(|i| i.wrapper_type.as_deref() == Some("track"))
                .map(|t| CatalogTrackResult {
                    provider: "itunes".to_string(),
                    id: t.track_id.unwrap_or(0).to_string(),
                    title: t.track_name.unwrap_or_default(),
                    artist_name: t.artist_name.unwrap_or_else(|| art_name.clone()),
                    album_id: id.to_string(),
                    album_title: alb_title.clone(),
                    cover_url: cover.clone(),
                    duration_ms: t.track_time_millis.unwrap_or(0),
                    track_number: t.track_number.unwrap_or(1),
                    disc_number: t.disc_number.unwrap_or(1),
                    isrc: None,
                    preview_url: t.preview_url,
                    explicit: t.track_explicitness.as_deref() == Some("explicit"),
                    local_track_id: None,
                    local_quality_tier: None,
                    local_codec: None,
                    shared_from_album_id: None,
                    shared_from_album_title: None,
                })
                .collect::<Vec<_>>();
            return Ok(CatalogAlbumDetail {
                album: CatalogAlbumResult {
                    provider: "itunes".to_string(),
                    id: id.to_string(),
                    title: alb_title,
                    artist_id: col.artist_id.unwrap_or(0).to_string(),
                    artist_name: art_name,
                    cover_url: cover,
                    release_type: "album".to_string(),
                    release_date: col.release_date,
                    track_count: col.track_count.or(Some(tracks.len() as i64)),
                    explicit: col.collection_explicitness.as_deref() == Some("explicit"),
                    local_album_id: None,
                    owned_tracks: 0,
                },
                tracks,
            });
        }

        let full = self.deezer.album_detail(id).await?;
        let art_name = full
            .artist
            .as_ref()
            .map(|a| a.name.clone())
            .unwrap_or_default();
        let art_id = full
            .artist
            .as_ref()
            .map(|a| a.id.to_string())
            .unwrap_or_default();
        let cover = full.cover_xl.clone().or(full.cover_big.clone());
        let tracks_raw = full.tracks.map(|l| l.data).unwrap_or_default();
        let tracks = tracks_raw
            .into_iter()
            .enumerate()
            .map(|(idx, t)| CatalogTrackResult {
                provider: "deezer".to_string(),
                id: t.id.to_string(),
                title: t.title,
                artist_name: t.artist.map(|a| a.name).unwrap_or_else(|| art_name.clone()),
                album_id: id.to_string(),
                album_title: full.title.clone(),
                cover_url: cover.clone(),
                duration_ms: t.duration.unwrap_or(0) * 1000,
                track_number: t.track_position.unwrap_or((idx + 1) as i64),
                disc_number: t.disk_number.unwrap_or(1),
                isrc: t.isrc,
                preview_url: t.preview,
                explicit: t.explicit_lyrics.unwrap_or(false),
                local_track_id: None,
                local_quality_tier: None,
                local_codec: None,
                shared_from_album_id: None,
                shared_from_album_title: None,
            })
            .collect();

        Ok(CatalogAlbumDetail {
            album: CatalogAlbumResult {
                provider: "deezer".to_string(),
                id: id.to_string(),
                title: full.title,
                artist_id: art_id,
                artist_name: art_name,
                cover_url: cover,
                release_type: normalize_record_type(full.record_type.as_deref(), full.nb_tracks),
                release_date: full.release_date,
                track_count: full.nb_tracks,
                explicit: full.explicit_lyrics.unwrap_or(false),
                local_album_id: None,
                owned_tracks: 0,
            },
            tracks,
        })
    }

    async fn overlay_local_on_artist_detail(&self, detail: &mut CatalogArtistDetail) -> Result<()> {
        let bundle = self.load_local_lookup().await?;
        detail.artist.local_artist_id = None;
        detail.artist.in_library = false;
        detail.artist.track_discography = false;
        let norm_art = normalize_title(&detail.artist.name);
        if let Some((lid, td)) = bundle.artists.get(&norm_art) {
            detail.artist.local_artist_id = Some(*lid);
            detail.artist.in_library = true;
            detail.artist.track_discography = *td;
        } else {
            let collapsed = norm_art.replace(' ', "");
            if let Some((_, (lid, td))) = bundle
                .artists
                .iter()
                .find(|(k, _)| k.replace(' ', "") == collapsed && !collapsed.is_empty())
            {
                detail.artist.local_artist_id = Some(*lid);
                detail.artist.in_library = true;
                detail.artist.track_discography = *td;
            }
        }

        // Batch-load all cached album tracklists from SQLite and deserialize outside the DB mutex
        let album_keys: Vec<String> = detail
            .albums
            .iter()
            .chain(detail.eps.iter())
            .chain(detail.singles.iter())
            .chain(detail.extras.iter())
            .map(|a| album_detail_cache_key(&a.provider, &a.id))
            .collect();

        let cached_details = self.load_cached_album_details(album_keys).await;

        let apply_alb = |list: &mut Vec<CatalogAlbumResult>| {
            for alb in list {
                alb.local_album_id = None;
                alb.owned_tracks = 0;
                let key = format!("{}::{}", norm_art, normalize_title(&alb.title));
                let mut folder_owned = 0i64;
                if let Some((lid, owned)) = bundle
                    .album_by_catalog_id
                    .get(&alb.id)
                    .and_then(|id_v| {
                        bundle
                            .albums
                            .values()
                            .find(|(aid, _)| aid == id_v)
                            .copied()
                    })
                    .or_else(|| bundle.albums.get(&key).copied())
                {
                    alb.local_album_id = Some(lid);
                    folder_owned = owned;
                }

                let paired_ids: Vec<i64> = alb
                    .local_album_id
                    .and_then(|lid| bundle.pair_map.get(&lid))
                    .map(|v| v.iter().map(|(pid, _)| *pid).collect())
                    .unwrap_or_default();

                let cache_k = album_detail_cache_key(&alb.provider, &alb.id);
                let mut track_matched = 0i64;
                if let Some(full) = cached_details.get(&cache_k) {
                    if alb.track_count.unwrap_or(0) <= 0 {
                        alb.track_count = full.album.track_count.filter(|&n| n > 0).or_else(|| {
                            if !full.tracks.is_empty() {
                                Some(full.tracks.len() as i64)
                            } else {
                                None
                            }
                        });
                    }
                    for tr in &full.tracks {
                        if match_local_track(
                            &bundle.tracks,
                            alb.local_album_id,
                            &paired_ids,
                            &tr.artist_name,
                            Some(&full.album.artist_name),
                            Some(&full.album.title),
                            Some(tr.track_number),
                            &tr.title,
                            tr.isrc.as_deref(),
                            tr.duration_ms,
                        )
                        .is_some()
                        {
                            track_matched += 1;
                        }
                    }
                }

                let total = alb.track_count.unwrap_or(0);
                let combined = track_matched.max(folder_owned);
                alb.owned_tracks = if total > 0 { combined.min(total) } else { combined };
            }
        };
        apply_alb(&mut detail.albums);
        apply_alb(&mut detail.eps);
        apply_alb(&mut detail.singles);
        apply_alb(&mut detail.extras);
        Ok(())
    }

    pub async fn home_recommendations(
        &self,
        force_refresh: bool,
    ) -> Result<HomeRecommendationsResponse> {
        const CACHE_KEY: &str = "home:recommendations_v1";
        const TTL_SECS: i64 = 6 * 3600;
        let now = Utc::now().timestamp();
        let rot_seed = RECOMMENDATION_ROTATION_COUNTER
            .fetch_add(1, std::sync::atomic::Ordering::Relaxed);

        let bundle = self.load_local_lookup().await?;
        let owned_album_keys: HashSet<String> = bundle.albums.keys().cloned().collect();
        let owned_catalog_ids: HashSet<String> =
            bundle.album_by_catalog_id.keys().cloned().collect();

        if !force_refresh {
            if let Some(raw) = self.get_cached(CACHE_KEY).await {
                if let Ok(mut parsed) = serde_json::from_str::<HomeRecommendationsResponse>(&raw) {
                    let rec_pool = filter_unowned_recommendations(
                        parsed.recommended,
                        &owned_album_keys,
                        &owned_catalog_ids,
                        16,
                    );
                    let mut rotated_recs = rotate_recommendations(rec_pool, rot_seed);
                    rotated_recs.truncate(12);
                    parsed.recommended = rotated_recs;

                    let gap_pool = filter_unowned_recommendations(
                        parsed.discography_gaps,
                        &owned_album_keys,
                        &owned_catalog_ids,
                        16,
                    );
                    let mut rotated_gaps = rotate_recommendations(gap_pool, rot_seed);
                    rotated_gaps.truncate(12);
                    parsed.discography_gaps = rotated_gaps;
                    return Ok(parsed);
                }
            }
        }

        // Pick up to 8 candidate seed artists (followed first, then most-collected) and rotate 4
        let mut seeds: Vec<(i64, String, Option<String>)> = self
            .db
            .run(|conn| {
                let mut st = conn.prepare(
                    "SELECT ar.id, ar.display_name, ar.deezer_id
                     FROM local_artists ar
                     LEFT JOIN (
                         SELECT artist_id, COUNT(*) AS track_cnt
                         FROM local_tracks
                         GROUP BY artist_id
                     ) tc ON tc.artist_id = ar.id
                     WHERE ar.is_local_only = 0
                     ORDER BY ar.track_discography DESC, COALESCE(tc.track_cnt, 0) DESC, ar.display_name COLLATE NOCASE ASC
                     LIMIT 8",
                )?;
                let rows = st.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?;
                Ok(rows.flatten().collect::<Vec<_>>())
            })
            .await?;

        if seeds.len() > 4 {
            let shift = (rot_seed as usize) % seeds.len();
            seeds.rotate_left(shift);
            seeds.truncate(4);
        }

        if seeds.is_empty() {
            return Ok(HomeRecommendationsResponse {
                generated_at: now,
                recommended: Vec::new(),
                discography_gaps: Vec::new(),
            });
        }

        // Resolve any missing deezer_ids concurrently with a tight per-request timeout.
        let seed_futs = seeds.into_iter().map(|(local_id, name, deezer_id)| async move {
            let resolved_id = match deezer_id {
                Some(did) if !did.is_empty() => Some(did),
                _ => {
                    let hits = self.resolve_artists_by_name(&name, false).await.ok();
                    if let Some(best) = hits.and_then(|v| v.into_iter().next()) {
                        let did = best.id;
                        let did_save = did.clone();
                        let _ = self
                            .db
                            .run(move |conn| {
                                conn.execute(
                                    "UPDATE local_artists SET deezer_id = ?1 WHERE id = ?2",
                                    params![did_save, local_id],
                                )?;
                                Ok(())
                            })
                            .await;
                        Some(did)
                    } else {
                        None
                    }
                }
            };
            (local_id, name, resolved_id)
        });

        let mut resolved_seeds: Vec<(i64, String, String)> = Vec::new();
        let mut seed_deezer_ids: HashSet<String> = HashSet::new();
        let mut seed_norm_names: HashSet<String> = HashSet::new();
        for (local_id, name, maybe_did) in join_all(seed_futs).await {
            seed_norm_names.insert(normalize_title(&name));
            if let Some(did) = maybe_did {
                seed_deezer_ids.insert(did.clone());
                resolved_seeds.push((local_id, name, did));
            }
        }

        if resolved_seeds.is_empty() {
            return Ok(HomeRecommendationsResponse {
                generated_at: now,
                recommended: Vec::new(),
                discography_gaps: Vec::new(),
            });
        }

        // Run Discography Gaps + Related Artists discovery concurrently.
        // Avoid calling heavy artist_detail() (MusicBrainz + 60-album hydration) on uncached seeds;
        // reuse cached artist_detail_v2 when present, otherwise hit Deezer artist_albums directly.
        let gap_futs = resolved_seeds.iter().take(4).map(|(_, seed_name, did)| {
            let seed_name = seed_name.clone();
            let did = did.clone();
            async move {
                let cache_key = artist_detail_cache_key("deezer", &did);
                if let Some(cached) = self.get_cached(&cache_key).await {
                    if let Ok(detail) = serde_json::from_str::<CatalogArtistDetail>(&cached) {
                        let mut cands = Vec::new();
                        cands.extend(detail.albums);
                        cands.extend(detail.eps);
                        cands.sort_by(|a, b| b.release_date.cmp(&a.release_date));
                        return (seed_name, did, cands);
                    }
                }
                let raw = fetch_with_timeout(CATALOG_REQ_TIMEOUT, self.deezer.artist_albums(&did))
                    .await
                    .unwrap_or_default();
                let mut cands: Vec<CatalogAlbumResult> = raw
                    .into_iter()
                    .filter(|a| !is_extra_release_title(&a.title))
                    .filter_map(|alb| {
                        let rt = normalize_record_type(alb.record_type.as_deref(), alb.nb_tracks);
                        if rt != "album" && rt != "ep" {
                            return None;
                        }
                        Some(CatalogAlbumResult {
                            provider: "deezer".to_string(),
                            id: alb.id.to_string(),
                            title: alb.title,
                            artist_id: did.clone(),
                            artist_name: alb
                                .artist
                                .map(|ar| ar.name)
                                .unwrap_or_else(|| seed_name.clone()),
                            cover_url: alb.cover_xl.or(alb.cover_big).or(alb.cover_medium),
                            release_type: rt,
                            release_date: alb.release_date,
                            track_count: alb.nb_tracks.filter(|&n| n > 0),
                            explicit: alb.explicit_lyrics.unwrap_or(false),
                            local_album_id: None,
                            owned_tracks: 0,
                        })
                    })
                    .collect();
                cands.sort_by(|a, b| b.release_date.cmp(&a.release_date));
                (seed_name, did, cands)
            }
        });

        let related_futs = resolved_seeds.iter().take(3).map(|(_, seed_name, did)| {
            let seed_name = seed_name.clone();
            let did = did.clone();
            async move {
                let list =
                    fetch_with_timeout(CATALOG_REQ_TIMEOUT, self.deezer.artist_related(&did))
                        .await
                        .unwrap_or_default();
                (seed_name, list)
            }
        });

        let (gap_results, related_results) = tokio::join!(join_all(gap_futs), join_all(related_futs));

        let mut raw_gaps: Vec<HomeRecommendationItem> = Vec::new();
        for (seed_name, _did, candidates) in gap_results {
            let mut added_for_artist = 0usize;
            for alb in candidates {
                let key = format!(
                    "{}::{}",
                    normalize_title(&alb.artist_name),
                    normalize_title(&alb.title)
                );
                if owned_album_keys.contains(&key) || owned_catalog_ids.contains(&alb.id) {
                    continue;
                }
                raw_gaps.push(HomeRecommendationItem {
                    provider: alb.provider,
                    id: alb.id,
                    title: alb.title,
                    artist_id: alb.artist_id,
                    artist_name: if alb.artist_name.is_empty() {
                        seed_name.clone()
                    } else {
                        alb.artist_name
                    },
                    cover_url: alb.cover_url,
                    release_type: alb.release_type,
                    release_date: alb.release_date,
                    track_count: alb.track_count,
                    explicit: alb.explicit,
                    reason: format!("Complete {}'s discography", seed_name),
                });
                added_for_artist += 1;
                if added_for_artist >= 3 {
                    break;
                }
            }
        }

        let mut related_queue: Vec<(String, String, String)> = Vec::new();
        let mut seen_rel_ids: HashSet<String> = HashSet::new();
        for (seed_name, rel_list) in related_results {
            let mut picked = 0usize;
            for rel in rel_list {
                let rel_id = rel.id.to_string();
                let rel_norm = normalize_title(&rel.name);
                if seed_deezer_ids.contains(&rel_id)
                    || seed_norm_names.contains(&rel_norm)
                    || !seen_rel_ids.insert(rel_id.clone())
                {
                    continue;
                }
                related_queue.push((rel_id, rel.name, seed_name.clone()));
                picked += 1;
                if picked >= 2 {
                    break;
                }
            }
        }

        // Fetch related artists' albums concurrently with tight per-request timeouts.
        let rel_album_futs = related_queue
            .into_iter()
            .take(6)
            .map(|(rel_id, rel_name, seed_name)| async move {
                let albums =
                    fetch_with_timeout(CATALOG_REQ_TIMEOUT, self.deezer.artist_albums(&rel_id))
                        .await
                        .unwrap_or_default();
                (rel_id, rel_name, seed_name, albums)
            });

        let mut raw_recs: Vec<HomeRecommendationItem> = Vec::new();
        for (rel_id, rel_name, seed_name, mut albums) in join_all(rel_album_futs).await {
            albums.retain(|a| {
                let rt = normalize_record_type(a.record_type.as_deref(), a.nb_tracks);
                rt == "album" || rt == "ep"
            });
            albums.sort_by(|a, b| b.release_date.cmp(&a.release_date));

            let mut added = 0usize;
            for alb in albums {
                let alb_id = alb.id.to_string();
                let key = format!(
                    "{}::{}",
                    normalize_title(&rel_name),
                    normalize_title(&alb.title)
                );
                if owned_album_keys.contains(&key) || owned_catalog_ids.contains(&alb_id) {
                    continue;
                }
                raw_recs.push(HomeRecommendationItem {
                    provider: "deezer".to_string(),
                    id: alb_id,
                    title: alb.title,
                    artist_id: rel_id.clone(),
                    artist_name: rel_name.clone(),
                    cover_url: alb.cover_xl.or(alb.cover_big).or(alb.cover_medium),
                    release_type: normalize_record_type(alb.record_type.as_deref(), alb.nb_tracks),
                    release_date: alb.release_date,
                    track_count: alb.nb_tracks,
                    explicit: alb.explicit_lyrics.unwrap_or(false),
                    reason: format!("Inspired by {}", seed_name),
                });
                added += 1;
                if added >= 2 {
                    break;
                }
            }
        }

        let recommended_pool =
            filter_unowned_recommendations(raw_recs, &owned_album_keys, &owned_catalog_ids, 16);
        let gaps_pool =
            filter_unowned_recommendations(raw_gaps, &owned_album_keys, &owned_catalog_ids, 16);

        let cache_payload = HomeRecommendationsResponse {
            generated_at: now,
            recommended: recommended_pool.clone(),
            discography_gaps: gaps_pool.clone(),
        };

        if !cache_payload.recommended.is_empty() || !cache_payload.discography_gaps.is_empty() {
            if let Ok(json) = serde_json::to_string(&cache_payload) {
                self.set_cached(CACHE_KEY, "deezer", &json, TTL_SECS).await;
            }
        }

        let mut recommended = rotate_recommendations(recommended_pool, rot_seed);
        recommended.truncate(12);
        let mut discography_gaps = rotate_recommendations(gaps_pool, rot_seed);
        discography_gaps.truncate(12);

        Ok(HomeRecommendationsResponse {
            generated_at: now,
            recommended,
            discography_gaps,
        })
    }

    pub async fn load_local_lookup(&self) -> Result<LocalLookupBundle> {
        self.db
            .run(|conn| {
                let mut artists = HashMap::new();
                {
                    let mut st = conn.prepare(
                        "SELECT id, display_name, folder_name, track_discography FROM local_artists",
                    )?;
                    let rows = st.query_map([], |r| {
                        Ok((
                            r.get::<_, i64>(0)?,
                            r.get::<_, String>(1)?,
                            r.get::<_, String>(2)?,
                            r.get::<_, i64>(3)? != 0,
                        ))
                    })?;
                    for (id, disp, fold, td) in rows.flatten() {
                        artists.insert(normalize_title(&disp), (id, td));
                        artists.insert(normalize_title(&fold), (id, td));
                    }
                }

                let mut albums = HashMap::new();
                let mut album_by_catalog_id = HashMap::new();
                let mut album_meta = HashMap::new();
                {
                    let mut st = conn.prepare(
                        "SELECT al.id, ar.id, ar.display_name, al.title, al.owned_tracks, al.catalog_id
                         FROM local_albums al JOIN local_artists ar ON ar.id = al.artist_id",
                    )?;
                    let rows = st.query_map([], |r| {
                        Ok((
                            r.get::<_, i64>(0)?,
                            r.get::<_, i64>(1)?,
                            r.get::<_, String>(2)?,
                            r.get::<_, String>(3)?,
                            r.get::<_, i64>(4)?,
                            r.get::<_, Option<String>>(5)?,
                        ))
                    })?;
                    for (id, art_id, ar, al, owned, cid) in rows.flatten() {
                        albums.insert(
                            format!("{}::{}", normalize_title(&ar), normalize_title(&al)),
                            (id, owned),
                        );
                        album_meta.insert(id, (art_id, al));
                        if let Some(c) = cid.filter(|s| !s.is_empty()) {
                            album_by_catalog_id.insert(c, id);
                        }
                    }
                }

                let mut tracks = Vec::new();
                {
                    let mut st = conn.prepare(
                        "SELECT t.id, t.album_id, t.artist_id, ar.display_name, al.title, t.track_number, t.title, t.isrc, t.duration_ms, t.quality_tier, t.codec
                         FROM local_tracks t
                         JOIN local_artists ar ON ar.id = t.artist_id
                         JOIN local_albums al ON al.id = t.album_id",
                    )?;
                    let rows = st.query_map([], |r| {
                        let raw_title: String = r.get(6)?;
                        let album_title: String = r.get(4)?;
                        Ok(LocalTrackLookup {
                            id: r.get(0)?,
                            album_id: r.get(1)?,
                            artist_id: r.get(2)?,
                            norm_artist: normalize_title(&r.get::<_, String>(3)?),
                            norm_album: normalize_title(&album_title),
                            album_title,
                            track_number: r.get(5)?,
                            norm_title: normalize_title(&raw_title),
                            raw_title,
                            isrc: r.get(7)?,
                            duration_ms: r.get(8)?,
                            quality_tier: r.get(9)?,
                            codec: r.get(10)?,
                        })
                    })?;
                    for r in rows.flatten() {
                        tracks.push(r);
                    }
                }

                let (pair_map, _) = load_all_album_pairs(conn).unwrap_or_default();

                Ok(LocalLookupBundle {
                    artists,
                    albums,
                    album_by_catalog_id,
                    album_meta,
                    pair_map,
                    tracks,
                })
            })
            .await
    }
}

#[derive(Debug, Clone)]
pub struct LocalLookupBundle {
    pub artists: HashMap<String, (i64, bool)>,
    pub albums: HashMap<String, (i64, i64)>,
    pub album_by_catalog_id: HashMap<String, i64>,
    pub album_meta: HashMap<i64, (i64, String)>,
    pub pair_map: HashMap<i64, Vec<(i64, bool)>>,
    pub tracks: Vec<LocalTrackLookup>,
}

#[derive(Debug, Clone)]
pub struct LocalTrackLookup {
    pub id: i64,
    pub album_id: i64,
    #[allow(dead_code)]
    pub artist_id: i64,
    pub norm_artist: String,
    pub album_title: String,
    pub norm_album: String,
    pub track_number: Option<i64>,
    pub raw_title: String,
    pub norm_title: String,
    pub isrc: Option<String>,
    pub duration_ms: Option<i64>,
    pub quality_tier: String,
    pub codec: String,
}

#[derive(Debug, Clone)]
pub struct LocalTrackMatch {
    pub id: i64,
    pub album_id: i64,
    pub album_title: String,
    pub quality_tier: String,
    pub codec: String,
    pub is_shared: bool,
}

fn artists_match(local_norm_artist: &str, target_norm_artist: &str) -> bool {
    if local_norm_artist.is_empty() || target_norm_artist.is_empty() {
        return false;
    }
    let lc = local_norm_artist.replace(' ', "");
    let tc = target_norm_artist.replace(' ', "");
    (!lc.is_empty() && lc == tc)
        || is_likely_same_title(local_norm_artist, target_norm_artist)
        || target_norm_artist.contains(local_norm_artist)
        || local_norm_artist.contains(target_norm_artist)
}

fn variant_keyword_regex() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"(?i)\b(remix(es)?|instrumental(s)?|acapella|a cappella|sped up|slowed|live|acoustic|demo)\b").unwrap()
    })
}

pub(crate) fn is_extra_release_title(title: &str) -> bool {
    static PAREN_RE: OnceLock<Regex> = OnceLock::new();
    static PHRASE_RE: OnceLock<Regex> = OnceLock::new();
    let paren = PAREN_RE.get_or_init(|| {
        Regex::new(r"(?i)(\(\s*[^)]*\b(remix(es)?|instrumental(s)?|live|acapella|a cappella|karaoke|sped up|slowed|commentary)\b[^)]*\)|\[\s*[^\]]*\b(remix(es)?|instrumental(s)?|live|acapella|a cappella|karaoke|sped up|slowed|commentary)\b[^\]]*\])").unwrap()
    });
    let phrase = PHRASE_RE.get_or_init(|| {
        Regex::new(r"(?i)\b(remixes|remix album|instrumentals|live at|live from|live in)\b").unwrap()
    });
    paren.is_match(title) || phrase.is_match(title)
}

fn match_within_album_tracks(
    album_tracks: &[&LocalTrackLookup],
    track_number: Option<i64>,
    title: &str,
    n_title: &str,
    b_title: &str,
    isrc: Option<&str>,
    duration_ms: i64,
    is_shared: bool,
) -> Option<LocalTrackMatch> {
    let to_match = |l: &LocalTrackLookup| LocalTrackMatch {
        id: l.id,
        album_id: l.album_id,
        album_title: l.album_title.clone(),
        quality_tier: l.quality_tier.clone(),
        codec: l.codec.clone(),
        is_shared,
    };

    // 1. Exact ISRC
    if let Some(code) = isrc.filter(|s| !s.is_empty()) {
        if let Some(hit) = album_tracks
            .iter()
            .find(|l| l.isrc.as_deref().map(|s| s.eq_ignore_ascii_case(code)).unwrap_or(false))
        {
            return Some(to_match(hit));
        }
    }

    // 2. Exact normalized title match — NO duration rejection (handles CD/vinyl vs streaming drift!)
    if !n_title.is_empty() {
        if let Some(hit) = album_tracks.iter().find(|l| l.norm_title == n_title) {
            return Some(to_match(hit));
        }
    }

    // 3. Exact raw trimmed case-insensitive match when normalized title is empty (e.g. "?????" or "?") — NO duration rejection
    if n_title.is_empty() && !title.trim().is_empty() {
        let trimmed = title.trim();
        if let Some(hit) = album_tracks
            .iter()
            .find(|l| l.raw_title.trim().eq_ignore_ascii_case(trimmed))
        {
            return Some(to_match(hit));
        }
    }

    // 4. Relaxed stripped base-title match (ignores (Live ...), (Remix), + Artist, feat.) without duration gate if exact base title + same track_number
    if !b_title.is_empty() {
        if let Some(tn) = track_number.filter(|&n| n > 0) {
            if let Some(hit) = album_tracks.iter().find(|l| {
                l.track_number == Some(tn) && strip_album_scoped_variants(&l.raw_title) == b_title
            }) {
                return Some(to_match(hit));
            }
        }
        // Stripped base title exact match within ±6s (when duration available)
        if let Some(hit) = album_tracks.iter().find(|l| {
            let b_local = strip_album_scoped_variants(&l.raw_title);
            if b_local != b_title {
                return false;
            }
            match (l.duration_ms.filter(|&d| d > 0), duration_ms > 0) {
                (Some(ldur), true) => (ldur - duration_ms).abs() <= 6000,
                _ => true,
            }
        }) {
            return Some(to_match(hit));
        }
    }

    // 5. Same track_number + duration within ±5s (fixes symbol-only tracks like ????? vs _____, censored tracks, localized titles)
    if let Some(tn) = track_number.filter(|&n| n > 0) {
        if duration_ms > 0 {
            if let Some(hit) = album_tracks.iter().find(|l| {
                l.track_number == Some(tn)
                    && l.duration_ms
                        .map(|ldur| ldur > 0 && (ldur - duration_ms).abs() <= 5000)
                        .unwrap_or(false)
            }) {
                return Some(to_match(hit));
            }
        }
    }

    // 6. Prefix match + duration within ±2s
    if duration_ms > 0 && !b_title.is_empty() && b_title.len() >= 3 {
        if let Some(hit) = album_tracks.iter().find(|l| {
            let b_local = strip_album_scoped_variants(&l.raw_title);
            if b_local.len() < 3 {
                return false;
            }
            let prefix_ok = b_local.starts_with(b_title) || b_title.starts_with(&b_local);
            prefix_ok
                && l.duration_ms
                    .map(|ldur| ldur > 0 && (ldur - duration_ms).abs() <= 2000)
                    .unwrap_or(false)
        }) {
            return Some(to_match(hit));
        }
    }

    // 7. Fuzzy normalized / stripped title + duration within ±6s
    if !b_title.is_empty() {
        if let Some(hit) = album_tracks.iter().find(|l| {
            let b_local = strip_album_scoped_variants(&l.raw_title);
            let title_ok = is_likely_same_title(&l.norm_title, n_title)
                || (!b_local.is_empty() && fuzzy_similarity(&b_local, b_title) >= 0.84);
            if !title_ok {
                return false;
            }
            match (l.duration_ms.filter(|&d| d > 0), duration_ms > 0) {
                (Some(ldur), true) => (ldur - duration_ms).abs() <= 6000,
                _ => true,
            }
        }) {
            return Some(to_match(hit));
        }
    }

    None
}

pub fn match_local_track(
    locals: &[LocalTrackLookup],
    scoped_local_album_id: Option<i64>,
    paired_album_ids: &[i64],
    artist: &str,
    album_artist: Option<&str>,
    album_title: Option<&str>,
    track_number: Option<i64>,
    title: &str,
    isrc: Option<&str>,
    duration_ms: i64,
) -> Option<LocalTrackMatch> {
    let n_title = normalize_title(title);
    let b_title = strip_album_scoped_variants(title);

    // Phase 1: Album-scoped match (NO artist name equality required — fixes collab/alias/soundtrack folders!)
    if let Some(aid) = scoped_local_album_id {
        let scoped: Vec<&LocalTrackLookup> =
            locals.iter().filter(|l| l.album_id == aid).collect();
        if let Some(hit) = match_within_album_tracks(
            &scoped,
            track_number,
            title,
            &n_title,
            &b_title,
            isrc,
            duration_ms,
            false,
        ) {
            return Some(hit);
        }
    }

    // Phase 2: Noctis Paired-Album Shared Ownership (NO artist name equality required!)
    if !paired_album_ids.is_empty() {
        let paired: Vec<&LocalTrackLookup> = locals
            .iter()
            .filter(|l| paired_album_ids.contains(&l.album_id))
            .collect();
        if let Some(hit) = match_within_album_tracks(
            &paired,
            track_number,
            title,
            &n_title,
            &b_title,
            isrc,
            duration_ms,
            true,
        ) {
            return Some(hit);
        }
    }

    // Phase 3: Global artist-scoped cross-release fallback (e.g. Fancy That inside Fancy Some More)
    // (a) Exact ISRC
    if let Some(code) = isrc.filter(|s| !s.is_empty()) {
        if let Some(hit) = locals
            .iter()
            .find(|l| l.isrc.as_deref().map(|s| s.eq_ignore_ascii_case(code)).unwrap_or(false))
        {
            return Some(LocalTrackMatch {
                id: hit.id,
                album_id: hit.album_id,
                album_title: hit.album_title.clone(),
                quality_tier: hit.quality_tier.clone(),
                codec: hit.codec.clone(),
                is_shared: false,
            });
        }
    }

    let n_art = normalize_title(artist);
    let n_alb_art = album_artist.map(normalize_title).unwrap_or_default();
    let artist_ok = |l: &LocalTrackLookup| {
        artists_match(&l.norm_artist, &n_art)
            || (!n_alb_art.is_empty() && artists_match(&l.norm_artist, &n_alb_art))
    };
    let n_alb = album_title.map(normalize_title).unwrap_or_default();
    let target_is_variant = variant_keyword_regex().is_match(&n_title);
    let target_alb_is_variant = variant_keyword_regex().is_match(&n_alb);

    // (b) Same artist + same normalized album + exact track_number + duration within ±5s
    if let Some(tn) = track_number.filter(|&n| n > 0) {
        if !n_alb.is_empty() && duration_ms > 0 {
            for l in locals {
                if !artist_ok(l) || l.track_number != Some(tn) {
                    continue;
                }
                if l.norm_album.is_empty()
                    || !is_likely_same_title(&l.norm_album, &n_alb)
                    || variant_keyword_regex().is_match(&l.norm_album) != target_alb_is_variant
                {
                    continue;
                }
                if !n_title.is_empty()
                    && !l.norm_title.is_empty()
                    && variant_keyword_regex().is_match(&l.norm_title) != target_is_variant
                {
                    continue;
                }
                if let Some(ldur) = l.duration_ms.filter(|&d| d > 0) {
                    if (ldur - duration_ms).abs() <= 5000 {
                        return Some(LocalTrackMatch {
                            id: l.id,
                            album_id: l.album_id,
                            album_title: l.album_title.clone(),
                            quality_tier: l.quality_tier.clone(),
                            codec: l.codec.clone(),
                            is_shared: false,
                        });
                    }
                }
            }
        }
    }

    // (c) Raw trimmed case-insensitive match when normalize_title is empty
    if n_title.is_empty() && !title.trim().is_empty() {
        let trimmed_target = title.trim();
        for l in locals {
            if !artist_ok(l) {
                continue;
            }
            if !n_alb.is_empty()
                && !l.norm_album.is_empty()
                && variant_keyword_regex().is_match(&l.norm_album) != target_alb_is_variant
            {
                continue;
            }
            if l.raw_title.trim().eq_ignore_ascii_case(trimmed_target) {
                if let Some(ldur) = l.duration_ms.filter(|&d| d > 0) {
                    if duration_ms > 0 && (ldur - duration_ms).abs() > 6000 {
                        continue;
                    }
                }
                return Some(LocalTrackMatch {
                    id: l.id,
                    album_id: l.album_id,
                    album_title: l.album_title.clone(),
                    quality_tier: l.quality_tier.clone(),
                    codec: l.codec.clone(),
                    is_shared: false,
                });
            }
        }
    }

    // (d) Normalized / fuzzy title + duration within ±6s
    if n_title.is_empty() {
        return None;
    }
    for l in locals {
        if !artist_ok(l) {
            continue;
        }
        if variant_keyword_regex().is_match(&l.norm_title) != target_is_variant {
            continue;
        }
        if is_likely_same_title(&l.norm_title, &n_title) {
            if let Some(ldur) = l.duration_ms {
                if duration_ms > 0 && (ldur - duration_ms).abs() > 6000 {
                    continue;
                }
            }
            return Some(LocalTrackMatch {
                id: l.id,
                album_id: l.album_id,
                album_title: l.album_title.clone(),
                quality_tier: l.quality_tier.clone(),
                codec: l.codec.clone(),
                is_shared: false,
            });
        }
    }
    None
}

fn normalize_record_type(raw: Option<&str>, nb_tracks: Option<i64>) -> String {
    match raw.map(|s| s.to_ascii_lowercase()).as_deref() {
        Some("ep") => "ep".to_string(),
        Some("single") => "single".to_string(),
        Some("compile") | Some("compilation") => "compilation".to_string(),
        Some("album") => {
            if nb_tracks.unwrap_or(10) <= 2 {
                "single".to_string()
            } else if nb_tracks.unwrap_or(10) <= 6 {
                "ep".to_string()
            } else {
                "album".to_string()
            }
        }
        _ => "album".to_string(),
    }
}

fn s_is_non_studio(sec: &[String]) -> bool {
    let set: HashSet<String> = sec.iter().map(|s| s.to_ascii_lowercase()).collect();
    set.contains("compilation") || set.contains("live") || set.contains("remix")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_remix_instrumental_and_live_titles_as_extras() {
        assert!(is_extra_release_title("to hell with it (Remixes)"));
        assert!(is_extra_release_title("Heaven Knows (Remix)"));
        assert!(is_extra_release_title("Fancy That [Instrumental]"));
        assert!(is_extra_release_title("Live at Royal Albert Hall"));
        assert!(is_extra_release_title("Concert (Live)"));

        assert!(!is_extra_release_title("to hell with it"));
        assert!(!is_extra_release_title("Fancy That"));
        assert!(!is_extra_release_title("Fancy Some More"));
        assert!(!is_extra_release_title("Live Forever"));
    }

    #[test]
    fn matches_fancy_that_tracks_from_fancy_some_more_without_matching_remixes() {
        let locals = vec![
            LocalTrackLookup {
                id: 1,
                album_id: 10,
                artist_id: 1,
                norm_artist: "pinkpantheress".to_string(),
                album_title: "Fancy Some More".to_string(),
                norm_album: "fancy some more".to_string(),
                track_number: Some(2),
                raw_title: "Illegal".to_string(),
                norm_title: "illegal".to_string(),
                isrc: None,
                duration_ms: Some(150_000),
                quality_tier: "cd_verified".to_string(),
                codec: "flac".to_string(),
            },
            LocalTrackLookup {
                id: 2,
                album_id: 10,
                artist_id: 1,
                norm_artist: "pinkpantheress".to_string(),
                album_title: "Fancy Some More".to_string(),
                norm_album: "fancy some more".to_string(),
                track_number: Some(12),
                raw_title: "Illegal (Nia Archives Remix)".to_string(),
                norm_title: "illegal nia archives remix".to_string(),
                isrc: None,
                duration_ms: Some(180_000),
                quality_tier: "cd_verified".to_string(),
                codec: "flac".to_string(),
            },
        ];

        assert!(match_local_track(
            &locals,
            None,
            &[],
            "PinkPantheress",
            Some("PinkPantheress"),
            Some("Fancy That"),
            Some(2),
            "Illegal",
            None,
            150_000
        )
        .is_some());
        assert!(match_local_track(
            &locals,
            None,
            &[],
            "PinkPantheress",
            Some("PinkPantheress"),
            Some("Fancy Some More"),
            Some(12),
            "Illegal (Nia Archives Remix)",
            None,
            180_000
        )
        .is_some());
        assert!(match_local_track(
            &locals,
            None,
            &[],
            "PinkPantheress",
            Some("PinkPantheress"),
            Some("Fancy Some More"),
            Some(9),
            "Girl Like Me (Remix)",
            None,
            160_000
        )
        .is_none());
        // Original track not in locals must NOT match a remix
        let remix_only = vec![locals[1].clone()];
        assert!(match_local_track(
            &remix_only,
            None,
            &[],
            "PinkPantheress",
            Some("PinkPantheress"),
            Some("Fancy That"),
            Some(2),
            "Illegal",
            None,
            180_000
        )
        .is_none());
    }

    #[test]
    fn matches_symbol_and_censored_tracks_via_album_track_number_and_raw_fallback() {
        let locals = vec![
            LocalTrackLookup {
                id: 42,
                album_id: 7,
                artist_id: 2,
                norm_artist: "che".to_string(),
                album_title: "closed captions".to_string(),
                norm_album: "closed captions".to_string(),
                track_number: Some(4),
                raw_title: "_____".to_string(),
                norm_title: "".to_string(),
                isrc: None,
                duration_ms: Some(142_000),
                quality_tier: "cd_verified".to_string(),
                codec: "flac".to_string(),
            },
            LocalTrackLookup {
                id: 43,
                album_id: 8,
                artist_id: 2,
                norm_artist: "che".to_string(),
                album_title: "Sayso Says".to_string(),
                norm_album: "sayso says".to_string(),
                track_number: Some(6),
                raw_title: "i <3 seals".to_string(),
                norm_title: "i 3 seals".to_string(),
                isrc: None,
                duration_ms: Some(128_000),
                quality_tier: "cd_verified".to_string(),
                codec: "flac".to_string(),
            },
            LocalTrackLookup {
                id: 44,
                album_id: 9,
                artist_id: 2,
                norm_artist: "che".to_string(),
                album_title: "single q".to_string(),
                norm_album: "single q".to_string(),
                track_number: Some(1),
                raw_title: "?????".to_string(),
                norm_title: "".to_string(),
                isrc: None,
                duration_ms: Some(115_000),
                quality_tier: "cd_verified".to_string(),
                codec: "flac".to_string(),
            },
        ];

        // (b) Catalog "?????" matches local "_____" via same album + track_number + ±5s duration
        let hit = match_local_track(
            &locals,
            Some(7),
            &[],
            "Che",
            Some("Che"),
            Some("closed captions"),
            Some(4),
            "?????",
            None,
            144_500,
        );
        assert_eq!(hit.as_ref().map(|m| m.id), Some(42));

        // Censored title / symbol title on same album+track matches when within ±5s
        let hit2 = match_local_track(
            &locals,
            Some(8),
            &[],
            "Che",
            Some("Che"),
            Some("Sayso Says"),
            Some(6),
            "i love seals",
            None,
            130_000,
        );
        assert_eq!(hit2.as_ref().map(|m| m.id), Some(43));

        // Different track_number or >5s duration mismatch must NOT match via rule (b)
        assert!(match_local_track(
            &locals,
            None,
            &[],
            "Che",
            Some("Che"),
            Some("closed captions"),
            Some(5),
            "?????",
            None,
            142_000
        )
        .is_none());
        assert!(match_local_track(
            &locals,
            Some(7),
            &[],
            "Che",
            Some("Che"),
            Some("closed captions"),
            Some(4),
            "?????",
            None,
            150_000
        )
        .is_none());

        // (c) Raw trimmed case-insensitive match when normalize_title is empty ("?????" == "?????")
        let hit3 = match_local_track(&locals, None, &[], "Che", None, None, None, " ????? ", None, 116_000);
        assert_eq!(hit3.as_ref().map(|m| m.id), Some(44));

        // Remix album must NOT match original album via rule (b)
        let remix_locals = vec![LocalTrackLookup {
            id: 99,
            album_id: 20,
            artist_id: 1,
            norm_artist: "pinkpantheress".to_string(),
            album_title: "to hell with it (Remixes)".to_string(),
            norm_album: "to hell with it remixes".to_string(),
            track_number: Some(4),
            raw_title: "?????".to_string(),
            norm_title: "".to_string(),
            isrc: None,
            duration_ms: Some(142_000),
            quality_tier: "cd_verified".to_string(),
            codec: "flac".to_string(),
        }];
        assert!(match_local_track(
            &remix_locals,
            None,
            &[],
            "PinkPantheress",
            Some("PinkPantheress"),
            Some("to hell with it"),
            Some(4),
            "?????",
            None,
            142_000
        )
        .is_none());
    }

    #[test]
    fn album_scoped_collab_duration_drift_live_variants_and_paired_ownership_work() {
        let mut locals = vec![
            // Collab/alias track under MFDOOM folder for Madvillain
            LocalTrackLookup {
                id: 100,
                album_id: 50,
                artist_id: 10,
                norm_artist: "mfdoom".to_string(),
                album_title: "Madvillainy".to_string(),
                norm_album: "madvillainy".to_string(),
                track_number: Some(3),
                raw_title: "Accordion".to_string(),
                norm_title: "accordion".to_string(),
                isrc: None,
                duration_ms: Some(118_000),
                quality_tier: "cd_verified".to_string(),
                codec: "flac".to_string(),
            },
            // Exact title inside same album with 35s vinyl/CD vs streaming duration drift (MBDTF/WLR)
            LocalTrackLookup {
                id: 101,
                album_id: 51,
                artist_id: 11,
                norm_artist: "kanye west".to_string(),
                album_title: "My Beautiful Dark Twisted Fantasy".to_string(),
                norm_album: "my beautiful dark twisted fantasy".to_string(),
                track_number: Some(9),
                raw_title: "Runaway".to_string(),
                norm_title: "runaway".to_string(),
                isrc: None,
                duration_ms: Some(547_000),
                quality_tier: "cd_verified".to_string(),
                codec: "flac".to_string(),
            },
            // Same-album (Live ...) + feat. variant difference
            LocalTrackLookup {
                id: 102,
                album_id: 52,
                artist_id: 11,
                norm_artist: "kanye west".to_string(),
                album_title: "Late Orchestration".to_string(),
                norm_album: "late orchestration".to_string(),
                track_number: Some(1),
                raw_title: "Diamonds from Sierra Leone".to_string(),
                norm_title: "diamonds from sierra leone".to_string(),
                isrc: None,
                duration_ms: Some(248_000),
                quality_tier: "cd_verified".to_string(),
                codec: "flac".to_string(),
            },
        ];
        // Paired Jump Out (1-18) + Jump Out (Bonus Tracks) (19-20)
        for tn in 1..=18 {
            locals.push(LocalTrackLookup {
                id: 200 + tn,
                album_id: 60,
                artist_id: 12,
                norm_artist: "osamason".to_string(),
                album_title: "Jump Out".to_string(),
                norm_album: "jump out".to_string(),
                track_number: Some(tn),
                raw_title: format!("Track {}", tn),
                norm_title: format!("track {}", tn),
                isrc: None,
                duration_ms: Some(140_000),
                quality_tier: "cd_verified".to_string(),
                codec: "flac".to_string(),
            });
        }
        locals.push(LocalTrackLookup {
            id: 219,
            album_id: 61,
            artist_id: 12,
            norm_artist: "osamason".to_string(),
            album_title: "Jump Out (Bonus Tracks)".to_string(),
            norm_album: "jump out".to_string(),
            track_number: Some(19),
            raw_title: "Logo".to_string(),
            norm_title: "logo".to_string(),
            isrc: None,
            duration_ms: Some(145_000),
            quality_tier: "cd_verified".to_string(),
            codec: "flac".to_string(),
        });

        // 1. Collab/alias inside scoped album matches even when catalog artist differs ("Madvillain" vs "MFDOOM")
        let m1 = match_local_track(
            &locals,
            Some(50),
            &[],
            "Madvillain",
            Some("Madlib"),
            Some("Madvillainy"),
            Some(3),
            "Accordion",
            None,
            118_000,
        );
        assert_eq!(m1.as_ref().map(|m| m.id), Some(100));

        // 2. Exact title inside scoped album ignores >30s duration difference
        let m2 = match_local_track(
            &locals,
            Some(51),
            &[],
            "Kanye West",
            Some("Kanye West"),
            Some("My Beautiful Dark Twisted Fantasy"),
            Some(9),
            "Runaway",
            None,
            512_000, // 35s drift
        );
        assert_eq!(m2.as_ref().map(|m| m.id), Some(101));

        // 3. Relaxed same-album (Live ...) variant matches
        let m3 = match_local_track(
            &locals,
            Some(52),
            &[],
            "Kanye West",
            Some("Kanye West"),
            Some("Late Orchestration"),
            Some(1),
            "Diamonds from Sierra Leone (Live at Abbey Road Studios)",
            None,
            248_000,
        );
        assert_eq!(m3.as_ref().map(|m| m.id), Some(102));

        // 4. Noctis paired-album shared ownership: catalog Jump Out (Bonus Tracks) track 5 matches Jump Out track 5 with is_shared = true
        let m4 = match_local_track(
            &locals,
            Some(61),
            &[60],
            "OsamaSon",
            Some("OsamaSon"),
            Some("Jump Out (Bonus Tracks)"),
            Some(5),
            "Track 5",
            None,
            140_000,
        )
        .unwrap();
        assert_eq!(m4.id, 205);
        assert!(m4.is_shared);
        assert_eq!(m4.album_title, "Jump Out");
    }

    #[test]
    fn test_filter_unowned_recommendations_excludes_owned_and_duplicates() {
        let mut owned_keys = HashSet::new();
        owned_keys.insert("pinkpantheress::heaven knows".to_string());
        let mut owned_ids = HashSet::new();
        owned_ids.insert("999".to_string());

        let mk = |id: &str, artist: &str, title: &str| HomeRecommendationItem {
            provider: "deezer".to_string(),
            id: id.to_string(),
            title: title.to_string(),
            artist_id: "1".to_string(),
            artist_name: artist.to_string(),
            cover_url: None,
            release_type: "album".to_string(),
            release_date: Some("2024-01-01".to_string()),
            track_count: Some(10),
            explicit: false,
            reason: "Inspired by Test".to_string(),
        };

        let items = vec![
            mk("101", "PinkPantheress", "Heaven knows"), // owned by key
            mk("999", "Nia Archives", "Silence Is Loud"), // owned by catalog id
            mk("201", "Nia Archives", "Sunrise Bang Ur Head Against Tha Wall"), // keep
            mk("201", "Nia Archives", "Sunrise Bang Ur Head Against Tha Wall"), // dup id
            mk("202", "Nia Archives", "Sunrise Bang Ur Head Against Tha Wall"), // dup key
            mk("203", "Oklou", "choke enough"), // keep
        ];

        let filtered = filter_unowned_recommendations(items, &owned_keys, &owned_ids, 10);
        assert_eq!(filtered.len(), 2);
        assert_eq!(filtered[0].id, "201");
        assert_eq!(filtered[1].id, "203");
    }

    #[test]
    fn test_rotate_recommendations_spreads_artists_and_rotates_by_seed() {
        let mk = |id: &str, artist: &str, title: &str| HomeRecommendationItem {
            provider: "deezer".to_string(),
            id: id.to_string(),
            title: title.to_string(),
            artist_id: artist.to_string(),
            artist_name: artist.to_string(),
            cover_url: None,
            release_type: "album".to_string(),
            release_date: Some("2024-01-01".to_string()),
            track_count: Some(10),
            explicit: false,
            reason: "Inspired by Test".to_string(),
        };

        let items = vec![
            mk("1", "Artist A", "Album A1"),
            mk("2", "Artist A", "Album A2"),
            mk("3", "Artist B", "Album B1"),
            mk("4", "Artist C", "Album C1"),
        ];

        let r0 = rotate_recommendations(items.clone(), 0);
        assert_eq!(r0.len(), 4);
        assert_eq!(r0[0].artist_name, "Artist A");
        assert_eq!(r0[1].artist_name, "Artist B");
        assert_eq!(r0[2].artist_name, "Artist C");

        let r1 = rotate_recommendations(items, 1);
        assert_eq!(r1[0].id, r0[1].id);
        assert_ne!(r1[0].id, r0[0].id);
    }

    #[tokio::test]
    async fn test_fetch_with_timeout_returns_none_on_slow_future() {
        let slow = fetch_with_timeout(Duration::from_millis(25), async {
            tokio::time::sleep(Duration::from_millis(200)).await;
            Ok::<_, anyhow::Error>(42)
        })
        .await;
        assert_eq!(slow, None);

        let fast = fetch_with_timeout(Duration::from_millis(200), async {
            Ok::<_, anyhow::Error>(7)
        })
        .await;
        assert_eq!(fast, Some(7));
    }

    #[test]
    fn normalizes_cache_keys_and_recent_album_ttl() {
        assert_eq!(album_detail_cache_key("  Deezer ", " 12345 "), "album_detail:deezer:12345");
        assert_eq!(
            artist_detail_cache_key("DEEZER", " 999 "),
            "artist_detail_v2:deezer:999"
        );
        assert_eq!(
            artist_resolve_cache_key("  PinkPantheress  "),
            artist_resolve_cache_key("pinkpantheress")
        );
        assert_eq!(
            search_cache_key("  Frank   Ocean "),
            "search_v1:frank ocean"
        );

        let today = Utc::now().date_naive().format("%Y-%m-%d").to_string();
        assert_eq!(album_detail_ttl_secs(Some(&today)), ALBUM_DETAIL_RECENT_TTL_SECS);
        assert_eq!(album_detail_ttl_secs(Some("2016-08-20")), ALBUM_DETAIL_TTL_SECS);
        assert_eq!(album_detail_ttl_secs(None), ALBUM_DETAIL_TTL_SECS);
    }

    #[tokio::test]
    async fn cached_album_detail_serves_from_sqlite_and_overlays_live_ownership() {
        let db = Database::open_in_memory().expect("in-memory db");
        let svc = CatalogService::new(db.clone());

        let cached_album = CatalogAlbumDetail {
            album: CatalogAlbumResult {
                provider: "deezer".to_string(),
                id: "55501".to_string(),
                title: "Blonde".to_string(),
                artist_id: "777".to_string(),
                artist_name: "Frank Ocean".to_string(),
                cover_url: Some("https://example.com/cover.jpg".to_string()),
                release_type: "album".to_string(),
                release_date: Some("2016-08-20".to_string()),
                track_count: Some(2),
                explicit: false,
                local_album_id: None,
                owned_tracks: 0,
            },
            tracks: vec![
                CatalogTrackResult {
                    provider: "deezer".to_string(),
                    id: "t1".to_string(),
                    title: "Nikes".to_string(),
                    artist_name: "Frank Ocean".to_string(),
                    album_id: "55501".to_string(),
                    album_title: "Blonde".to_string(),
                    cover_url: None,
                    duration_ms: 314_000,
                    track_number: 1,
                    disc_number: 1,
                    isrc: Some("USUM71600001".to_string()),
                    preview_url: None,
                    explicit: false,
                    local_track_id: None,
                    local_quality_tier: None,
                    local_codec: None,
                    shared_from_album_id: None,
                    shared_from_album_title: None,
                },
                CatalogTrackResult {
                    provider: "deezer".to_string(),
                    id: "t2".to_string(),
                    title: "Ivy".to_string(),
                    artist_name: "Frank Ocean".to_string(),
                    album_id: "55501".to_string(),
                    album_title: "Blonde".to_string(),
                    cover_url: None,
                    duration_ms: 249_000,
                    track_number: 2,
                    disc_number: 1,
                    isrc: Some("USUM71600002".to_string()),
                    preview_url: None,
                    explicit: false,
                    local_track_id: None,
                    local_quality_tier: None,
                    local_codec: None,
                    shared_from_album_id: None,
                    shared_from_album_title: None,
                },
            ],
        };

        let key = album_detail_cache_key("deezer", "55501");
        let payload = serde_json::to_string(&cached_album).unwrap();
        svc.set_cached(&key, "deezer", &payload, ALBUM_DETAIL_TTL_SECS)
            .await;

        // First read with non-normalized provider/id hits SQLite cache directly (no network)
        let first = svc
            .album_detail_with_options(" Deezer ", " 55501 ", None, false)
            .await
            .expect("served from sqlite cache");
        assert_eq!(first.album.title, "Blonde");
        assert_eq!(first.album.local_album_id, None);
        assert_eq!(first.album.owned_tracks, 0);
        assert!(first.tracks.iter().all(|t| t.local_track_id.is_none()));

        // Insert a local track in SQLite without touching catalog_cache
        db.run(|conn| {
            conn.execute(
                "INSERT INTO local_artists (id, display_name, folder_name, updated_at) VALUES (1, 'Frank Ocean', 'Frank Ocean', 0)",
                [],
            )?;
            conn.execute(
                "INSERT INTO local_albums (id, artist_id, title, folder_path, catalog_provider, catalog_id, owned_tracks, expected_tracks, updated_at)
                 VALUES (10, 1, 'Blonde', 'C:/Music/Frank Ocean/Blonde', 'deezer', '55501', 1, 2, 0)",
                [],
            )?;
            conn.execute(
                "INSERT INTO local_tracks (id, album_id, artist_id, file_path, filename, mtime, file_size, codec, duration_ms, title, track_number, disc_number, isrc, quality_tier, updated_at)
                 VALUES (100, 10, 1, 'C:/Music/Frank Ocean/Blonde/01 Nikes.flac', '01 Nikes.flac', 0, 1000, 'flac', 314000, 'Nikes', 1, 1, 'USUM71600001', 'cd_verified', 0)",
                [],
            )?;
            Ok(())
        })
        .await
        .unwrap();

        // Repeat lookup still serves from SQLite cache AND overlays live ownership immediately
        let second = svc
            .album_detail_with_options("deezer", "55501", None, false)
            .await
            .expect("served from sqlite cache with overlay");
        assert_eq!(second.album.local_album_id, Some(10));
        assert_eq!(second.album.owned_tracks, 1);
        assert_eq!(second.tracks[0].local_track_id, Some(100));
        assert_eq!(second.tracks[0].local_codec.as_deref(), Some("flac"));
        assert_eq!(second.tracks[0].local_quality_tier.as_deref(), Some("cd_verified"));
        assert_eq!(second.tracks[1].local_track_id, None);
    }

    #[test]
    fn inflight_guard_releases_key_on_drop_and_prevents_duplicates() {
        let db = Database::open_in_memory().expect("in-memory db");
        let svc = CatalogService::new(db);

        let g1 = svc.begin_refresh_guard("artist_detail_v2:deezer:42");
        assert!(g1.is_some());
        assert!(svc.begin_refresh_guard("artist_detail_v2:deezer:42").is_none());

        drop(g1);
        let g2 = svc.begin_refresh_guard("artist_detail_v2:deezer:42");
        assert!(g2.is_some());
    }

    #[tokio::test]
    async fn artist_detail_rejects_unsupported_provider_cleanly() {
        let db = Database::open_in_memory().expect("in-memory db");
        let svc = CatalogService::new(db);

        let err = svc
            .artist_detail_with_refresh("itunes", "12345", true)
            .await
            .expect_err("itunes artist detail should return clean error instead of calling deezer");
        assert!(err.to_string().contains("Deezer"));
    }
}
