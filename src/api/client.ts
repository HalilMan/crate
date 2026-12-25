import {
  apiUrl,
  getAuthHeaders,
  normalizeBaseUrl,
  useConnectionStore,
} from '../state/connection';
import type {
  AlbumPairsResponse,
  AppSettings,
  AuditSummary,
  CatalogAlbumDetail,
  CatalogArtistDetail,
  CatalogArtistResult,
  CatalogSearchResponse,
  DownloadJob,
  ForensicsReport,
  HomeRecommendationsResponse,
  JobCandidatesResponse,
  LibraryStats,
  LocalAlbum,
  LocalAlbumSummary,
  LocalArtist,
  LocalTrack,
  MissingDiagnosticsResponse,
  MissingScanResponse,
  PeerReputationItem,
  PlaylistImportResponse,
  RadarResponse,
  RemotePairingInfo,
  SlskdStatus,
  SoulseekSearchResponse,
  UpdaterCheckResponse,
} from './types';

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(apiUrl(path), {
    ...init,
    headers: {
      ...getAuthHeaders(),
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  if (res.status === 401) {
    useConnectionStore.getState().setAuthError(true);
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(text || `HTTP ${res.status}`);
  }
  if (res.status === 204) {
    return undefined as T;
  }
  return (await res.json()) as T;
}

export async function testRemoteConnection(
  rawUrl: string,
  rawToken: string,
): Promise<{ ok: boolean; version?: string; error?: string }> {
  const base = normalizeBaseUrl(rawUrl);
  const token = rawToken.trim();
  if (!base) return { ok: false, error: 'Server URL is required' };
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), 7000);
  try {
    const healthRes = await fetch(`${base}/api/v1/health`, {
      signal: ctrl.signal,
      cache: 'no-store',
    });
    if (!healthRes.ok) {
      return { ok: false, error: `PC unreachable (HTTP ${healthRes.status})` };
    }
    const healthJson = (await healthRes.json().catch(() => null)) as {
      ok?: boolean;
      version?: string;
    } | null;
    if (!healthJson?.ok) {
      return { ok: false, error: 'Unexpected response from /api/v1/health' };
    }

    const authRes = await fetch(`${base}/api/v1/settings`, {
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        'Content-Type': 'application/json',
      },
      signal: ctrl.signal,
      cache: 'no-store',
    });
    if (authRes.status === 401) {
      return { ok: false, error: 'Invalid access token (401 Unauthorized)' };
    }
    if (authRes.status === 403) {
      return { ok: false, error: 'Remote access is disabled on Crate desktop' };
    }
    if (!authRes.ok) {
      return { ok: false, error: `Auth check failed (HTTP ${authRes.status})` };
    }
    return { ok: true, version: healthJson.version };
  } catch (err) {
    const msg = (err as Error).name === 'AbortError'
      ? 'Connection timed out (is PC awake & Caddy running?)'
      : (err as Error).message || 'Network error';
    return { ok: false, error: msg };
  } finally {
    window.clearTimeout(timer);
  }
}

export interface EnqueueTrackInput {
  target_artist: string;
  target_album: string;
  target_track: string;
  target_track_number?: number | null;
  target_disc_number?: number | null;
  target_duration_ms?: number | null;
  target_isrc?: string | null;
  catalog_album_id?: string | null;
  catalog_track_id?: string | null;
  cover_url?: string | null;
  replace_local_track_id?: number | null;
  preferred_peer?: string | null;
  preferred_remote_path?: string | null;
  require_selection?: boolean;
}

const GENERIC_ARTIST_NAMES = new Set([
  'various artists',
  'various',
  'va',
  'unknown artist',
  'unknown',
  'soundtrack',
  'original soundtrack',
  'ost',
  'artist',
  'none',
  'untitled',
]);

