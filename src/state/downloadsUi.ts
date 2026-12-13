import { create } from 'zustand';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, type EnqueueTrackInput } from '../api/client';
import type { DownloadJob } from '../api/types';
import { useCandidatePickerStore } from '../components/CandidatePickerModal';
import { isLocalDesktopHost, useConnectionStore } from '../state/connection';

export interface ToastItem {
  id: string;
  title: string;
  subtitle?: string;
  tone?: 'default' | 'success' | 'error';
  actionLabel?: string;
  onAction?: () => void;
}

interface DownloadsUiState {
  drawerOpen: boolean;
  setDrawerOpen: (v: boolean) => void;
  pinnedJobIds: Record<string, boolean>;
  togglePinJob: (id: string) => void;
  optimisticKeys: Record<string, number>;
  markOptimistic: (keys: string[]) => void;
  clearOptimistic: (keys: string[]) => void;
  toasts: ToastItem[];
  pushToast: (toast: Omit<ToastItem, 'id'>) => void;
  dismissToast: (id: string) => void;
}

export const useDownloadsUiStore = create<DownloadsUiState>((set) => ({
  drawerOpen: false,
  setDrawerOpen: (drawerOpen) => set({ drawerOpen }),
  pinnedJobIds: {},
  togglePinJob: (id) =>
    set((s) => {
      const next = { ...s.pinnedJobIds };
      if (next[id]) delete next[id];
      else next[id] = true;
      return { pinnedJobIds: next };
    }),
  optimisticKeys: {},
  markOptimistic: (keys) => {
    const expiry = Date.now() + 8000;
    set((s) => {
      const next = { ...s.optimisticKeys };
      for (const k of keys) {
        if (k) next[k] = expiry;
      }
      return { optimisticKeys: next };
    });
    window.setTimeout(() => {
      const now = Date.now();
      set((s) => {
        const next: Record<string, number> = {};
        let changed = false;
        for (const [k, exp] of Object.entries(s.optimisticKeys)) {
          if (exp > now) {
            next[k] = exp;
          } else {
            changed = true;
          }
        }
        return changed ? { optimisticKeys: next } : s;
      });
    }, 8200);
  },
  clearOptimistic: (keys) =>
    set((s) => {
      const next = { ...s.optimisticKeys };
      for (const k of keys) delete next[k];
      return { optimisticKeys: next };
    }),
  toasts: [],
  pushToast: (toast) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    set((s) => ({ toasts: [...s.toasts.slice(-2), { ...toast, id }] }));
    window.setTimeout(() => {
      set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
    }, 3800);
  },
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}));

export function useLiveDownloadJobs() {
  const serverBaseUrl = useConnectionStore((s) => s.serverBaseUrl);
  const pcStatus = useConnectionStore((s) => s.pcStatus);
  const enabled = isLocalDesktopHost() || (Boolean(serverBaseUrl) && pcStatus === 'online');

  return useQuery({
    queryKey: ['downloads'],
    queryFn: api.getJobs,
    enabled,
    refetchInterval: enabled ? 2500 : false,
  });
}

function normKeyPart(s?: string | null): string {
  return (s ?? '').trim().toLowerCase();
}

export function trackOptimisticKey(opts: {
  catalogTrackId?: string | null;
  replaceLocalTrackId?: number | null;
  artist?: string | null;
  track?: string | null;
}): string {
  if (opts.catalogTrackId) return `ct:${opts.catalogTrackId}`;
  if (opts.replaceLocalTrackId) return `lt:${opts.replaceLocalTrackId}`;
  return `nt:${normKeyPart(opts.artist)}::${normKeyPart(opts.track)}`;
}

export function albumOptimisticKey(opts: {
  catalogAlbumId?: string | null;
  artist?: string | null;
  album?: string | null;
}): string {
  if (opts.catalogAlbumId) return `ca:${opts.catalogAlbumId}`;
  return `na:${normKeyPart(opts.artist)}::${normKeyPart(opts.album)}`;
}

const ACTIVE_PRIORITY: Record<DownloadJob['status'], number> = {
  downloading: 7,
  verifying: 6,
  importing: 5,
  searching: 4,
  queued: 3,
  awaiting_selection: 2,
  needs_review: 2,
  failed: 1,
  completed: 0,
};

function pickPreferredJob(matches: DownloadJob[]): DownloadJob | undefined {
  if (matches.length === 0) return undefined;
  return [...matches].sort((a, b) => {
    const pa = ACTIVE_PRIORITY[a.status] ?? 0;
    const pb = ACTIVE_PRIORITY[b.status] ?? 0;
    if (pa !== pb) return pb - pa;
    return (b.updated_at ?? b.created_at) - (a.updated_at ?? a.created_at);
  })[0];
}

