use anyhow::{Context, Result};
use governor::{Quota, RateLimiter};
use serde::{Deserialize, Serialize};
use std::num::NonZeroU32;
use std::sync::Arc;
use std::time::Duration;

pub type SharedSearchLimiter = Arc<
    RateLimiter<
        governor::state::NotKeyed,
        governor::state::InMemoryState,
        governor::clock::DefaultClock,
    >,
>;

pub fn new_search_limiter(search_interval_ms: u64) -> SharedSearchLimiter {
    let secs = (search_interval_ms.max(2000)) / 1000;
    let quota = Quota::with_period(Duration::from_secs(secs))
        .unwrap_or_else(|| Quota::per_second(NonZeroU32::new(1).unwrap()));
    Arc::new(RateLimiter::direct(quota))
}

#[derive(Clone)]
pub struct SlskdClient {
    http: reqwest::Client,
    base_url: String,
    api_key: String,
    search_limiter: SharedSearchLimiter,
}

impl SlskdClient {
    pub fn with_limiter(port: u16, api_key: String, search_limiter: SharedSearchLimiter) -> Self {
        let http = reqwest::Client::builder()
            .timeout(Duration::from_secs(15))
            .build()
            .unwrap_or_default();
        Self {
            http,
            base_url: format!("http://127.0.0.1:{}/api/v0", port),
            api_key,
            search_limiter,
        }
    }

    #[allow(dead_code)]
    pub fn new(port: u16, api_key: String, search_interval_ms: u64) -> Self {
        Self::with_limiter(port, api_key, new_search_limiter(search_interval_ms))
    }

    pub async fn get_application(&self) -> Result<SlskdAppState> {
        let resp = self
            .http
            .get(format!("{}/application", self.base_url))
            .header("X-API-Key", &self.api_key)
            .send()
            .await?;
        if !resp.status().is_success() {
            anyhow::bail!("slskd /application returned {}", resp.status());
        }
        Ok(resp.json().await?)
    }

    pub async fn start_search(&self, query: &str, filter_responses: bool) -> Result<String> {
        self.search_limiter.until_ready().await;
        let body = serde_json::json!({
            "searchText": query,
            "filterResponses": filter_responses,
            "maximumPeerQueueLength": 200,
            "minimumPeerUploadSpeed": 0,
            "responseLimit": 150,
            "searchTimeout": 18000
        });
        let resp = self
            .http
            .post(format!("{}/searches", self.base_url))
            .header("X-API-Key", &self.api_key)
            .json(&body)
            .send()
            .await
            .context("POST /searches")?;
        if !resp.status().is_success() {
            let txt = resp.text().await.unwrap_or_default();
            anyhow::bail!("slskd search failed: {}", txt);
        }
        let parsed: serde_json::Value = resp.json().await?;
        Ok(parsed
            .get("id")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string())
    }

    pub async fn get_search_state(&self, search_id: &str) -> Result<SlskdSearchState> {
        let resp = self
            .http
            .get(format!(
                "{}/searches/{}?includeResponses=false",
                self.base_url,
                urlencoding::encode(search_id)
            ))
            .header("X-API-Key", &self.api_key)
            .send()
            .await?;
        if !resp.status().is_success() {
            anyhow::bail!("slskd search state returned {}", resp.status());
        }
        Ok(resp.json().await?)
    }

    pub async fn search_and_wait(
        &self,
        query: &str,
        max_wait: Duration,
        early_stop_responses: usize,
    ) -> Result<Vec<SlskdSearchResponse>> {
        self.search_and_wait_opts(query, max_wait, early_stop_responses, true)
            .await
    }

    pub async fn search_and_wait_opts(
        &self,
        query: &str,
        max_wait: Duration,
        early_stop_responses: usize,
        filter_responses: bool,
    ) -> Result<Vec<SlskdSearchResponse>> {
        let sid = self.start_search(query, filter_responses).await?;
        let started = std::time::Instant::now();
        let mut completed = false;
        loop {
            tokio::time::sleep(Duration::from_millis(700)).await;
            if let Ok(state) = self.get_search_state(&sid).await {
                if state.is_complete {
                    completed = true;
                    break;
                }
                if started.elapsed() >= Duration::from_secs(3)
                    && state.response_count >= early_stop_responses
                {
                    break;
                }
            }
            if started.elapsed() >= max_wait {
                break;
            }
        }
        if !completed {
            self.stop_search(&sid).await;
            tokio::time::sleep(Duration::from_millis(250)).await;
        }
        let resps = self.get_search_responses(&sid).await.unwrap_or_default();
        // Do NOT call DELETE /searches/{id} immediately: slskd's EF Core finalizer can race
        // with DELETE; retention.search (30 min) cleans up completed searches automatically.
        Ok(resps)
    }

