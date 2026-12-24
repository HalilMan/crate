import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { create } from 'zustand';
import pkg from '../../package.json';
import { api } from '../api/client';
import type { UpdaterCheckResponse } from '../api/types';

export const APP_VERSION = pkg.version;
export const GITHUB_REPO = 'HalilMan/crate';

export async function getAppVersion(): Promise<string> {
  try {
    const invoke = (
      window as unknown as {
        __TAURI_INTERNALS__?: { invoke?: <T>(cmd: string) => Promise<T> };
      }
    ).__TAURI_INTERNALS__?.invoke;
    if (invoke) {
      const v = await invoke<string>('plugin:app|version');
      if (v) return v;
    }
  } catch {
    // Fallback to bundled package.json version outside Tauri
  }
  return APP_VERSION;
}

export function isNewerVersion(remoteRaw: string, currentRaw: string): boolean {
  const parse = (s: string) =>
    s
      .trim()
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((n) => Number.parseInt(n, 10) || 0);
  const r = parse(remoteRaw);
  const c = parse(currentRaw);
  const len = Math.max(r.length, c.length, 3);
  for (let i = 0; i < len; i++) {
    const rv = r[i] ?? 0;
    const cv = c[i] ?? 0;
    if (rv > cv) return true;
    if (rv < cv) return false;
  }
  return false;
}

export interface AndroidUpdateInfo {
  version: string;
  notes: string;
  apkUrl: string;
  releaseUrl: string;
}

export interface UpdaterProgressEvent {
  stage?: 'checking' | 'downloading' | 'installing' | 'error' | 'up_to_date';
  downloaded?: number;
  total?: number | null;
  percent?: number;
  error?: string;
}

interface UpdaterState {
  // Desktop (Tauri)
  checking: boolean;
  info: UpdaterCheckResponse | null;
  stage: 'idle' | 'checking' | 'downloading' | 'installing' | 'error' | 'up_to_date';
  percent: number;
  downloaded: number;
  total: number | null;
  installError: string | null;
  checkDesktop: () => Promise<void>;
  installDesktop: () => Promise<void>;
  applyProgress: (ev: UpdaterProgressEvent) => void;

  // Android (GitHub Releases APK)
  androidChecking: boolean;
  androidCheckedOnce: boolean;
  androidUpdate: AndroidUpdateInfo | null;
  androidError: string | null;
  checkAndroid: (force?: boolean) => Promise<void>;
}

async function fetchGithubLatestRelease(): Promise<any> {
  const url = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': `Crate/${APP_VERSION}`,
  };
  if (Capacitor.isNativePlatform()) {
    const res = await CapacitorHttp.get({ url, headers, connectTimeout: 8000, readTimeout: 8000 });
    if (res.status === 404) return null;
    if (res.status < 200 || res.status >= 300) throw new Error(`GitHub HTTP ${res.status}`);
    return typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
  }
  const resp = await fetch(url, { headers });
  if (resp.status === 404) return null;
  if (!resp.ok) throw new Error(`GitHub HTTP ${resp.status}`);
  return resp.json();
}

export const useUpdaterStore = create<UpdaterState>((set, get) => ({
  checking: false,
  info: null,
  stage: 'idle',
  percent: 0,
  downloaded: 0,
  total: null,
  installError: null,

  checkDesktop: async () => {
    if (get().checking) return;
    set({ checking: true, installError: null });
    try {
      const res = await api.checkDesktopUpdate();
      set({
        checking: false,
        info: res,
        stage: res.available ? 'idle' : res.error ? 'error' : 'up_to_date',
        installError: res.error ?? null,
      });
    } catch (err) {
      set({
        checking: false,
        stage: 'error',
        installError: (err as Error).message,
      });
    }
  },

  installDesktop: async () => {
    set({ stage: 'checking', percent: 0, downloaded: 0, total: null, installError: null });
    try {
      await api.installDesktopUpdate();
    } catch (err) {
      set({ stage: 'error', installError: (err as Error).message });
    }
  },

  applyProgress: (ev) => {
    set((s) => ({
      stage: ev.stage ?? s.stage,
      percent:
        typeof ev.percent === 'number'
          ? Math.max(0, Math.min(100, Math.round(ev.percent)))
          : s.percent,
      downloaded: typeof ev.downloaded === 'number' ? ev.downloaded : s.downloaded,
      total: ev.total !== undefined ? ev.total : s.total,
      installError: ev.error ?? (ev.stage === 'error' ? s.installError : null),
    }));
  },

  androidChecking: false,
  androidCheckedOnce: false,
  androidUpdate: null,
  androidError: null,

  checkAndroid: async (force = false) => {
    if (get().androidChecking) return;
    if (!force && get().androidCheckedOnce) return;
    set({ androidChecking: true, androidError: null });
    try {
      const rel = await fetchGithubLatestRelease();
      if (!rel || !rel.tag_name) {
        set({ androidChecking: false, androidCheckedOnce: true, androidUpdate: null });
        return;
      }
      const tagVersion = String(rel.tag_name).replace(/^v/i, '');
      const assets: any[] = Array.isArray(rel.assets) ? rel.assets : [];
      const apkAsset = assets.find(
        (a) =>
          typeof a?.name === 'string' &&
          a.name.toLowerCase().endsWith('.apk') &&
          typeof a?.browser_download_url === 'string',
      );
      if (apkAsset && isNewerVersion(tagVersion, APP_VERSION)) {
        set({
          androidChecking: false,
          androidCheckedOnce: true,
          androidUpdate: {
            version: tagVersion,
            notes: typeof rel.body === 'string' ? rel.body : '',
            apkUrl: apkAsset.browser_download_url,
            releaseUrl: rel.html_url || `https://github.com/${GITHUB_REPO}/releases/latest`,
          },
        });
      } else {
        set({ androidChecking: false, androidCheckedOnce: true, androidUpdate: null });
      }
    } catch (err) {
      set({
        androidChecking: false,
        androidCheckedOnce: true,
        androidError: (err as Error).message,
      });
    }
  },
}));
