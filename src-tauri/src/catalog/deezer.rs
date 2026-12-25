use anyhow::{anyhow, Result};
use governor::{Quota, RateLimiter};
use serde::de::DeserializeOwned;
use serde::Deserialize;
use std::num::NonZeroU32;
use std::sync::Arc;

pub type SharedLimiter = Arc<
    RateLimiter<
        governor::state::NotKeyed,
        governor::state::InMemoryState,
        governor::clock::DefaultClock,
    >,
>;

pub(crate) fn parse_deezer_json_str<T: DeserializeOwned>(body: &str) -> Result<T> {
    let val: serde_json::Value = serde_json::from_str(body)?;
    if let Some(err) = val.get("error") {
        let code = err.get("code").and_then(|c| c.as_i64()).unwrap_or(0);
        let err_type = err
            .get("type")
            .and_then(|t| t.as_str())
            .unwrap_or("DeezerError");
        let msg = err
            .get("message")
            .and_then(|m| m.as_str())
            .unwrap_or("Unknown Deezer API error");
        return Err(anyhow!("Deezer API error ({}): {} - {}", code, err_type, msg));
    }
    Ok(serde_json::from_value(val)?)
}

async fn get_deezer_json<T: DeserializeOwned>(http: &reqwest::Client, url: &str) -> Result<T> {
    let resp = http.get(url).send().await?.error_for_status()?;
    let body = resp.text().await?;
    parse_deezer_json_str(&body)
}

#[derive(Clone)]
pub struct DeezerClient {
    http: reqwest::Client,
    limiter: SharedLimiter,
}

impl DeezerClient {
    pub fn new(http: reqwest::Client) -> Self {
        let quota = Quota::per_second(NonZeroU32::new(10).unwrap());
        Self {
            http,
            limiter: Arc::new(RateLimiter::direct(quota)),
        }
    }

    pub async fn search_artists(&self, q: &str) -> Result<Vec<DeezerArtist>> {
        self.limiter.until_ready().await;
        let url = format!(
            "https://api.deezer.com/search/artist?q={}&limit=8",
            urlencoding::encode(q)
        );
        let res: DeezerList<DeezerArtist> = get_deezer_json(&self.http, &url).await?;
        Ok(res.data)
    }

    pub async fn search_albums(&self, q: &str) -> Result<Vec<DeezerAlbum>> {
        self.limiter.until_ready().await;
        let url = format!(
            "https://api.deezer.com/search/album?q={}&limit=12",
            urlencoding::encode(q)
        );
        let res: DeezerList<DeezerAlbum> = get_deezer_json(&self.http, &url).await?;
        Ok(res.data)
    }

    pub async fn search_tracks(&self, q: &str) -> Result<Vec<DeezerTrack>> {
        self.limiter.until_ready().await;
        let url = format!(
            "https://api.deezer.com/search/track?q={}&limit=15",
            urlencoding::encode(q)
        );
        let res: DeezerList<DeezerTrack> = get_deezer_json(&self.http, &url).await?;
        Ok(res.data)
    }

    pub async fn artist_info(&self, id: &str) -> Result<DeezerArtist> {
        self.limiter.until_ready().await;
        let url = format!("https://api.deezer.com/artist/{}", urlencoding::encode(id));
        get_deezer_json(&self.http, &url).await
    }

    pub async fn artist_albums(&self, id: &str) -> Result<Vec<DeezerAlbum>> {
        self.limiter.until_ready().await;
        let url = format!(
            "https://api.deezer.com/artist/{}/albums?limit=100",
            urlencoding::encode(id)
        );
        let res: DeezerList<DeezerAlbum> = get_deezer_json(&self.http, &url).await?;
        Ok(res.data)
    }

    pub async fn artist_related(&self, id: &str) -> Result<Vec<DeezerArtist>> {
        self.limiter.until_ready().await;
        let url = format!(
            "https://api.deezer.com/artist/{}/related?limit=8",
            urlencoding::encode(id)
        );
        let res: DeezerList<DeezerArtist> = get_deezer_json(&self.http, &url).await?;
        Ok(res.data)
    }

    pub async fn album_detail(&self, id: &str) -> Result<DeezerAlbumFull> {
        self.limiter.until_ready().await;
        let url = format!("https://api.deezer.com/album/{}", urlencoding::encode(id));
        get_deezer_json(&self.http, &url).await
    }
}

#[derive(Debug, Clone, Deserialize)]
pub struct DeezerList<T> {
    #[serde(default = "Vec::new")]
    pub data: Vec<T>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct DeezerArtist {
    pub id: u64,
    pub name: String,
    pub picture_xl: Option<String>,
    pub picture_big: Option<String>,
    pub picture_medium: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct DeezerAlbum {
    pub id: u64,
    pub title: String,
    pub cover_xl: Option<String>,
    pub cover_big: Option<String>,
    pub cover_medium: Option<String>,
    pub record_type: Option<String>,
    pub release_date: Option<String>,
    pub nb_tracks: Option<i64>,
    pub explicit_lyrics: Option<bool>,
    pub artist: Option<DeezerArtistRef>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct DeezerArtistRef {
    pub id: u64,
    pub name: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct DeezerAlbumRef {
    pub id: u64,
    pub title: String,
    pub cover_xl: Option<String>,
    pub cover_big: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct DeezerTrack {
    pub id: u64,
    pub title: String,
    pub duration: Option<i64>,
    pub track_position: Option<i64>,
    pub disk_number: Option<i64>,
    pub isrc: Option<String>,
    pub preview: Option<String>,
    pub explicit_lyrics: Option<bool>,
    pub artist: Option<DeezerArtistRef>,
    pub album: Option<DeezerAlbumRef>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct DeezerAlbumFull {
    pub id: u64,
    pub title: String,
    pub cover_xl: Option<String>,
    pub cover_big: Option<String>,
    pub record_type: Option<String>,
    pub release_date: Option<String>,
    pub nb_tracks: Option<i64>,
    pub explicit_lyrics: Option<bool>,
    pub artist: Option<DeezerArtistRef>,
    pub tracks: Option<DeezerList<DeezerTrack>>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn deezer_error_json_surfaces_error_instead_of_empty_list() {
        let err_json = r#"{"error":{"type":"QuotaException","message":"Quota limit exceeded","code":4}}"#;
        let res: Result<DeezerList<DeezerArtist>> = parse_deezer_json_str(err_json);
        let err = res.expect_err("error payload must not silently parse as empty list");
        assert!(err.to_string().contains("QuotaException"));
        assert!(err.to_string().contains("Quota limit exceeded"));
    }

    #[test]
    fn deezer_valid_list_parses_cleanly() {
        let ok_json = r#"{"data":[{"id":123,"name":"MF DOOM"}]}"#;
        let res: DeezerList<DeezerArtist> = parse_deezer_json_str(ok_json).unwrap();
        assert_eq!(res.data.len(), 1);
        assert_eq!(res.data[0].name, "MF DOOM");
    }
}
