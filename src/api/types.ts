export type QualityTier =
  | 'hires_verified'
  | 'cd_verified'
  | 'lossy_upgradeable'
  | 'unverified'
  | 'suspect';

export type ReleaseType = 'album' | 'ep' | 'single' | 'compilation' | 'unknown';

export interface LibraryStats {
  total_artists: number;
  total_albums: number;
  total_tracks: number;
  flac_count: number;
  mp3_count: number;
  wav_count: number;
  other_count: number;
  hires_count: number;
  lossy_upgradeable_count: number;
  local_only_artists: number;
  tracked_discography_artists: number;
  library_path: string;
  total_size_bytes: number;
  last_scan_at: number | null;
}

export interface LocalArtist {
  id: number;
  folder_name: string;
  display_name: string;
  deezer_id: string | null;
  mbid: string | null;
  itunes_id: string | null;
  image_url: string | null;
  banner_path: string | null;
  track_discography: boolean;
  is_local_only: boolean;
  album_count: number;
  track_count: number;
  mp3_count: number;
}

export interface LocalAlbum {
  id: number;
  artist_id: number;
  artist_name: string;
  folder_path: string;
  title: string;
  catalog_provider: string | null;
  catalog_id: string | null;
  release_type: ReleaseType;
  release_year: number | null;
  expected_tracks: number | null;
  owned_tracks: number;
  cover_path: string | null;
  cover_url: string | null;
  auto_fill: boolean;
  effective_owned_tracks?: number | null;
  paired_album_ids?: number[];
}

export interface LocalAlbumSummary {
  id: number;
  artist_id: number;
  artist_name: string;
  folder_path: string;
  title: string;
  catalog_provider: string | null;
  catalog_id: string | null;
  release_type: ReleaseType;
  release_year: number | null;
  expected_tracks: number | null;
  owned_tracks: number;
  effective_owned_tracks: number;
  paired_album_ids: number[];
  cover_path: string | null;
  cover_url: string | null;
  auto_fill: boolean;
  artist_is_local_only: boolean;
  artist_track_discography: boolean;
  latest_mtime: number;
  flac_count: number;
  wav_count: number;
  mp3_count: number;
  hires_count: number;
  max_bit_depth: number | null;
  max_sample_rate: number | null;
  primary_codec: string;
  quality_summary: string;
}

export interface PairedAlbumInfo {
  album_id: number;
  title: string;
  owned_tracks: number;
  is_auto: boolean;
}

export interface AlbumPairsResponse {
  pairs: PairedAlbumInfo[];
  candidates: LocalAlbum[];
}

export interface LocalTrack {
  id: number;
  album_id: number;
  artist_id: number;
  artist_name: string;
  album_title: string;
  file_path: string;
  filename: string;
  file_size: number;
  codec: string;
  bit_depth: number | null;
  sample_rate: number | null;
  bitrate_kbps: number | null;
  duration_ms: number | null;
  title: string;
  track_number: number | null;
  disc_number: number | null;
  isrc: string | null;
  quality_tier: QualityTier;
  audit_json: string | null;
}

export interface ForensicsReport {
  verdict: 'Pass' | 'Fail' | 'Suspect';
  reason: string | null;
  codec: string;
  bit_depth: number | null;
  sample_rate: number | null;
  md5_valid: boolean | null;
  zero_padded_ratio: number | null;
  detected_cutoff_hz: number | null;
  cliff_drop_db: number | null;
  upper_floor_db: number | null;
  spectrum_bins_db: number[];
  max_freq_hz: number;
}

export interface CatalogArtistResult {
  provider: string;
  id: string;
  name: string;
  image_url: string | null;
  local_artist_id: number | null;
  in_library: boolean;
  track_discography: boolean;
}

export interface CatalogAlbumResult {
  provider: string;
  id: string;
  title: string;
  artist_id: string;
  artist_name: string;
  cover_url: string | null;
  release_type: ReleaseType;
  release_date: string | null;
  track_count: number | null;
  explicit: boolean;
  local_album_id: number | null;
  owned_tracks: number;
}

