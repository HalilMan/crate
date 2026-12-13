import { Preferences } from '@capacitor/preferences';
import type { LocalAlbumSummary, LocalArtist } from '../api/types';

const SHELF_CACHE_KEY = 'crate.offline_shelf_cache.v1';

export interface OfflineShelfSnapshot {
  updatedAt: number;
  albums: LocalAlbumSummary[];
  artists: LocalArtist[];
}

export async function saveOfflineShelfSnapshot(snapshot: OfflineShelfSnapshot): Promise<void> {
  try {
    // Keep cache compact even for very large libraries
    const compact: OfflineShelfSnapshot = {
      updatedAt: snapshot.updatedAt,
      albums: snapshot.albums.slice(0, 600),
      artists: snapshot.artists.slice(0, 400),
    };
    const raw = JSON.stringify(compact);
    try {
      await Preferences.set({ key: SHELF_CACHE_KEY, value: raw });
    } catch {
      localStorage.setItem(SHELF_CACHE_KEY, raw);
    }
  } catch {
    // Ignore storage quota errors
  }
}

export async function loadOfflineShelfSnapshot(): Promise<OfflineShelfSnapshot | null> {
  try {
    let raw: string | null = null;
    try {
      const res = await Preferences.get({ key: SHELF_CACHE_KEY });
      raw = res.value;
    } catch {
      raw = localStorage.getItem(SHELF_CACHE_KEY);
    }
    if (!raw) return null;
    const parsed = JSON.parse(raw) as OfflineShelfSnapshot;
    if (!parsed || !Array.isArray(parsed.albums) || !Array.isArray(parsed.artists)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}
