use anyhow::Result;
use governor::{Quota, RateLimiter};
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

#[derive(Clone)]
pub struct DeezerClient {
    http: reqwest::Client,
    limiter: SharedLimiter,
}

impl DeezerClient {
    pub fn new(http: reqwest::Client) -> Self {
        let quota = Quota::per_second(NonZeroU32::new(6).unwrap());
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
        let res: DeezerList<DeezerArtist> = self.http.get(&url).send().await?.json().await?;
        Ok(res.data)
    }

    pub async fn search_albums(&self, q: &str) -> Result<Vec<DeezerAlbum>> {
        self.limiter.until_ready().await;
        let url = format!(
            "https://api.deezer.com/search/album?q={}&limit=12",
            urlencoding::encode(q)
        );
        let res: DeezerList<DeezerAlbum> = self.http.get(&url).send().await?.json().await?;
        Ok(res.data)
    }

    pub async fn search_tracks(&self, q: &str) -> Result<Vec<DeezerTrack>> {
        self.limiter.until_ready().await;
        let url = format!(
            "https://api.deezer.com/search/track?q={}&limit=15",
            urlencoding::encode(q)
        );
        let res: DeezerList<DeezerTrack> = self.http.get(&url).send().await?.json().await?;
        Ok(res.data)
    }

    pub async fn artist_info(&self, id: &str) -> Result<DeezerArtist> {
        self.limiter.until_ready().await;
        let url = format!("https://api.deezer.com/artist/{}", urlencoding::encode(id));
        Ok(self.http.get(&url).send().await?.json().await?)
    }

    pub async fn artist_albums(&self, id: &str) -> Result<Vec<DeezerAlbum>> {
        self.limiter.until_ready().await;
        let url = format!(
            "https://api.deezer.com/artist/{}/albums?limit=100",
            urlencoding::encode(id)
        );
        let res: DeezerList<DeezerAlbum> = self.http.get(&url).send().await?.json().await?;
        Ok(res.data)
    }

    pub async fn artist_related(&self, id: &str) -> Result<Vec<DeezerArtist>> {
        self.limiter.until_ready().await;
        let url = format!(
            "https://api.deezer.com/artist/{}/related?limit=8",
            urlencoding::encode(id)
        );
        let res: DeezerList<DeezerArtist> = self.http.get(&url).send().await?.json().await?;
        Ok(res.data)
    }

    pub async fn album_detail(&self, id: &str) -> Result<DeezerAlbumFull> {
        self.limiter.until_ready().await;
        let url = format!("https://api.deezer.com/album/{}", urlencoding::encode(id));
        Ok(self.http.get(&url).send().await?.json().await?)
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