export interface CatalogTrackResult {
  provider: string;
  id: string;
  title: string;
  artist_name: string;
  album_id: string;
  album_title: string;
  cover_url: string | null;
  duration_ms: number;
  track_number: number;
  disc_number: number;
  isrc: string | null;
  preview_url: string | null;
  explicit: boolean;
  local_track_id: number | null;
  local_quality_tier: QualityTier | null;
  local_codec: string | null;
  shared_from_album_id?: number | null;
  shared_from_album_title?: string | null;
}

export interface CatalogSearchResponse {
  query: string;
  corrected_query: string | null;
  artists: CatalogArtistResult[];
  albums: CatalogAlbumResult[];
  tracks: CatalogTrackResult[];
}

export interface CatalogAlbumDetail {
  album: CatalogAlbumResult;
  tracks: CatalogTrackResult[];
}

export interface CatalogArtistDetail {
  artist: CatalogArtistResult;
  albums: CatalogAlbumResult[];
  eps: CatalogAlbumResult[];
  singles: CatalogAlbumResult[];
  extras: CatalogAlbumResult[];
}

export interface MissingTrackItem {
  catalog_track_id: string;
  catalog_album_id: string;
  artist_name: string;
  album_title: string;
  release_type: ReleaseType;
  cover_url: string | null;
  title: string;
  track_number: number;
  disc_number: number;
  duration_ms: number;
  isrc: string | null;
  preview_url: string | null;
  reason: 'incomplete_album' | 'tracked_discography';
  local_album_id: number | null;
  replace_local_track_id: number | null;
}

export interface MissingAlbumGroup {
  catalog_album_id: string;
  artist_name: string;
  album_title: string;
  release_type: ReleaseType;
  release_date: string | null;
  cover_url: string | null;
  owned_count: number;
  total_count: number;
  reason: 'incomplete_album' | 'tracked_discography';
  local_album_id: number | null;
  auto_fill: boolean;
  tracks: MissingTrackItem[];
}

export interface MissingScanResponse {
  total_missing_tracks: number;
  groups: MissingAlbumGroup[];
}

export interface ClosestLocalCandidate {
  local_track_id: number;
  local_album_id: number;
  local_artist: string;
  local_album: string;
  local_title: string;
  track_number: number | null;
  duration_ms: number | null;
  duration_diff_ms: number | null;
  title_similarity: number;
  scope: string;
}

export interface MissingTrackDiagnostic {
  catalog_track_id: string;
  catalog_album_id: string;
  artist_name: string;
  album_title: string;
  track_number: number;
  title: string;
  duration_ms: number;
  local_album_id: number | null;
  local_album_title: string | null;
  reason_code: string;
  reason_detail: string;
  closest_local: ClosestLocalCandidate | null;
}

export interface MissingDiagnosticsResponse {
  generated_at: number;
  total_groups: number;
  total_missing_tracks: number;
  reason_counts: Record<string, number>;
  items: MissingTrackDiagnostic[];
  markdown: string;
}

export interface DownloadJob {
  id: string;
  target_artist: string;
  target_album: string;
  target_track: string;
  target_track_number: number | null;
  target_disc_number: number | null;
  target_duration_ms: number | null;
  catalog_album_id: string | null;
  catalog_track_id: string | null;
  cover_url: string | null;
  replace_local_track_id: number | null;
  quality_ceiling_json: string | null;
  status:
    | 'queued'
    | 'awaiting_selection'
    | 'searching'
    | 'downloading'
    | 'verifying'
    | 'importing'
    | 'completed'
    | 'failed'
    | 'needs_review';
  progress: number;
  speed_bps: number;
  chosen_peer: string | null;
  chosen_remote_path: string | null;
  forensics_json: string | null;
  candidates_json: string | null;
  attempts: number;
  error_msg: string | null;
  imported_path?: string | null;
  explicit_pick?: boolean;
  created_at: number;
  updated_at: number;
}

export interface SoulseekCandidate {
  username: string;
  filename: string;
  directory: string;
  size: number;
  codec: string;
  bit_depth: number | null;
  sample_rate: number | null;
  bitrate_kbps: number | null;
  duration_sec: number | null;
  has_free_slot: boolean;
  queue_length: number;
  upload_speed_bps: number;
  score: number;
  is_outlier_suspect: boolean;
  is_lossy: boolean;
  title_similarity?: number;
  duration_diff_sec?: number | null;
  is_fallback_match?: boolean;
  quality_tier?: number;
  peer_fake_count?: number;
  artist_match?: boolean;
  peer_reject_count?: number;
  peer_on_cooldown?: boolean;
  peer_unreliable?: boolean;
}