export function findJobForTrack(
  jobs: DownloadJob[],
  opts: {
    catalogTrackId?: string | null;
    replaceLocalTrackId?: number | null;
    artist?: string | null;
    track?: string | null;
  },
): DownloadJob | undefined {
  if (opts.catalogTrackId) {
    const byCat = jobs.filter((j) => j.catalog_track_id === opts.catalogTrackId);
    const hit = pickPreferredJob(byCat);
    if (hit) return hit;
  }
  if (opts.replaceLocalTrackId) {
    const byLocal = jobs.filter((j) => j.replace_local_track_id === opts.replaceLocalTrackId);
    const hit = pickPreferredJob(byLocal);
    if (hit) return hit;
  }
  const na = normKeyPart(opts.artist);
  const nt = normKeyPart(opts.track);
  if (na && nt) {
    const byName = jobs.filter(
      (j) => normKeyPart(j.target_artist) === na && normKeyPart(j.target_track) === nt,
    );
    return pickPreferredJob(byName);
  }
  return undefined;
}

export function findJobsForAlbum(
  jobs: DownloadJob[],
  opts: {
    catalogAlbumId?: string | null;
    artist?: string | null;
    album?: string | null;
  },
): DownloadJob[] {
  if (opts.catalogAlbumId) {
    const byCat = jobs.filter((j) => j.catalog_album_id === opts.catalogAlbumId);
    if (byCat.length > 0) return byCat;
  }
  const na = normKeyPart(opts.artist);
  const nalb = normKeyPart(opts.album);
  if (!na || !nalb) return [];
  return jobs.filter(
    (j) => normKeyPart(j.target_artist) === na && normKeyPart(j.target_album) === nalb,
  );
}

export function formatSpeed(bps: number): string {
  if (!bps || bps <= 0) return '—';
  if (bps >= 1024 * 1024) return `${(bps / (1024 * 1024)).toFixed(1)} MB/s`;
  return `${(bps / 1024).toFixed(0)} KB/s`;
}

export interface EnqueueRequest {
  items: EnqueueTrackInput[];
  albumKey?: string;
  toastTitle?: string;
  toastSubtitle?: string;
  openPickerIfManual?: boolean;
}

export function useEnqueueDownloads() {
  const qc = useQueryClient();
  const openPicker = useCandidatePickerStore((s) => s.openPicker);
  const { markOptimistic, clearOptimistic, pushToast, setDrawerOpen } = useDownloadsUiStore();

  return useMutation({
    mutationFn: (req: EnqueueRequest) => api.enqueueDownloads(req.items),
    onMutate: (req) => {
      const keys = req.items.map((it) =>
        trackOptimisticKey({
          catalogTrackId: it.catalog_track_id,
          replaceLocalTrackId: it.replace_local_track_id,
          artist: it.target_artist,
          track: it.target_track,
        }),
      );
      if (req.albumKey) keys.push(req.albumKey);
      markOptimistic(keys);
      return { keys };
    },
    onSuccess: (res, req, ctx) => {
      if (ctx?.keys) clearOptimistic(ctx.keys);
      if (res.jobs?.length) {
        qc.setQueryData<DownloadJob[]>(['downloads'], (prev = []) => {
          const seen = new Set(res.jobs.map((j) => j.id));
          return [...res.jobs, ...prev.filter((j) => !seen.has(j.id))];
        });
      }
      qc.invalidateQueries({ queryKey: ['downloads'] });

      const first = res.jobs?.[0];
      const wantsPicker =
        req.items.length === 1 &&
        (req.items[0]?.require_selection || req.openPickerIfManual) &&
        first;

      if (wantsPicker && first) {
        openPicker(first);
        return;
      }

      if (res.queued > 0) {
        const defaultTitle =
          res.queued === 1
            ? `Queued ${req.items[0]?.target_track ?? 'track'}`
            : `Queued ${res.queued} tracks`;
        const defaultSub =
          req.toastSubtitle ??
          (res.queued === 1 ? req.items[0]?.target_artist : req.items[0]?.target_album);
        pushToast({
          title: req.toastTitle ?? defaultTitle,
          subtitle: defaultSub,
          tone: 'default',
          actionLabel: 'Transfers',
          onAction: () => setDrawerOpen(true),
        });
      }
    },
    onError: (err, _req, ctx) => {
      if (ctx?.keys) clearOptimistic(ctx.keys);
      pushToast({
        title: 'Queue failed',
        subtitle: (err as Error).message,
        tone: 'error',
      });
    },
  });
}
