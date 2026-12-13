import { Capacitor } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';
import { create } from 'zustand';

const STORAGE_KEY = 'crate.remote.connection.v1';

export type PcStatus = 'unknown' | 'online' | 'offline';

export function isNativeMobile(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function isLocalDesktopHost(): boolean {
  if (isNativeMobile()) return false;
  if (typeof window === 'undefined') return true;
  const host = window.location.hostname.toLowerCase();
  return host === 'localhost' || host === '127.0.0.1' || host === 'tauri.localhost' || host === '';
}

export function normalizeBaseUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^(127\.|10\.|192\.168\.|100\.|localhost\b)/i.test(trimmed)) {
    return `http://${trimmed}`;
  }
  return `https://${trimmed}`;
}

interface PersistedConnection {
  serverBaseUrl: string;
  authToken: string | null;
}

function readLocalStorageConnection(): PersistedConnection {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { serverBaseUrl: '', authToken: null };
    const parsed = JSON.parse(raw) as Partial<PersistedConnection>;
    return {
      serverBaseUrl: typeof parsed.serverBaseUrl === 'string' ? normalizeBaseUrl(parsed.serverBaseUrl) : '',
      authToken: typeof parsed.authToken === 'string' && parsed.authToken.trim() ? parsed.authToken.trim() : null,
    };
  } catch {
    return { serverBaseUrl: '', authToken: null };
  }
}

async function writePersistedConnection(data: PersistedConnection): Promise<void> {
  const json = JSON.stringify(data);
  try {
    localStorage.setItem(STORAGE_KEY, json);
  } catch {
    // ignore web storage quota issues
  }
  if (isNativeMobile()) {
    try {
      await Preferences.set({ key: STORAGE_KEY, value: json });
    } catch {
      // ignore
    }
  }
}

interface ConnectionState {
  hydrated: boolean;
  serverBaseUrl: string;
  authToken: string | null;
  pcStatus: PcStatus;
  lastOnlineAt: number | null;
  authError: boolean;
  appVersion: string | null;
  hydrate: () => Promise<void>;
  setConnection: (url: string, token: string | null) => Promise<void>;
  clearConnection: () => Promise<void>;
  setAuthError: (v: boolean) => void;
  setPcStatus: (status: PcStatus, appVersion?: string | null) => void;
  checkHealth: () => Promise<boolean>;
}

const initialLocal = readLocalStorageConnection();
const desktopInitial = isLocalDesktopHost();

