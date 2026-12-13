import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';
import { create } from 'zustand';
import { api, type EnqueueTrackInput } from '../api/client';
import type {
  CatalogAlbumDetail,
  CatalogAlbumResult,
  CatalogArtistResult,
  CatalogSearchResponse,
  CatalogTrackResult,
  ReleaseType,
} from '../api/types';

const STORAGE_KEY = 'crate.offline.queue.v1';

export interface OfflineQueueItem {
  id: string;
  queuedAt: number;
  input: EnqueueTrackInput;
}

function readLocalOfflineQueue(): OfflineQueueItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OfflineQueueItem[]) : [];
  } catch {
    return [];
  }
}

async function persistOfflineQueue(items: OfflineQueueItem[]): Promise<void> {
  const json = JSON.stringify(items);
  try {
    localStorage.setItem(STORAGE_KEY, json);
  } catch {
    // ignore
  }
  try {
    if (Capacitor.isNativePlatform()) {
      await Preferences.set({ key: STORAGE_KEY, value: json });
    }
  } catch {
    // ignore
  }
}

function dedupeKey(input: EnqueueTrackInput): string {
  if (input.catalog_track_id) return `ct:${input.catalog_track_id}`;
  return `nt:${input.target_artist.trim().toLowerCase()}::${input.target_track.trim().toLowerCase()}`;
}

interface OfflineQueueState {
  hydrated: boolean;
  items: OfflineQueueItem[];
  syncing: boolean;
  lastSyncResult: string | null;
  hydrate: () => Promise<void>;
  enqueueOffline: (inputs: EnqueueTrackInput[]) => Promise<number>;
  removeItem: (id: string) => Promise<void>;
  clearAll: () => Promise<void>;
  flushToPc: () => Promise<{ synced: number; remaining: number }>;
}

export const useOfflineQueueStore = create<OfflineQueueState>((set, get) => ({
  hydrated: !Capacitor.isNativePlatform(),
  items: readLocalOfflineQueue(),
  syncing: false,
  lastSyncResult: null,

  hydrate: async () => {
    if (get().hydrated) return;
    try {
      if (Capacitor.isNativePlatform()) {
        const res = await Preferences.get({ key: STORAGE_KEY });
        if (res.value) {
          const parsed = JSON.parse(res.value);
          if (Array.isArray(parsed)) {
            set({ hydrated: true, items: parsed as OfflineQueueItem[] });
            return;
          }
        }
      }
    } catch {
      // ignore
    }
    set({ hydrated: true, items: readLocalOfflineQueue() });
  },

  enqueueOffline: async (inputs) => {
    const existing = get().items;
    const seen = new Set(existing.map((i) => dedupeKey(i.input)));
    const added: OfflineQueueItem[] = [];
    const now = Date.now();
    for (const inp of inputs) {
      const k = dedupeKey(inp);
      if (seen.has(k)) continue;
      seen.add(k);
      added.push({
        id: `oq-${now}-${Math.random().toString(36).slice(2, 7)}`,
        queuedAt: now,
        input: inp,
      });
    }
    if (added.length === 0) return 0;
    const next = [...added, ...existing];
    set({ items: next });
    await persistOfflineQueue(next);
    return added.length;
  },

  removeItem: async (id) => {
    const next = get().items.filter((i) => i.id !== id);
    set({ items: next });
    await persistOfflineQueue(next);
  },

  clearAll: async () => {
    set({ items: [] });
    await persistOfflineQueue([]);
  },

  flushToPc: async () => {
    const cur = get().items;
    if (cur.length === 0 || get().syncing) {
      return { synced: 0, remaining: cur.length };
    }
    set({ syncing: true, lastSyncResult: null });
    try {
      const res = await api.enqueueDownloads(cur.map((i) => i.input));
      const count = res.queued || cur.length;
      set({
        items: [],
        syncing: false,
        lastSyncResult: `Synced ${count} queued track${count === 1 ? '' : 's'} to PC`,
      });
      await persistOfflineQueue([]);
      return { synced: count, remaining: 0 };
    } catch (err) {
      set({
        syncing: false,
        lastSyncResult: (err as Error).message,
      });
      return { synced: 0, remaining: cur.length };
    }
  },
}));

async function httpGetJson<T>(url: string): Promise<T> {
  if (Capacitor.isNativePlatform()) {
    const res = await CapacitorHttp.get({ url, connectTimeout: 8000, readTimeout: 8000 });
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`HTTP ${res.status}`);
    }
    return (typeof res.data === 'string' ? JSON.parse(res.data) : res.data) as T;
  }
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  return (await resp.json()) as T;
}

