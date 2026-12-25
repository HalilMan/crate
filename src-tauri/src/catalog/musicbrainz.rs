use anyhow::Result;
use governor::{Quota, RateLimiter};
use serde::Deserialize;
use std::num::NonZeroU32;
use std::sync::Arc;

type SharedLimiter = Arc<
    RateLimiter<
        governor::state::NotKeyed,
        governor::state::InMemoryState,
        governor::clock::DefaultClock,
    >,
>;

#[derive(Clone)]
pub struct MusicBrainzClient {
    http: reqwest::Client,
    limiter: SharedLimiter,
}

impl MusicBrainzClient {
    pub fn new(http: reqwest::Client) -> Self {
        let quota = Quota::per_second(NonZeroU32::new(1).unwrap());
        Self {
            http,
            limiter: Arc::new(RateLimiter::direct(quota)),
        }
    }

    pub async fn search_artist(&self, name: &str) -> Result<Option<MbArtist>> {
        self.limiter.until_ready().await;
        let url = format!(
            "https://musicbrainz.org/ws/2/artist?query=artist:{}&limit=3&fmt=json",
            urlencoding::encode(name)
        );
        let res: MbArtistSearch = self
            .http
            .get(&url)
            .header("User-Agent", "MusicManager/0.1.0 (local-noctis-companion)")
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        Ok(res.artists.into_iter().next())
    }

    pub async fn release_groups(&self, mbid: &str) -> Result<Vec<MbReleaseGroup>> {
        self.limiter.until_ready().await;
        let url = format!(
            "https://musicbrainz.org/ws/2/release-group?artist={}&limit=100&fmt=json",
            urlencoding::encode(mbid)
        );
        let res: MbReleaseGroupList = self
            .http
            .get(&url)
            .header("User-Agent", "MusicManager/0.1.0 (local-noctis-companion)")
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        Ok(res.release_groups)
    }
}

#[derive(Debug, Deserialize)]
struct MbArtistSearch {
    #[serde(default)]
    artists: Vec<MbArtist>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct MbArtist {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Deserialize)]
struct MbReleaseGroupList {
    #[serde(rename = "release-groups", default)]
    release_groups: Vec<MbReleaseGroup>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct MbReleaseGroup {
    pub id: String,
    pub title: String,
    #[serde(rename = "primary-type")]
    pub primary_type: Option<String>,
    #[serde(rename = "secondary-types", default)]
    pub secondary_types: Vec<String>,
    #[serde(rename = "first-release-date")]
    pub first_release_date: Option<String>,
}