export const useConnectionStore = create<ConnectionState>((set, get) => ({
  hydrated: !isNativeMobile(),
  serverBaseUrl: desktopInitial
    ? ''
    : initialLocal.serverBaseUrl || (typeof window !== 'undefined' ? window.location.origin : ''),
  authToken: desktopInitial ? null : initialLocal.authToken,
  pcStatus: desktopInitial ? 'online' : 'unknown',
  lastOnlineAt: null,
  authError: false,
  appVersion: null,

  hydrate: async () => {
    if (get().hydrated) return;
    if (isNativeMobile()) {
      try {
        const res = await Preferences.get({ key: STORAGE_KEY });
        if (res.value) {
          const parsed = JSON.parse(res.value) as Partial<PersistedConnection>;
          const url = typeof parsed.serverBaseUrl === 'string' ? normalizeBaseUrl(parsed.serverBaseUrl) : '';
          const tok = typeof parsed.authToken === 'string' && parsed.authToken.trim() ? parsed.authToken.trim() : null;
          set({
            hydrated: true,
            serverBaseUrl: url,
            authToken: tok,
          });
          return;
        }
      } catch {
        // fallback to localStorage below
      }
    }
    const ls = readLocalStorageConnection();
    set({
      hydrated: true,
      serverBaseUrl:
        desktopInitial
          ? ''
          : ls.serverBaseUrl || (!isNativeMobile() && typeof window !== 'undefined' ? window.location.origin : ''),
      authToken: desktopInitial ? null : ls.authToken,
    });
  },

  setConnection: async (rawUrl, rawToken) => {
    const serverBaseUrl = normalizeBaseUrl(rawUrl);
    const authToken = rawToken && rawToken.trim() ? rawToken.trim() : null;
    await writePersistedConnection({ serverBaseUrl, authToken });
    set({
      hydrated: true,
      serverBaseUrl,
      authToken,
      authError: false,
      pcStatus: 'unknown',
    });
  },

  clearConnection: async () => {
    await writePersistedConnection({ serverBaseUrl: '', authToken: null });
    set({
      hydrated: true,
      serverBaseUrl: '',
      authToken: null,
      authError: false,
      pcStatus: 'unknown',
      lastOnlineAt: null,
    });
  },

  setAuthError: (authError) => set({ authError }),

  setPcStatus: (pcStatus, appVersion) =>
    set((s) => ({
      pcStatus,
      ...(pcStatus === 'online' ? { lastOnlineAt: Date.now(), authError: false } : {}),
      ...(appVersion !== undefined ? { appVersion } : s.appVersion !== undefined ? {} : {}),
    })),

  checkHealth: async () => {
    const { serverBaseUrl } = get();
    if (isNativeMobile() && !serverBaseUrl) {
      set({ pcStatus: 'offline' });
      return false;
    }
    const target = `${serverBaseUrl}/api/v1/health`;
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => ctrl.abort(), 4500);
    try {
      const res = await fetch(target, {
        method: 'GET',
        signal: ctrl.signal,
        cache: 'no-store',
      });
      if (!res.ok) {
        set({ pcStatus: 'offline' });
        return false;
      }
      const data = (await res.json().catch(() => null)) as { ok?: boolean; version?: string } | null;
      if (data?.ok) {
        set({
          pcStatus: 'online',
          lastOnlineAt: Date.now(),
          appVersion: data.version ?? null,
        });
        return true;
      }
      set({ pcStatus: 'offline' });
      return false;
    } catch {
      set({ pcStatus: 'offline' });
      return false;
    } finally {
      window.clearTimeout(timer);
    }
  },
}));

export function apiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const { serverBaseUrl } = useConnectionStore.getState();
  if (!serverBaseUrl) return path;
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${serverBaseUrl}${normalizedPath}`;
}

export function mediaUrl(path: string | null | undefined): string | null {
  if (!path) return null;
  if (
    path.startsWith('http://') ||
    path.startsWith('https://') ||
    path.startsWith('data:') ||
    path.startsWith('blob:')
  ) {
    return path;
  }
  const { serverBaseUrl, authToken } = useConnectionStore.getState();
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const full = serverBaseUrl ? `${serverBaseUrl}${normalizedPath}` : normalizedPath;
  if (!authToken) return full;
  const sep = full.includes('?') ? '&' : '?';
  return `${full}${sep}token=${encodeURIComponent(authToken)}`;
}

export function wsUrl(): string | null {
  const { serverBaseUrl, authToken } = useConnectionStore.getState();
  if (isNativeMobile() && !serverBaseUrl) return null;

  let base: string;
  if (serverBaseUrl) {
    if (serverBaseUrl.startsWith('https://')) {
      base = `wss://${serverBaseUrl.slice('https://'.length)}/ws`;
    } else if (serverBaseUrl.startsWith('http://')) {
      base = `ws://${serverBaseUrl.slice('http://'.length)}/ws`;
    } else {
      base = `wss://${serverBaseUrl}/ws`;
    }
  } else {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    base = `${proto}//${window.location.host}/ws`;
  }

  if (!authToken) return base;
  return `${base}?token=${encodeURIComponent(authToken)}`;
}

export function getAuthHeaders(): Record<string, string> {
  const { authToken } = useConnectionStore.getState();
  if (!authToken) return {};
  return { Authorization: `Bearer ${authToken}` };
}