function mapDeezerReleaseType(raw?: string): ReleaseType {
  switch ((raw ?? '').toLowerCase()) {
    case 'ep':
      return 'ep';
    case 'single':
      return 'single';
    case 'compile':
    case 'compilation':
      return 'compilation';
    case 'album':
      return 'album';
    default:
      return 'unknown';
  }
}

export async function searchPublicCatalogOffline(query: string): Promise<CatalogSearchResponse> {
  const q = query.trim();
  if (!q) {
    return { query, corrected_query: null, artists: [], albums: [], tracks: [] };
  }

  try {
    const enc = encodeURIComponent(q);
    const [trackRes, albumRes, artistRes] = await Promise.all([
      httpGetJson<{ data?: any[] }>(`https://api.deezer.com/search/track?q=${enc}&limit=16`),
      httpGetJson<{ data?: any[] }>(`https://api.deezer.com/search/album?q=${enc}&limit=12`),
      httpGetJson<{ data?: any[] }>(`https://api.deezer.com/search/artist?q=${enc}&limit=8`),
    ]);

    const artists: CatalogArtistResult[] = (artistRes.data ?? []).map((a) => ({
      provider: 'deezer',
      id: String(a.id),
      name: String(a.name ?? ''),
      image_url: a.picture_medium ?? a.picture_xl ?? null,
      local_artist_id: null,
      in_library: false,
      track_discography: false,
    }));

    const albums: CatalogAlbumResult[] = (albumRes.data ?? []).map((al) => ({
      provider: 'deezer',
      id: String(al.id),
      title: String(al.title ?? ''),
      artist_id: String(al.artist?.id ?? ''),
      artist_name: String(al.artist?.name ?? ''),
      cover_url: al.cover_medium ?? al.cover_big ?? null,
      release_type: mapDeezerReleaseType(al.record_type),
      release_date: null,
      track_count: typeof al.nb_tracks === 'number' ? al.nb_tracks : null,
      explicit: Boolean(al.explicit_lyrics),
      local_album_id: null,
      owned_tracks: 0,
    }));

    const tracks: CatalogTrackResult[] = (trackRes.data ?? []).map((t) => ({
      provider: 'deezer',
      id: String(t.id),
      title: String(t.title ?? ''),
      artist_name: String(t.artist?.name ?? ''),
      album_id: String(t.album?.id ?? ''),
      album_title: String(t.album?.title ?? ''),
      cover_url: t.album?.cover_medium ?? t.album?.cover_big ?? null,
      duration_ms: typeof t.duration === 'number' ? t.duration * 1000 : 0,
      track_number: 1,
      disc_number: 1,
      isrc: null,
      preview_url: t.preview ?? null,
      explicit: Boolean(t.explicit_lyrics),
      local_track_id: null,
      local_quality_tier: null,
      local_codec: null,
    }));

    if (artists.length || albums.length || tracks.length) {
      return { query: q, corrected_query: null, artists, albums, tracks };
    }
  } catch {
    // Fallback to iTunes Search API
  }

  const itunes = await httpGetJson<{ results?: any[] }>(
    `https://itunes.apple.com/search?term=${encodeURIComponent(q)}&entity=song&limit=20`,
  );
  const albumMap = new Map<string, CatalogAlbumResult>();
  const tracks: CatalogTrackResult[] = [];

  for (const r of itunes.results ?? []) {
    const albumId = String(r.collectionId ?? '');
    const artwork = typeof r.artworkUrl100 === 'string'
      ? r.artworkUrl100.replace('100x100', '400x400')
      : null;
    if (albumId && !albumMap.has(albumId)) {
      albumMap.set(albumId, {
        provider: 'itunes',
        id: albumId,
        title: String(r.collectionName ?? ''),
        artist_id: String(r.artistId ?? ''),
        artist_name: String(r.artistName ?? ''),
        cover_url: artwork,
        release_type: 'album',
        release_date: r.releaseDate ? String(r.releaseDate).slice(0, 10) : null,
        track_count: typeof r.trackCount === 'number' ? r.trackCount : null,
        explicit: r.trackExplicitness === 'explicit',
        local_album_id: null,
        owned_tracks: 0,
      });
    }
    tracks.push({
      provider: 'itunes',
      id: String(r.trackId ?? ''),
      title: String(r.trackName ?? ''),
      artist_name: String(r.artistName ?? ''),
      album_id: albumId,
      album_title: String(r.collectionName ?? ''),
      cover_url: artwork,
      duration_ms: typeof r.trackTimeMillis === 'number' ? r.trackTimeMillis : 0,
      track_number: typeof r.trackNumber === 'number' ? r.trackNumber : 1,
      disc_number: typeof r.discNumber === 'number' ? r.discNumber : 1,
      isrc: null,
      preview_url: r.previewUrl ?? null,
      explicit: r.trackExplicitness === 'explicit',
      local_track_id: null,
      local_quality_tier: null,
      local_codec: null,
    });
  }

  return {
    query: q,
    corrected_query: null,
    artists: [],
    albums: Array.from(albumMap.values()),
    tracks,
  };
}