export function normalizeArtistMatchName(raw: string): string {
  return raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function stripLeadingThe(norm: string): string {
  return norm.startsWith('the ') ? norm.slice(4).trim() : norm;
}

export function pickMatchingCatalogArtist(
  queryName: string,
  candidates: CatalogArtistResult[],
  localArtistId?: number | null,
): CatalogArtistResult | null {
  const trimmed = queryName.trim();
  const normQuery = normalizeArtistMatchName(trimmed);
  if (!normQuery || normQuery.length < 2 || GENERIC_ARTIST_NAMES.has(normQuery)) {
    return null;
  }

  // 1. Direct local_artist_id link returned by backend
  if (localArtistId != null) {
    const linked = candidates.find((c) => c.local_artist_id === localArtistId);
    if (linked) return linked;
  }

  const preferProvider = (matches: CatalogArtistResult[]): CatalogArtistResult =>
    matches.find((m) => m.provider === 'deezer') ?? matches[0]!;

  // 2. Exact case-insensitive match
  const lowerQuery = trimmed.toLowerCase();
  const exactRaw = candidates.filter((c) => c.name.trim().toLowerCase() === lowerQuery);
  if (exactRaw.length > 0) return preferProvider(exactRaw);

  // 3. Exact normalized match (diacritics, punctuation, & vs and)
  const exactNorm = candidates.filter(
    (c) => normalizeArtistMatchName(c.name) === normQuery,
  );
  if (exactNorm.length > 0) return preferProvider(exactNorm);

  // 4. Leading "The " difference on sufficiently specific names (>= 4 chars core)
  const coreQuery = stripLeadingThe(normQuery);
  if (coreQuery.length >= 4 && !GENERIC_ARTIST_NAMES.has(coreQuery)) {
    const exactCore = candidates.filter((c) => {
      const cNorm = normalizeArtistMatchName(c.name);
      return cNorm.length > 0 && stripLeadingThe(cNorm) === coreQuery;
    });
    if (exactCore.length > 0) return preferProvider(exactCore);
  }

  return null;
}

export const api = {
  // Library
  getLibraryStats: () => apiFetch<LibraryStats>('/api/v1/library/stats'),
  triggerLibraryScan: () => apiFetch<{ started: boolean }>('/api/v1/library/scan', { method: 'POST' }),
  getArtists: (q?: string) =>
    apiFetch<LocalArtist[]>(`/api/v1/library/artists${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  getAlbums: (opts?: {
    q?: string;
    sort?: 'recent' | 'alpha' | 'year' | 'incomplete';
    limit?: number;
  }) => {
    const params = new URLSearchParams();
    if (opts?.q && opts.q.trim()) params.set('q', opts.q.trim());
    if (opts?.sort) params.set('sort', opts.sort);
    if (opts?.limit && opts.limit > 0) params.set('limit', String(opts.limit));
    const qs = params.toString();
    return apiFetch<LocalAlbumSummary[]>(`/api/v1/library/albums${qs ? `?${qs}` : ''}`);
  },
  getArtistDetail: (id: number) =>
    apiFetch<{ artist: LocalArtist; albums: LocalAlbum[] }>(`/api/v1/library/artists/${id}`),
  patchArtist: (id: number, body: { track_discography?: boolean; is_local_only?: boolean }) =>
    apiFetch<LocalArtist>(`/api/v1/library/artists/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  followCatalogArtist: (body: {
    provider: string;
    catalog_id: string;
    name: string;
    image_url?: string | null;
    track_discography: boolean;
  }) =>
    apiFetch<LocalArtist>('/api/v1/library/artists/follow', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  getAlbumDetail: (id: number) =>
    apiFetch<{ album: LocalAlbum; tracks: LocalTrack[] }>(`/api/v1/library/albums/${id}`),
  patchAlbum: (id: number, body: { auto_fill?: boolean }) =>
    apiFetch<LocalAlbum>(`/api/v1/library/albums/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  getAlbumPairs: (id: number) =>
    apiFetch<AlbumPairsResponse>(`/api/v1/library/albums/${id}/pairs`),
  addAlbumPair: (id: number, pairedAlbumId: number) =>
    apiFetch<AlbumPairsResponse>(`/api/v1/library/albums/${id}/pairs`, {
      method: 'POST',
      body: JSON.stringify({ paired_album_id: pairedAlbumId }),
    }),
  removeAlbumPair: (id: number, otherId: number) =>
    apiFetch<AlbumPairsResponse>(`/api/v1/library/albums/${id}/pairs/${otherId}`, {
      method: 'DELETE',
    }),
  searchLocalTracks: (q: string) =>
    apiFetch<LocalTrack[]>(`/api/v1/library/tracks?q=${encodeURIComponent(q)}`),
  revealInExplorer: (body: { album_id?: number; track_id?: number }) =>
    apiFetch<{ ok: boolean; path?: string }>('/api/v1/library/reveal', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  fixAlbumCover: (albumId: number) =>
    apiFetch<{ ok: boolean; cover_path: string; cover_url: string }>(
      `/api/v1/library/albums/${albumId}/fix-cover`,
      { method: 'POST' },
    ),

  // Catalog ("what he meant to write")
  searchCatalog: (q: string, refresh = false) =>
    apiFetch<CatalogSearchResponse>(
      `/api/v1/catalog/search?q=${encodeURIComponent(q)}${refresh ? '&refresh=true' : ''}`,
    ),
  resolveCatalogArtistByName: async (
    artistName: string,
    localArtistId?: number | null,
    refresh = false,
  ): Promise<CatalogArtistResult | null> => {
    const trimmed = artistName.trim();
    const norm = normalizeArtistMatchName(trimmed);
    if (!norm || norm.length < 2 || GENERIC_ARTIST_NAMES.has(norm)) {
      return null;
    }
    const artists = await apiFetch<CatalogArtistResult[]>(
      `/api/v1/catalog/artist/resolve?name=${encodeURIComponent(trimmed)}${refresh ? '&refresh=true' : ''}`,
    );
    return pickMatchingCatalogArtist(trimmed, artists ?? [], localArtistId);
  },
  getCatalogArtist: (provider: string, id: string, includeExtras = false, refresh = false) =>
    apiFetch<CatalogArtistDetail>(
      `/api/v1/catalog/artist/${encodeURIComponent(provider)}/${encodeURIComponent(id)}?include_extras=${includeExtras}${refresh ? '&refresh=true' : ''}`,
    ),
  getCatalogAlbum: (
    provider: string,
    id: string,
    localAlbumId?: number | null,
    refresh = false,
  ) => {
    const params = new URLSearchParams();
    if (localAlbumId) params.set('local_album_id', String(localAlbumId));
    if (refresh) params.set('refresh', 'true');
    const qs = params.toString();
    return apiFetch<CatalogAlbumDetail>(
      `/api/v1/catalog/album/${encodeURIComponent(provider)}/${encodeURIComponent(id)}${qs ? `?${qs}` : ''}`,
    );
  },
  importPlaylist: (url: string) =>
    apiFetch<PlaylistImportResponse>('/api/v1/catalog/import-playlist', {
      method: 'POST',
      body: JSON.stringify({ url }),
    }),
  getHomeRecommendations: (refresh = false) =>
    apiFetch<HomeRecommendationsResponse>(
      `/api/v1/catalog/recommendations${refresh ? '?refresh=true' : ''}`,
    ),

  // Missing & New Releases Radar
  scanMissing: (forceRefresh = false) =>
    apiFetch<MissingScanResponse>(`/api/v1/missing/scan?refresh=${forceRefresh}`, { method: 'POST' }),
  getMissingSummary: () => apiFetch<MissingScanResponse>('/api/v1/missing/summary'),
  getMissingDiagnostics: (refresh = false) =>
    apiFetch<MissingDiagnosticsResponse>(`/api/v1/missing/diagnostics?refresh=${refresh}`),
  getRadarDrops: () => apiFetch<RadarResponse>('/api/v1/radar/new-drops'),
  refreshRadarDrops: () => apiFetch<RadarResponse>('/api/v1/radar/refresh', { method: 'POST' }),
  dismissRadarDrop: (releaseId: string) =>
    apiFetch<{ ok: boolean }>('/api/v1/radar/dismiss', {
      method: 'POST',
      body: JSON.stringify({ release_id: releaseId }),
    }),

  // Downloads & Soulseek
  getJobs: () => apiFetch<DownloadJob[]>('/api/v1/downloads'),
  enqueueDownloads: (items: EnqueueTrackInput[]) =>
    apiFetch<{ queued: number; jobs: DownloadJob[] }>('/api/v1/downloads/enqueue', {
      method: 'POST',
      body: JSON.stringify({ items }),
    }),
  cancelJob: (id: string) => apiFetch<void>(`/api/v1/downloads/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  retryJob: (id: string) => apiFetch<DownloadJob>(`/api/v1/downloads/${encodeURIComponent(id)}/retry`, { method: 'POST' }),
  retryFailedJobs: () =>
    apiFetch<{ retried: number }>('/api/v1/downloads/retry-failed', { method: 'POST' }),
  approveSuspectJob: (id: string) =>
    apiFetch<DownloadJob>(`/api/v1/downloads/${encodeURIComponent(id)}/approve`, { method: 'POST' }),
  approveAllSuspectJobs: () =>
    apiFetch<{ approved: number; failed: string[] }>('/api/v1/downloads/approve-all-suspect', {
      method: 'POST',
    }),
  trashAndRepickJob: (id: string) =>
    apiFetch<DownloadJob>(`/api/v1/downloads/${encodeURIComponent(id)}/trash-and-repick`, {
      method: 'POST',
    }),
  getJobCandidates: (id: string, opts?: { q?: string; refresh?: boolean }) => {
    const params = new URLSearchParams();
    if (opts?.q && opts.q.trim()) params.set('q', opts.q.trim());
    if (opts?.refresh) params.set('refresh', 'true');
    const qs = params.toString();
    return apiFetch<JobCandidatesResponse>(
      `/api/v1/downloads/${encodeURIComponent(id)}/candidates${qs ? `?${qs}` : ''}`,
    );
  },
  selectJobCandidate: (
    id: string,
    body: { username?: string; filename?: string; size?: number; next_best?: boolean },
  ) =>
    apiFetch<DownloadJob>(`/api/v1/downloads/${encodeURIComponent(id)}/select-candidate`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  clearCompletedJobs: () => apiFetch<void>('/api/v1/downloads/clear-completed', { method: 'POST' }),
  clearFailedJobs: () => apiFetch<void>('/api/v1/downloads/clear-failed', { method: 'POST' }),
  getPeerReputations: () => apiFetch<PeerReputationItem[]>('/api/v1/downloads/peers'),
  resetPeerReputation: (username: string) =>
    apiFetch<{ ok: boolean }>(`/api/v1/downloads/peers/${encodeURIComponent(username)}`, {
      method: 'DELETE',
    }),
  resetAllPeerReputations: (scope?: 'cooldown' | 'all') =>
    apiFetch<{ ok: boolean; removed: number }>(
      `/api/v1/downloads/peers${scope === 'cooldown' ? '?scope=cooldown' : ''}`,
      { method: 'DELETE' },
    ),

  // Direct Soulseek
  searchSoulseekDirect: (q: string) =>
    apiFetch<SoulseekSearchResponse>(`/api/v1/soulseek/search?q=${encodeURIComponent(q)}`, { method: 'POST' }),
  getSlskdStatus: () => apiFetch<SlskdStatus>('/api/v1/slskd/status'),
  pauseSlskd: () => apiFetch<SlskdStatus>('/api/v1/slskd/pause', { method: 'POST' }),
  resumeSlskd: () => apiFetch<SlskdStatus>('/api/v1/slskd/resume', { method: 'POST' }),

  // Audit
  getAuditSummary: () => apiFetch<AuditSummary>('/api/v1/audit/summary'),
  auditLocalTrack: (trackId: number) =>
    apiFetch<{ track: LocalTrack; report: ForensicsReport }>(`/api/v1/audit/track/${trackId}`, {
      method: 'POST',
    }),
  auditBatchFlacs: (limit = 25) =>
    apiFetch<{ audited: number }>(`/api/v1/audit/batch?limit=${limit}`, { method: 'POST' }),

  // Settings, Remote Pairing & UI
  getHealth: () =>
    apiFetch<{ ok: boolean; app: string; version: string }>('/api/v1/health'),
  getRemotePairing: () => apiFetch<RemotePairingInfo>('/api/v1/remote/pairing'),
  regenerateRemoteToken: () =>
    apiFetch<RemotePairingInfo>('/api/v1/remote/regenerate-token', { method: 'POST' }),
  getSettings: () => apiFetch<AppSettings>('/api/v1/settings'),
  updateSettings: (patch: Partial<AppSettings> & { soulseek_password?: string }) =>
    apiFetch<AppSettings>('/api/v1/settings', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
  setNativeZoom: (zoom: number) =>
    apiFetch<{ applied_native: boolean; zoom: number }>('/api/v1/ui/zoom', {
      method: 'POST',
      body: JSON.stringify({ zoom }),
    }),
  getWindowState: () => apiFetch<{ maximized: boolean }>('/api/v1/ui/window/state'),
  windowAction: (action: 'minimize' | 'toggle_maximize' | 'close' | 'start_dragging') =>
    apiFetch<{ ok: boolean; maximized: boolean }>('/api/v1/ui/window/action', {
      method: 'POST',
      body: JSON.stringify({ action }),
    }),
  pickLibraryFolder: () => apiFetch<{ path: string | null }>('/api/v1/system/pick-folder', { method: 'POST' }),
  cleanupStaging: () =>
    apiFetch<{ removed_files: number; freed_bytes: number }>('/api/v1/system/cleanup-staging', {
      method: 'POST',
    }),
  checkDesktopUpdate: () => apiFetch<UpdaterCheckResponse>('/api/v1/updater/check'),
  installDesktopUpdate: () =>
    apiFetch<{ started: boolean }>('/api/v1/updater/install', { method: 'POST' }),
};
