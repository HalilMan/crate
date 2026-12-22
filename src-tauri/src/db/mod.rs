use anyhow::{Context, Result};
use rusqlite::Connection;
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::{Arc, Mutex};

const SCHEMA_SQL: &str = include_str!("schema.sql");

#[derive(Clone)]
pub struct Database {
    conn: Arc<Mutex<Connection>>,
}

fn run_migrations(conn: &Connection) -> Result<()> {
    let alters = [
        "ALTER TABLE peer_reputation ADD COLUMN reject_count INTEGER NOT NULL DEFAULT 0",
        "ALTER TABLE peer_reputation ADD COLUMN cooldown_until INTEGER NOT NULL DEFAULT 0",
        "ALTER TABLE download_jobs ADD COLUMN imported_path TEXT",
        "ALTER TABLE download_jobs ADD COLUMN explicit_pick INTEGER NOT NULL DEFAULT 0",
        "ALTER TABLE local_albums ADD COLUMN album_artist TEXT",
        "ALTER TABLE local_albums ADD COLUMN group_key TEXT",
    ];
    for sql in alters {
        if let Err(e) = conn.execute(sql, []) {
            let msg = e.to_string().to_ascii_lowercase();
            if !msg.contains("duplicate column") {
                return Err(e.into());
            }
        }
    }
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_local_albums_group_key ON local_albums(group_key)",
        [],
    )?;
    Ok(())
}

impl Database {
    pub fn open(path: &Path) -> Result<Self> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let conn = Connection::open(path).context("open SQLite database")?;
        conn.execute_batch(SCHEMA_SQL)
            .context("initialize SQLite schema")?;
        run_migrations(&conn).context("apply SQLite migrations")?;
        Ok(Self {
            conn: Arc::new(Mutex::new(conn)),
        })
    }

    pub fn open_in_memory() -> Result<Self> {
        let conn = Connection::open_in_memory()?;
        conn.execute_batch(SCHEMA_SQL)?;
        run_migrations(&conn)?;
        Ok(Self {
            conn: Arc::new(Mutex::new(conn)),
        })
    }

    pub fn with_conn<F, T>(&self, f: F) -> Result<T>
    where
        F: FnOnce(&mut Connection) -> Result<T>,
    {
        let mut guard = self
            .conn
            .lock()
            .map_err(|_| anyhow::anyhow!("database mutex poisoned"))?;
        f(&mut guard)
    }

    pub async fn run<F, T>(&self, f: F) -> Result<T>
    where
        F: FnOnce(&mut Connection) -> Result<T> + Send + 'static,
        T: Send + 'static,
    {
        let db = self.clone();
        tokio::task::spawn_blocking(move || db.with_conn(f))
            .await
            .context("blocking DB task panicked")?
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LibraryStats {
    pub total_artists: i64,
    pub total_albums: i64,
    pub total_tracks: i64,
    pub flac_count: i64,
    pub mp3_count: i64,
    pub wav_count: i64,
    pub other_count: i64,
    pub hires_count: i64,
    pub lossy_upgradeable_count: i64,
    pub local_only_artists: i64,
    pub tracked_discography_artists: i64,
    pub library_path: String,
    pub total_size_bytes: i64,
    pub last_scan_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LocalArtist {
    pub id: i64,
    pub folder_name: String,
    pub display_name: String,
    pub deezer_id: Option<String>,
    pub mbid: Option<String>,
    pub itunes_id: Option<String>,
    pub image_url: Option<String>,
    pub banner_path: Option<String>,
    pub track_discography: bool,
    pub is_local_only: bool,
    pub album_count: i64,
    pub track_count: i64,
    pub mp3_count: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LocalAlbum {
    pub id: i64,
    pub artist_id: i64,
    pub artist_name: String,
    pub folder_path: String,
    pub title: String,
    pub catalog_provider: Option<String>,
    pub catalog_id: Option<String>,
    pub release_type: String,
    pub release_year: Option<i64>,
    pub expected_tracks: Option<i64>,
    pub owned_tracks: i64,
    pub cover_path: Option<String>,
    pub cover_url: Option<String>,
    pub auto_fill: bool,
    #[serde(default)]
    pub effective_owned_tracks: Option<i64>,
    #[serde(default)]
    pub paired_album_ids: Vec<i64>,
    #[serde(default)]
    pub album_artist: Option<String>,
    #[serde(default)]
    pub group_key: Option<String>,
    #[serde(default)]
    pub grouped_album_ids: Vec<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LocalAlbumSummary {
    pub id: i64,
    pub artist_id: i64,
    pub artist_name: String,
    pub folder_path: String,
    pub title: String,
    pub catalog_provider: Option<String>,
    pub catalog_id: Option<String>,
    pub release_type: String,
    pub release_year: Option<i64>,
    pub expected_tracks: Option<i64>,
    pub owned_tracks: i64,
    pub effective_owned_tracks: i64,
    pub paired_album_ids: Vec<i64>,
    pub cover_path: Option<String>,
    pub cover_url: Option<String>,
    pub auto_fill: bool,
    pub artist_is_local_only: bool,
    pub artist_track_discography: bool,
    pub latest_mtime: i64,
    pub flac_count: i64,
    pub wav_count: i64,
    pub mp3_count: i64,
    pub hires_count: i64,
    pub max_bit_depth: Option<i64>,
    pub max_sample_rate: Option<i64>,
    pub primary_codec: String,
    pub quality_summary: String,
    #[serde(default)]
    pub album_artist: Option<String>,
    #[serde(default)]
    pub group_key: Option<String>,
    #[serde(default)]
    pub grouped_album_ids: Vec<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PairedAlbumInfo {
    pub album_id: i64,
    pub title: String,
    pub owned_tracks: i64,
    pub is_auto: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LocalTrack {
    pub id: i64,
    pub album_id: i64,
    pub artist_id: i64,
    pub artist_name: String,
    pub album_title: String,
    pub file_path: String,
    pub filename: String,
    pub file_size: i64,
    pub codec: String,
    pub bit_depth: Option<i64>,
    pub sample_rate: Option<i64>,
    pub bitrate_kbps: Option<i64>,
    pub duration_ms: Option<i64>,
    pub title: String,
    pub track_number: Option<i64>,
    pub disc_number: Option<i64>,
    pub isrc: Option<String>,
    pub quality_tier: String,
    pub audit_json: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DownloadJob {
    pub id: String,
    pub target_artist: String,
    pub target_album: String,
    pub target_track: String,
    pub target_track_number: Option<i64>,
    pub target_disc_number: Option<i64>,
    pub target_duration_ms: Option<i64>,
    pub target_isrc: Option<String>,
    pub catalog_album_id: Option<String>,
    pub catalog_track_id: Option<String>,
    pub cover_url: Option<String>,
    pub replace_local_track_id: Option<i64>,
    pub quality_ceiling_json: Option<String>,
    pub status: String,
    pub progress: f64,
    pub speed_bps: i64,
    pub chosen_peer: Option<String>,
    pub chosen_remote_path: Option<String>,
    pub staging_path: Option<String>,
    pub forensics_json: Option<String>,
    pub candidates_json: Option<String>,
    pub attempts: i64,
    pub error_msg: Option<String>,
    #[serde(default)]
    pub imported_path: Option<String>,
    #[serde(default)]
    pub explicit_pick: bool,
    pub created_at: i64,
    pub updated_at: i64,
}