export async function getPublicAlbumOffline(
  provider: string,
  albumId: string,
): Promise<CatalogAlbumDetail> {
  if (provider === 'deezer') {
    const d = await httpGetJson<any>(`https://api.deezer.com/album/${encodeURIComponent(albumId)}`);
    const cover = d.cover_big ?? d.cover_medium ?? null;
    const album: CatalogAlbumResult = {
      provider: 'deezer',
      id: String(d.id ?? albumId),
      title: String(d.title ?? ''),
      artist_id: String(d.artist?.id ?? ''),
      artist_name: String(d.artist?.name ?? ''),
      cover_url: cover,
      release_type: mapDeezerReleaseType(d.record_type),
      release_date: d.release_date ?? null,
      track_count: typeof d.nb_tracks === 'number' ? d.nb_tracks : (d.tracks?.data?.length ?? null),
      explicit: Boolean(d.explicit_lyrics),
      local_album_id: null,
      owned_tracks: 0,
    };
    const tracks: CatalogTrackResult[] = (d.tracks?.data ?? []).map((t: any, idx: number) => ({
      provider: 'deezer',
      id: String(t.id),
      title: String(t.title ?? ''),
      artist_name: String(t.artist?.name ?? album.artist_name),
      album_id: album.id,
      album_title: album.title,
      cover_url: cover,
      duration_ms: typeof t.duration === 'number' ? t.duration * 1000 : 0,
      track_number: typeof t.track_position === 'number' ? t.track_position : idx + 1,
      disc_number: typeof t.disk_number === 'number' ? t.disk_number : 1,
      isrc: t.isrc ?? null,
      preview_url: t.preview ?? null,
      explicit: Boolean(t.explicit_lyrics),
      local_track_id: null,
      local_quality_tier: null,
      local_codec: null,
    }));
    return { album, tracks };
  }

  const it = await httpGetJson<{ results?: any[] }>(
    `https://itunes.apple.com/lookup?id=${encodeURIComponent(albumId)}&entity=song`,
  );
  const rows = it.results ?? [];
  const col = rows.find((r) => r.wrapperType === 'collection') ?? rows[0] ?? {};
  const cover = typeof col.artworkUrl100 === 'string'
    ? col.artworkUrl100.replace('100x100', '500x500')
    : null;
  const tracks: CatalogTrackResult[] = rows
    .filter((r) => r.wrapperType === 'track')
    .map((r, idx) => ({
      provider: 'itunes',
      id: String(r.trackId ?? ''),
      title: String(r.trackName ?? ''),
      artist_name: String(r.artistName ?? col.artistName ?? ''),
      album_id: String(col.collectionId ?? albumId),
      album_title: String(col.collectionName ?? ''),
      cover_url: cover,
      duration_ms: typeof r.trackTimeMillis === 'number' ? r.trackTimeMillis : 0,
      track_number: typeof r.trackNumber === 'number' ? r.trackNumber : idx + 1,
      disc_number: typeof r.discNumber === 'number' ? r.discNumber : 1,
      isrc: null,
      preview_url: r.previewUrl ?? null,
      explicit: r.trackExplicitness === 'explicit',
      local_track_id: null,
      local_quality_tier: null,
      local_codec: null,
    }));

  return {
    album: {
      provider: 'itunes',
      id: String(col.collectionId ?? albumId),
      title: String(col.collectionName ?? ''),
      artist_id: String(col.artistId ?? ''),
      artist_name: String(col.artistName ?? ''),
      cover_url: cover,
      release_type: 'album',
      release_date: col.releaseDate ? String(col.releaseDate).slice(0, 10) : null,
      track_count: typeof col.trackCount === 'number' ? col.trackCount : tracks.length,
      explicit: col.collectionExplicitness === 'explicit',
      local_album_id: null,
      owned_tracks: 0,
    },
    tracks,
  };
}
