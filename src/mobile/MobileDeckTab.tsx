import { useMemo, useRef, useState, type ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ArrowsClockwise as RefreshCw,
  CaretDown as ChevronDown,
  CaretRight as ChevronRight,
  CheckCircle as CheckCircle2,
  CircleNotch as Loader2,
  CloudSlash as CloudOff,
  MagnifyingGlass as Search,
  SkipForward,
  SlidersHorizontal,
  Stack as Layers,
  Trash as Trash2,
  X,
} from '@phosphor-icons/react';
import { api } from '../api/client';
import type { DownloadJob, ForensicsReport } from '../api/types';
import { SegmentedControl } from '../components/SegmentedControl';
import { useConnectionStore } from '../state/connection';
import { formatSpeed, useLiveDownloadJobs } from '../state/downloadsUi';
import { useOfflineQueueStore } from '../state/offlineQueue';
import { hapticError, hapticMedium, hapticTap } from './mobileNative';
import type { MobileCertPayload } from './MobileSheets';

type DeckFilter = 'active' | 'action' | 'done' | 'all';

function isActiveStatus(s: DownloadJob['status']): boolean {
  return (
    s === 'queued' ||
    s === 'searching' ||
    s === 'downloading' ||
    s === 'verifying' ||
    s === 'importing'
  );
}

function isActionStatus(s: DownloadJob['status']): boolean {
  return s === 'awaiting_selection' || s === 'failed' || s === 'needs_review';
}

function SwipeableDeckRow({
  rightLabel,
  onSwipeRight,
  leftLabel,
  onSwipeLeft,
  children,
}: {
  rightLabel?: string;
  onSwipeRight?: () => void;
  leftLabel?: string;
  onSwipeLeft?: () => void;
  children: ReactNode;
}) {
  const [dx, setDx] = useState(0);
  const [swiping, setSwiping] = useState(false);
  const touchRef = useRef<{
    startX: number;
    startY: number;
    axis: 'none' | 'x' | 'y';
    crossed: boolean;
  } | null>(null);

  const THRESHOLD = 78;

  return (
    <div className="relative overflow-hidden rounded-2xl">
      <div className="pointer-events-none absolute inset-0 flex items-center justify-between px-4 font-mono-spec text-[11px] uppercase">
        <span
          className={`rounded-lg px-2 py-1 transition-opacity ${
            dx > 18 && rightLabel
              ? dx >= THRESHOLD
                ? 'bg-sage/25 text-sage opacity-100'
                : 'text-ink-2 opacity-85'
              : 'opacity-0'
          }`}
        >
          {rightLabel}
        </span>
        <span
          className={`rounded-lg px-2 py-1 transition-opacity ${
            dx < -18 && leftLabel
              ? dx <= -THRESHOLD
                ? 'bg-accent/25 text-accent opacity-100'
                : 'text-ink-2 opacity-85'
              : 'opacity-0'
          }`}
        >
          {leftLabel}
        </span>
      </div>
      <div
        onTouchStart={(e) => {
          const t = e.touches[0];
          if (!t) return;
          touchRef.current = { startX: t.clientX, startY: t.clientY, axis: 'none', crossed: false };
          setSwiping(true);
        }}
        onTouchMove={(e) => {
          const cur = touchRef.current;
          const t = e.touches[0];
          if (!cur || !t) return;
          const rawDx = t.clientX - cur.startX;
          const rawDy = t.clientY - cur.startY;
          if (cur.axis === 'none') {
            if (Math.abs(rawDx) > 10 && Math.abs(rawDx) > Math.abs(rawDy) * 1.25) {
              cur.axis = 'x';
            } else if (Math.abs(rawDy) > 10) {
              cur.axis = 'y';
              return;
            } else {
              return;
            }
          }
          if (cur.axis !== 'x') return;
          const clamped = Math.max(leftLabel ? -112 : -18, Math.min(rightLabel ? 112 : 18, rawDx));
          setDx(clamped);
          const nowCrossed = Math.abs(clamped) >= THRESHOLD;
          if (nowCrossed && !cur.crossed) {
            cur.crossed = true;
            hapticTap();
          } else if (!nowCrossed && cur.crossed) {
            cur.crossed = false;
          }
        }}
        onTouchEnd={() => {
          const cur = touchRef.current;
          touchRef.current = null;
          setSwiping(false);
          if (cur?.axis === 'x') {
            if (dx >= THRESHOLD && onSwipeRight) {
              hapticMedium();
              onSwipeRight();
            } else if (dx <= -THRESHOLD && onSwipeLeft) {
              hapticMedium();
              onSwipeLeft();
            }
          }
          setDx(0);
        }}
        onTouchCancel={() => {
          touchRef.current = null;
          setSwiping(false);
          setDx(0);
        }}
        style={{
          transform: dx !== 0 ? `translateX(${dx.toFixed(1)}px)` : undefined,
          transition: swiping ? 'none' : 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1)',
        }}
      >
        {children}
      </div>
    </div>
  );
}