export interface JobCandidatesResponse {
  job_id: string;
  query_used: string;
  swarm_ceiling_label: string;
  candidates: SoulseekCandidate[];
  from_cache: boolean;
}

export interface SoulseekSearchResponse {
  query: string;
  swarm_ceiling_label: string;
  total_results: number;
  candidates: SoulseekCandidate[];
}

export interface SlskdStatus {
  installed: boolean;
  running: boolean;
  paused_by_user: boolean;
  connected: boolean;
  logged_in: boolean;
  username_configured: boolean;
  listen_port: number;
  upnp_enabled: boolean;
  upnp_mapped: boolean;
  upnp_error: string | null;
  shared_directories: string[];
  error: string | null;
}

export interface AppSettings {
  library_path: string;
  server_port: number;
  soulseek_username: string;
  has_soulseek_password: boolean;
  listen_port: number;
  upnp_enabled: boolean;
  allow_lossy_fallback: boolean;
  prefer_hires_24bit: boolean;
  manual_source_selection: boolean;
  search_interval_ms: number;
  excluded_share_dirs: string[];
  local_only_folders: string[];
  launch_at_startup: boolean;
  minimize_to_tray_on_close: boolean;
  desktop_notifications_on_import: boolean;
  forensics_mode: 'smart' | 'strict';
  fetch_lyrics_on_import: boolean;
  max_concurrent_downloads: number;
  min_peer_speed_kbps: number;
  auto_clear_completed_mins: number;
  filename_template: string;
  remote_public_url: string;
  remote_access_enabled: boolean;
  custom_titlebar: boolean;
  app_icon: string;
}

export interface PeerReputationItem {
  username: string;
  avg_speed_bps: number;
  completed_count: number;
  stall_count: number;
  fake_count: number;
  reject_count: number;
  cooldown_until: number;
  is_cooled_down: boolean;
  last_seen: number;
}

export interface PlaylistTrackDiff {
  index: number;
  title: string;
  artist_name: string;
  album_title: string;
  cover_url: string | null;
  duration_ms: number;
  track_number: number;
  catalog_album_id: string | null;
  catalog_track_id: string | null;
  isrc: string | null;
  preview_url: string | null;
  local_track_id: number | null;
  local_quality_tier: QualityTier | null;
  local_codec: string | null;
}

export interface PlaylistImportResponse {
  source: string;
  playlist_name: string;
  cover_url: string | null;
  total_tracks: number;
  owned_count: number;
  missing_count: number;
  tracks: PlaylistTrackDiff[];
}

export interface RemotePairingInfo {
  url: string;
  token: string;
  remote_access_enabled: boolean;
  server_port: number;
}

export interface UpdaterCheckResponse {
  current_version: string;
  available: boolean;
  version: string | null;
  notes: string | null;
  pub_date: string | null;
  error: string | null;
}

export interface AuditSummary {
  total_tracks: number;
  mp3_tracks: LocalTrack[];
  lossy_tracks: LocalTrack[];
  wav_tracks: LocalTrack[];
  suspect_tracks: LocalTrack[];
  verified_hires_count: number;
  verified_cd_count: number;
  unverified_flac_count: number;
}

export interface RadarRelease {
  provider: string;
  id: string;
  title: string;
  artist_id: string;
  artist_name: string;
  local_artist_id: number;
  cover_url: string | null;
  release_type: string;
  release_date: string;
  days_ago: number;
  track_count: number | null;
  explicit: boolean;
}

export interface RadarResponse {
  generated_at: number;
  followed_artists: number;
  releases: RadarRelease[];
}

export interface HomeRecommendationItem {
  provider: string;
  id: string;
  title: string;
  artist_id: string;
  artist_name: string;
  cover_url: string | null;
  release_type: ReleaseType;
  release_date: string | null;
  track_count: number | null;
  explicit: boolean;
  reason: string;
}

export interface HomeRecommendationsResponse {
  generated_at: number;
  recommended: HomeRecommendationItem[];
  discography_gaps: HomeRecommendationItem[];
}