    pub async fn stop_search(&self, search_id: &str) {
        let _ = self
            .http
            .put(format!(
                "{}/searches/{}",
                self.base_url,
                urlencoding::encode(search_id)
            ))
            .header("X-API-Key", &self.api_key)
            .send()
            .await;
    }

    pub async fn get_search_responses(&self, search_id: &str) -> Result<Vec<SlskdSearchResponse>> {
        let resp = self
            .http
            .get(format!(
                "{}/searches/{}/responses",
                self.base_url,
                urlencoding::encode(search_id)
            ))
            .header("X-API-Key", &self.api_key)
            .send()
            .await?;
        if !resp.status().is_success() {
            return Ok(vec![]);
        }
        Ok(resp.json().await.unwrap_or_default())
    }

    #[allow(dead_code)]
    pub async fn delete_search(&self, search_id: &str) {
        let _ = self
            .http
            .delete(format!(
                "{}/searches/{}",
                self.base_url,
                urlencoding::encode(search_id)
            ))
            .header("X-API-Key", &self.api_key)
            .send()
            .await;
    }

    pub async fn enqueue_download(&self, username: &str, filename: &str, size: i64) -> Result<()> {
        let body = serde_json::json!([
            {
                "filename": filename,
                "size": size
            }
        ]);
        let resp = self
            .http
            .post(format!(
                "{}/transfers/downloads/{}",
                self.base_url,
                urlencoding::encode(username)
            ))
            .header("X-API-Key", &self.api_key)
            .json(&body)
            .send()
            .await?;
        if !resp.status().is_success() {
            let txt = resp.text().await.unwrap_or_default();
            anyhow::bail!("slskd enqueue failed: {}", txt);
        }
        Ok(())
    }

    pub async fn get_downloads(&self) -> Result<Vec<SlskdUserTransfers>> {
        let resp = self
            .http
            .get(format!("{}/transfers/downloads", self.base_url))
            .header("X-API-Key", &self.api_key)
            .send()
            .await?;
        if !resp.status().is_success() {
            return Ok(vec![]);
        }
        Ok(resp.json().await.unwrap_or_default())
    }

    pub async fn cancel_download(&self, username: &str, transfer_id: &str) {
        let _ = self
            .http
            .delete(format!(
                "{}/transfers/downloads/{}/{}",
                self.base_url,
                urlencoding::encode(username),
                urlencoding::encode(transfer_id)
            ))
            .header("X-API-Key", &self.api_key)
            .send()
            .await;
    }
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SlskdAppState {
    pub server: Option<SlskdServerState>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SlskdServerState {
    pub is_connected: Option<bool>,
    pub is_logged_in: Option<bool>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SlskdSearchState {
    #[serde(default)]
    pub is_complete: bool,
    #[serde(default)]
    pub response_count: usize,
    #[serde(default)]
    pub file_count: usize,
    #[serde(default)]
    pub state: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SlskdSearchResponse {
    pub username: String,
    #[serde(default)]
    pub has_free_upload_slot: bool,
    #[serde(default)]
    pub queue_length: i64,
    #[serde(default)]
    pub upload_speed: i64,
    #[serde(default)]
    pub files: Vec<SlskdFileEntry>,
    #[serde(default)]
    pub locked_files: Vec<SlskdFileEntry>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SlskdFileEntry {
    pub filename: String,
    #[serde(default)]
    pub size: i64,
    pub bit_rate: Option<i64>,
    pub bit_depth: Option<i64>,
    pub sample_rate: Option<i64>,
    pub length: Option<i64>,
    pub extension: Option<String>,
    #[serde(default)]
    pub is_locked: bool,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SlskdUserTransfers {
    pub username: String,
    #[serde(default)]
    pub directories: Vec<SlskdTransferDir>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SlskdTransferDir {
    pub directory: String,
    #[serde(default)]
    pub files: Vec<SlskdTransferFile>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SlskdTransferFile {
    pub id: String,
    pub username: Option<String>,
    pub filename: String,
    #[serde(default)]
    pub size: i64,
    #[serde(default)]
    pub bytes_transferred: i64,
    #[serde(default)]
    pub average_speed: f64,
    #[serde(default)]
    pub percent_complete: f64,
    pub state: String,
    pub state_description: Option<String>,
}