export function MobileDeckTab({
  onOpenPicker,
  onOpenCert,
}: {
  onOpenPicker: (job: DownloadJob) => void;
  onOpenCert: (cert: MobileCertPayload) => void;
}) {
  const qc = useQueryClient();
  const isOnline = useConnectionStore((s) => s.pcStatus === 'online');
  const { data: jobs = [] } = useLiveDownloadJobs();
  const offlineItems = useOfflineQueueStore((s) => s.items);
  const removeOffline = useOfflineQueueStore((s) => s.removeItem);
  const flushToPc = useOfflineQueueStore((s) => s.flushToPc);

  const [filter, setFilter] = useState<DeckFilter>('active');
  const [search, setSearch] = useState('');
  const [density, setDensity] = useState<'micro' | 'compact'>('compact');
  const [groupByAlbum, setGroupByAlbum] = useState(false);
  const [collapsedAlbums, setCollapsedAlbums] = useState<Record<string, boolean>>({});

  const retryMut = useMutation({
    mutationFn: (id: string) => api.retryJob(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['downloads'] }),
  });
  const nextPeerMut = useMutation({
    mutationFn: (id: string) => api.selectJobCandidate(id, { next_best: true }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['downloads'] }),
  });
  const approveMut = useMutation({
    mutationFn: (id: string) => api.approveSuspectJob(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['downloads'] });
      qc.invalidateQueries({ queryKey: ['library'] });
      qc.invalidateQueries({ queryKey: ['catalog'] });
      qc.invalidateQueries({ queryKey: ['missing'] });
      qc.invalidateQueries({ queryKey: ['audit'] });
    },
  });
  const approveAllSuspectMut = useMutation({
    mutationFn: () => api.approveAllSuspectJobs(),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['downloads'] });
      qc.invalidateQueries({ queryKey: ['library'] });
      qc.invalidateQueries({ queryKey: ['catalog'] });
      qc.invalidateQueries({ queryKey: ['missing'] });
      qc.invalidateQueries({ queryKey: ['audit'] });
    },
  });
  const trashRepickMut = useMutation({
    mutationFn: (id: string) => api.trashAndRepickJob(id),
    onSuccess: (updated) => {
      qc.invalidateQueries({ queryKey: ['downloads'] });
      qc.invalidateQueries({ queryKey: ['library'] });
      onOpenPicker(updated);
    },
  });
  const cancelMut = useMutation({
    mutationFn: (id: string) => api.cancelJob(id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['downloads'] }),
  });
  const retryFailedMut = useMutation({
    mutationFn: () => api.retryFailedJobs(),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['downloads'] }),
  });
  const clearDoneMut = useMutation({
    mutationFn: () => api.clearCompletedJobs(),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['downloads'] }),
  });

  const counts = useMemo(() => {
    let active = 0;
    let action = 0;
    let done = 0;
    let suspect = 0;
    for (const j of jobs) {
      if (isActiveStatus(j.status)) active++;
      else if (isActionStatus(j.status)) action++;
      else if (j.status === 'completed') done++;
      if (j.status === 'needs_review') suspect++;
    }
    return { all: jobs.length, active, action, done, suspect };
  }, [jobs]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return jobs.filter((j) => {
      if (filter === 'active' && !isActiveStatus(j.status)) return false;
      if (filter === 'action' && !isActionStatus(j.status)) return false;
      if (filter === 'done' && j.status !== 'completed') return false;
      if (!q) return true;
      return (
        j.target_track.toLowerCase().includes(q) ||
        j.target_artist.toLowerCase().includes(q) ||
        j.target_album.toLowerCase().includes(q) ||
        (j.chosen_peer ?? '').toLowerCase().includes(q)
      );
    });
  }, [jobs, filter, search]);

  const grouped = useMemo(() => {
    if (!groupByAlbum) return null;
    const map = new Map<
      string,
      {
        artist: string;
        album: string;
        coverUrl: string | null;
        items: DownloadJob[];
        completed: number;
        totalSpeedBps: number;
        avgProgress: number;
        suspectIds: string[];
        retryIds: string[];
        cancellableIds: string[];
      }
    >();
    for (const j of filtered) {
      const key = `${j.target_artist.trim().toLowerCase()}::${j.target_album.trim().toLowerCase()}`;
      let grp = map.get(key);
      if (!grp) {
        grp = {
          artist: j.target_artist,
          album: j.target_album,
          coverUrl: j.cover_url ?? null,
          items: [],
          completed: 0,
          totalSpeedBps: 0,
          avgProgress: 0,
          suspectIds: [],
          retryIds: [],
          cancellableIds: [],
        };
        map.set(key, grp);
      }
      if (!grp.coverUrl && j.cover_url) grp.coverUrl = j.cover_url;
      grp.items.push(j);
      if (j.status === 'completed') grp.completed++;
      if (isActiveStatus(j.status)) grp.totalSpeedBps += j.speed_bps || 0;
      if (j.status === 'needs_review') grp.suspectIds.push(j.id);
      if (j.status === 'failed' || j.status === 'awaiting_selection') grp.retryIds.push(j.id);
      if (j.status !== 'completed') grp.cancellableIds.push(j.id);
    }
    for (const grp of map.values()) {
      const sum = grp.items.reduce(
        (acc, it) => acc + (it.status === 'completed' ? 1 : it.progress || 0),
        0,
      );
      grp.avgProgress = grp.items.length ? sum / grp.items.length : 0;
    }
    return Array.from(map.entries());
  }, [filtered, groupByAlbum]);

  const renderJobCard = (j: DownloadJob) => {
    const pct = Math.round((j.progress || 0) * 100);
    let report: ForensicsReport | null = null;
    if (j.forensics_json) {
      try {
        report = JSON.parse(j.forensics_json) as ForensicsReport;
      } catch {
        report = null;
      }
    }

    const isRetryable = j.status === 'failed' || j.status === 'awaiting_selection';
    const canNext = j.status !== 'completed' && !isRetryable;

    if (density === 'micro') {
      return (
        <SwipeableDeckRow
          key={j.id}
          rightLabel={isRetryable ? 'Retry' : canNext ? 'Next Peer' : undefined}
          onSwipeRight={
            isRetryable
              ? () => retryMut.mutate(j.id)
              : canNext
                ? () => nextPeerMut.mutate(j.id)
                : undefined
          }
          leftLabel="Remove"
          onSwipeLeft={() => cancelMut.mutate(j.id)}
        >
          <div className="flex h-10 items-center gap-2 rounded-xl border border-hairline bg-rail px-3">
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${
                j.status === 'completed'
                  ? 'bg-sage'
                  : j.status === 'failed' || j.status === 'needs_review'
                    ? 'bg-accent'
                    : 'bg-brass'
              }`}
            />
            <p className="min-w-0 flex-1 truncate text-[13px] text-ink">
              {j.target_track} <span className="text-muted">— {j.target_artist}</span>
            </p>
            <span className="shrink-0 font-mono-spec text-[11px] text-ink-2">
              {j.status === 'downloading'
                ? `${pct}%`
                : j.speed_bps > 0
                  ? formatSpeed(j.speed_bps)
                  : j.status.slice(0, 6)}
            </span>
            <button
              type="button"
              onClick={() => {
                hapticTap();
                onOpenPicker(j);
              }}
              className="p-1.5 text-ink-2"
              aria-label="Pick source"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
            </button>
          </div>
        </SwipeableDeckRow>
      );
    }

    return (
      <SwipeableDeckRow
        key={j.id}
        rightLabel={isRetryable ? 'Retry' : canNext ? 'Next Peer' : undefined}
        onSwipeRight={
          isRetryable
            ? () => retryMut.mutate(j.id)
            : canNext
              ? () => nextPeerMut.mutate(j.id)
              : undefined
        }
        leftLabel="Remove"
        onSwipeLeft={() => cancelMut.mutate(j.id)}
      >
        <div className="rounded-2xl border border-hairline bg-rail p-3 space-y-2">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-[14px] font-medium text-ink">{j.target_track}</p>
            <p className="truncate text-[12px] text-ink-2">
              {j.target_artist} · {j.target_album}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {j.status === 'completed' && report && (
              <button
                type="button"
                onClick={() => {
                  hapticTap();
                  onOpenCert({
                    title: j.target_track,
                    artist: j.target_artist,
                    album: j.target_album,
                    peerSource: j.chosen_peer,
                    report: report!,
                  });
                }}
                className="rounded-lg border border-brass/35 bg-brass/15 px-2 py-0.5 text-[10.5px] text-brass"
              >
                {report.bit_depth ? `${report.bit_depth}B` : report.codec.toUpperCase()} CERT
              </button>
            )}
            <span className="text-[11px] uppercase text-ink-2 font-medium">
              {j.status === 'downloading' ? `${pct}%` : j.status.replace('_', ' ')}
            </span>
          </div>
        </div>

        {j.status === 'downloading' && (
          <div className="flex items-center gap-2">
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-ink/[0.08]">
              <div
                className="h-full rounded-full bg-accent"
                style={{ width: `${Math.max(4, pct)}%` }}
              />
            </div>
            <span className="font-mono-spec text-[11px] text-sage">
              {formatSpeed(j.speed_bps)}
            </span>
          </div>
        )}

        {j.error_msg && <p className="line-clamp-2 text-[12px] text-amber">{j.error_msg}</p>}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <span className="truncate font-mono-spec text-[11px] text-muted">
            {j.chosen_peer ? `Peer: ${j.chosen_peer}` : 'Auto peer'}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                hapticTap();
                onOpenPicker(j);
              }}
              className="crate-press inline-flex items-center gap-1 rounded-xl border border-hairline bg-desk px-2.5 py-1.5 text-[11px] text-ink"
            >
              <SlidersHorizontal className="h-3 w-3" /> Pick
            </button>
            {j.status !== 'completed' && (
              <button
                type="button"
                onClick={() => {
                  hapticTap();
                  nextPeerMut.mutate(j.id);
                }}
                className="crate-press inline-flex items-center gap-1 rounded-xl border border-hairline bg-desk px-2.5 py-1.5 text-[11px] text-ink-2"
              >
                <SkipForward className="h-3 w-3" /> Next
              </button>
            )}
            {(j.status === 'failed' || j.status === 'awaiting_selection') && (
              <button
                type="button"
                onClick={() => {
                  hapticMedium();
                  retryMut.mutate(j.id);
                }}
                className="crate-press inline-flex items-center gap-1 rounded-xl bg-accent px-2.5 py-1.5 text-[11px] text-accent-ink"
              >
                {retryMut.isPending ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <RefreshCw className="h-3 w-3" />
                )}
                Retry
              </button>
            )}
            {j.status === 'needs_review' && (
              <button
                type="button"
                onClick={() => {
                  hapticMedium();
                  approveMut.mutate(j.id);
                }}
                className="crate-press inline-flex items-center gap-1 rounded-xl bg-sage px-2.5 py-1.5 text-[11px] text-canvas"
              >
                <CheckCircle2 className="h-3 w-3" /> Approve
              </button>
            )}
            {j.status === 'completed' && (
              <button
                type="button"
                onClick={() => {
                  hapticError();
                  trashRepickMut.mutate(j.id);
                }}
                title="Wrong song? Trash & Re-Pick"
                className="crate-press inline-flex items-center gap-1 rounded-xl border border-accent/35 bg-accent/10 px-2.5 py-1.5 text-[11px] text-accent"
              >
                <Trash2 className="h-3 w-3" /> Wrong?
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                hapticTap();
                cancelMut.mutate(j.id);
              }}
              className="rounded-xl p-1.5 text-muted"
              aria-label="Remove job"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>
      </SwipeableDeckRow>
    );
  };

  return (
    <div className="space-y-4">
      {/* Offline Queue Block */}
      {offlineItems.length > 0 && (
        <div className="rounded-2xl border border-brass/35 bg-rail p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CloudOff className="h-4 w-4 text-brass" />
              <span className="font-mono-spec text-[12px] font-medium uppercase text-brass">
                Offline Queue ({offlineItems.length})
              </span>
            </div>
            {isOnline && (
              <button
                type="button"
                onClick={() => {
                  hapticMedium();
                  void flushToPc();
                }}
                className="crate-press rounded-xl bg-accent px-3 py-1.5 text-[11px] font-medium text-accent-ink"
              >
                Push to PC
              </button>
            )}
          </div>
          <div className="space-y-1.5">
            {offlineItems.map((it) => (
              <div
                key={it.id}
                className="flex items-center justify-between gap-2 rounded-xl bg-canvas px-3 py-2"
              >
                <div className="min-w-0">
                  <p className="truncate text-[13px] font-medium text-ink">
                    {it.input.target_track}
                  </p>
                  <p className="truncate text-[11.5px] text-ink-2">
                    {it.input.target_artist} · {it.input.target_album}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    hapticTap();
                    void removeOffline(it.id);
                  }}
                  className="p-1.5 text-muted"
                  aria-label="Remove offline item"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Filter & Density Controls */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'active', label: `Active · ${counts.active}` },
              { id: 'action', label: `Action · ${counts.action}` },
              { id: 'done', label: `Done · ${counts.done}` },
              { id: 'all', label: `All · ${counts.all}` },
            ] as const
          ).map((pill) => (
            <button
              key={pill.id}
              type="button"
              onClick={() => {
                hapticTap();
                setFilter(pill.id);
              }}
              className={`crate-press rounded-xl px-3 py-1.5 text-[11px] ${
                filter === pill.id
                  ? 'bg-accent text-accent-ink'
                  : 'border border-hairline bg-rail text-ink-2'
              }`}
            >
              {pill.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-2 rounded-2xl border border-hairline bg-rail px-3 py-2">
            <Search className="h-4 w-4 shrink-0 text-muted" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter track or peer…"
              className="min-w-0 flex-1 bg-transparent text-[13.5px] text-ink placeholder:text-muted focus:outline-none"
            />
          </div>
          <button
            type="button"
            onClick={() => {
              hapticTap();
              setGroupByAlbum((v) => !v);
            }}
            aria-label="Group by album"
            className={`crate-press rounded-xl border p-2 ${
              groupByAlbum
                ? 'border-accent/40 bg-accent/15 text-ink'
                : 'border-hairline bg-rail text-ink-2'
            }`}
          >
            <Layers className="h-4 w-4" />
          </button>
          <SegmentedControl<'micro' | 'compact'>
            size="sm"
            value={density}
            onChange={(d) => {
              hapticTap();
              setDensity(d);
            }}
            options={[
              { value: 'micro', label: '1L' },
              { value: 'compact', label: '2L' },
            ]}
          />
        </div>

        {isOnline && (counts.action > 0 || counts.done > 0 || counts.suspect > 0) && (
          <div className="flex flex-wrap gap-2">
            {counts.suspect > 0 && (
              <button
                type="button"
                onClick={() => {
                  hapticMedium();
                  approveAllSuspectMut.mutate();
                }}
                disabled={approveAllSuspectMut.isPending}
                className="crate-press flex-1 rounded-xl border border-sage/35 bg-sage/15 px-3 py-2 text-[11px] text-sage"
              >
                Approve Suspect ({counts.suspect})
              </button>
            )}
            {counts.action > 0 && (
              <button
                type="button"
                onClick={() => {
                  hapticMedium();
                  retryFailedMut.mutate();
                }}
                className="crate-press flex-1 rounded-xl border border-hairline bg-rail py-2 text-[11px] text-ink"
              >
                Retry Failed
              </button>
            )}
            {counts.done > 0 && (
              <button
                type="button"
                onClick={() => {
                  hapticTap();
                  clearDoneMut.mutate();
                }}
                className="crate-press flex-1 rounded-xl border border-hairline bg-rail py-2 text-[11px] text-ink-2"
              >
                Clear Done
              </button>
            )}
          </div>
        )}
      </div>

      {/* Transfers List */}
      {!isOnline ? (
        <p className="py-6 text-center text-[12px] text-muted">
          PC OFFLINE — LIVE TRANSFERS APPEAR WHEN PC WAKES
        </p>
      ) : filtered.length === 0 ? (
        <p className="py-8 text-center text-[12px] text-muted">
          NO JOBS IN THIS VIEW
        </p>
      ) : grouped ? (
        <div className="space-y-3">
          {grouped.map(([key, grp]) => {
            const isCollapsed = !!collapsedAlbums[key];
            const pct = Math.round(grp.avgProgress * 100);
            return (
              <div
                key={key}
                className="overflow-hidden rounded-2xl border border-hairline bg-rail"
              >
                <div className="flex items-center gap-2.5 bg-desk p-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      hapticTap();
                      setCollapsedAlbums((prev) => ({ ...prev, [key]: !prev[key] }));
                    }}
                    className="flex min-w-0 flex-1 items-center gap-2 text-left"
                  >
                    {isCollapsed ? (
                      <ChevronRight className="h-4 w-4 shrink-0 text-muted" />
                    ) : (
                      <ChevronDown className="h-4 w-4 shrink-0 text-muted" />
                    )}
                    {grp.coverUrl && (
                      <img src={grp.coverUrl} alt="" className="h-8 w-8 shrink-0 rounded object-cover" />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-medium text-ink">
                        {grp.album || 'Singles'}
                      </p>
                      <div className="mt-0.5 flex items-center gap-2 font-mono-spec text-[10.5px] text-ink-2">
                        <span>{grp.completed}/{grp.items.length}</span>
                        <span>{pct}%</span>
                        {grp.totalSpeedBps > 0 && (
                          <span className="text-sage">{formatSpeed(grp.totalSpeedBps)}</span>
                        )}
                      </div>
                    </div>
                  </button>
                  <div className="flex shrink-0 items-center gap-1">
                    {grp.suspectIds.length > 0 && (
                      <button
                        type="button"
                        onClick={async () => {
                          hapticMedium();
                          await Promise.all(grp.suspectIds.map((id) => api.approveSuspectJob(id)));
                          qc.invalidateQueries({ queryKey: ['downloads'] });
                          qc.invalidateQueries({ queryKey: ['library'] });
                          qc.invalidateQueries({ queryKey: ['missing'] });
                        }}
                        className="rounded-lg bg-sage/20 px-2 py-1 font-mono-spec text-[10px] uppercase text-sage"
                      >
                        Keep {grp.suspectIds.length}
                      </button>
                    )}
                    {grp.retryIds.length > 0 && (
                      <button
                        type="button"
                        onClick={async () => {
                          hapticMedium();
                          await Promise.all(grp.retryIds.map((id) => api.retryJob(id)));
                          qc.invalidateQueries({ queryKey: ['downloads'] });
                        }}
                        className="rounded-lg bg-accent/20 px-2 py-1 text-[10px] text-accent"
                      >
                        Retry {grp.retryIds.length}
                      </button>
                    )}
                    {grp.cancellableIds.length > 0 && (
                      <button
                        type="button"
                        onClick={async () => {
                          hapticTap();
                          await Promise.all(grp.cancellableIds.map((id) => api.cancelJob(id)));
                          qc.invalidateQueries({ queryKey: ['downloads'] });
                        }}
                        className="rounded-lg p-1 text-ink-2"
                        aria-label="Cancel album"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
                {!isCollapsed && <div className="space-y-2 p-2">{grp.items.map(renderJobCard)}</div>}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="space-y-2">{filtered.map(renderJobCard)}</div>
      )}
    </div>
  );
}
