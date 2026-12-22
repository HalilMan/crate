PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA synchronous = NORMAL;

CREATE TABLE IF NOT EXISTS local_artists (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    folder_name TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    deezer_id TEXT,
    mbid TEXT,
    itunes_id TEXT,
    image_url TEXT,
    banner_path TEXT,
    track_discography INTEGER NOT NULL DEFAULT 0,
    is_local_only INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS local_albums (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    artist_id INTEGER NOT NULL REFERENCES local_artists(id) ON DELETE CASCADE,
    folder_path TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    catalog_provider TEXT,
    catalog_id TEXT,
    release_type TEXT NOT NULL DEFAULT 'unknown',
    release_year INTEGER,
    expected_tracks INTEGER,
    owned_tracks INTEGER NOT NULL DEFAULT 0,
    cover_path TEXT,
    cover_url TEXT,
    auto_fill INTEGER NOT NULL DEFAULT 0,
    album_artist TEXT,
    group_key TEXT,
    updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS local_tracks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    album_id INTEGER NOT NULL REFERENCES local_albums(id) ON DELETE CASCADE,
    artist_id INTEGER NOT NULL REFERENCES local_artists(id) ON DELETE CASCADE,
    file_path TEXT NOT NULL UNIQUE,
    filename TEXT NOT NULL,
    mtime INTEGER NOT NULL,
    file_size INTEGER NOT NULL,
    codec TEXT NOT NULL,
    bit_depth INTEGER,
    sample_rate INTEGER,
    bitrate_kbps INTEGER,
    duration_ms INTEGER,
    title TEXT NOT NULL,
    track_number INTEGER,
    disc_number INTEGER,
    isrc TEXT,
    quality_tier TEXT NOT NULL DEFAULT 'unverified',
    audit_json TEXT,
    updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS catalog_cache (
    cache_key TEXT PRIMARY KEY,
    provider TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS download_jobs (
    id TEXT PRIMARY KEY,
    target_artist TEXT NOT NULL,
    target_album TEXT NOT NULL,
    target_track TEXT NOT NULL,
    target_track_number INTEGER,
    target_disc_number INTEGER,
    target_duration_ms INTEGER,
    target_isrc TEXT,
    catalog_album_id TEXT,
    catalog_track_id TEXT,
    cover_url TEXT,
    replace_local_track_id INTEGER,
    quality_ceiling_json TEXT,
    status TEXT NOT NULL,
    progress REAL NOT NULL DEFAULT 0,
    speed_bps INTEGER NOT NULL DEFAULT 0,
    chosen_peer TEXT,
    chosen_remote_path TEXT,
    staging_path TEXT,
    forensics_json TEXT,
    candidates_json TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    error_msg TEXT,
    imported_path TEXT,
    explicit_pick INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS peer_reputation (
    username TEXT PRIMARY KEY,
    avg_speed_bps INTEGER NOT NULL DEFAULT 0,
    completed_count INTEGER NOT NULL DEFAULT 0,
    stall_count INTEGER NOT NULL DEFAULT 0,
    fake_count INTEGER NOT NULL DEFAULT 0,
    reject_count INTEGER NOT NULL DEFAULT 0,
    cooldown_until INTEGER NOT NULL DEFAULT 0,
    last_seen INTEGER NOT NULL
);

CREATE VIRTUAL TABLE IF NOT EXISTS tracks_fts USING fts5(
    title,
    artist,
    album,
    track_id UNINDEXED
);

CREATE INDEX IF NOT EXISTS idx_local_tracks_album ON local_tracks(album_id);
CREATE INDEX IF NOT EXISTS idx_local_tracks_artist ON local_tracks(artist_id);
CREATE INDEX IF NOT EXISTS idx_local_tracks_codec ON local_tracks(codec);
CREATE INDEX IF NOT EXISTS idx_download_jobs_status ON download_jobs(status);

CREATE TABLE IF NOT EXISTS album_pairs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    album_a_id INTEGER NOT NULL REFERENCES local_albums(id) ON DELETE CASCADE,
    album_b_id INTEGER NOT NULL REFERENCES local_albums(id) ON DELETE CASCADE,
    is_auto INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    UNIQUE(album_a_id, album_b_id)
);
CREATE INDEX IF NOT EXISTS idx_album_pairs_a ON album_pairs(album_a_id);
CREATE INDEX IF NOT EXISTS idx_album_pairs_b ON album_pairs(album_b_id);

CREATE TABLE IF NOT EXISTS import_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id TEXT,
    imported_path TEXT NOT NULL,
    source_peer TEXT,
    source_remote_path TEXT,
    target_artist TEXT NOT NULL,
    target_album TEXT NOT NULL DEFAULT '',
    target_track TEXT NOT NULL,
    imported_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_import_history_job ON import_history(job_id);
