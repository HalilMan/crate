import { useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/client';
import type { DownloadJob, ForensicsReport } from '../api/types';
import { useConnectionStore } from '../state/connection';
import { formatSpeed, useLiveDownloadJobs } from '../state/downloadsUi';
import { useOfflineQueueStore } from '../state/offlineQueue';
import { useUiPrefsStore } from '../state/uiPrefs';
import {
  Badge,
  Button,
  Card,
  CoverImage,
  EmptyState,
  Icon,
  IconButton,
  MarqueeText,
  SearchInput,
  Segmented,
} from '../ui';
import { hapticMedium } from './mobileNative';
import {
  MobileActionSheet,
  type MobileActionSheetItem,
  type MobileCertPayload,
} from './MobileSheets';
import { useLongPress } from './useLongPress';
import { usePullToRefresh } from './usePullToRefresh';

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

function formatJobStatus(status: DownloadJob['status'], pct: number): string {
  switch (status) {
    case 'queued':
      return 'Queued';
    case 'searching':
      return 'Searching';
    case 'downloading':
      return `${pct}%`;
    case 'verifying':
      return 'Verifying';
    case 'importing':
      return 'Importing';
    case 'completed':
      return 'Completed';
    case 'failed':
      return 'Failed';
    case 'awaiting_selection':
      return 'Pick source';
    case 'needs_review':
      return 'Suspect';
    default:
      return 'Active';
  }
}

function deduplicateClauses(text: string): string {
  const parts = text
    .split(/\s*(?:·|;|\||\n)\s*/)
    .map((p) => p.trim())
    .filter(Boolean);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of parts) {
    const norm = part.toLowerCase().replace(/\s+/g, ' ');
    if (!seen.has(norm)) {
      seen.add(norm);
      out.push(part);
    }
  }
  return out.join(' · ');
}

function formatCalmJobError(
  msg: string,
  peer: string | null | undefined,
  studioTelemetry: boolean,
): string {
  let cleaned = msg.replace(/\s*[—–]\s*/g, ', ').replace(/\s{2,}/g, ' ').trim();
  cleaned = deduplicateClauses(cleaned);

  if (studioTelemetry) return cleaned;

  if (/peer\s+\S+\s+stalled|stalled,\s*switching\s+peer/i.test(cleaned)) {
    return 'Stalled, switching peer';
  }
  if (/peer\s+\S+\s+queued\s+too\s+long/i.test(cleaned)) {
    return 'Queued too long, switching peer';
  }
  if (/peer\s+\S+\s+stuck\s+at\s+0\s+bytes/i.test(cleaned)) {
    return 'No response, switching peer';
  }
  if (/peer\s+\S+\s+too\s+slow/i.test(cleaned)) {
    return 'Too slow, switching peer';
  }

  cleaned = cleaned
    .replace(/\bpeer\s*:\s*\S+/gi, '')
    .replace(/\bpeer\s+([a-z0-9._-]+)\b/gi, (_match, name: string) => {
      const lower = name.toLowerCase();
      if (
        [
          'stalled',
          'queued',
          'rejected',
          'disconnected',
          'timed',
          'timeout',
          'failed',
          'offline',
          'unavailable',
          'busy',
          'selection',
          'source',
        ].includes(lower)
      ) {
        return `Peer ${name}`;
      }
      return 'Peer';
    });

  if (peer && peer.trim().length > 0) {
    const escaped = peer.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    cleaned = cleaned
      .replace(new RegExp(`\\bpeer\\s*[:\\s]+${escaped}\\b`, 'gi'), 'Peer')
      .replace(new RegExp(`\\b${escaped}\\b`, 'gi'), '');
  }

  cleaned = cleaned
    .replace(/^\s*[,·:-]+\s*/, '')
    .replace(/\s*[,·:-]+\s*$/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  return deduplicateClauses(cleaned) || 'Transfer interrupted, retrying';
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
  } | null>(null);

  const THRESHOLD = 78;

  return (
    <div style={{ borderRadius: 'var(--r-lg)' }} className="relative overflow-hidden">
      <div className="pd-micro pointer-events-none absolute inset-0 flex items-center justify-between px-4">
        <span
          style={{
            borderRadius: 'var(--r-sm)',
            backgroundColor:
              dx >= THRESHOLD
                ? 'color-mix(in srgb, var(--pd-ok) 20%, transparent)'
                : 'transparent',
            color: dx >= THRESHOLD ? 'var(--pd-ok)' : 'var(--pd-ink-2)',
          }}
          className={`px-2 py-1 transition-opacity ${
            dx > 18 && rightLabel ? 'opacity-100' : 'opacity-0'
          }`}
        >
          {rightLabel}
        </span>
        <span
          style={{
            borderRadius: 'var(--r-sm)',
            backgroundColor:
              dx <= -THRESHOLD
                ? 'color-mix(in srgb, var(--pd-err) 20%, transparent)'
                : 'transparent',
            color: dx <= -THRESHOLD ? 'var(--pd-err)' : 'var(--pd-ink-2)',
          }}
          className={`px-2 py-1 transition-opacity ${
            dx < -18 && leftLabel ? 'opacity-100' : 'opacity-0'
          }`}
        >
          {leftLabel}
        </span>
      </div>
      <div
        onTouchStart={(e) => {
          const t = e.touches[0];
          if (!t) return;
          touchRef.current = { startX: t.clientX, startY: t.clientY, axis: 'none' };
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
        }}
        onTouchEnd={() => {
          const cur = touchRef.current;
          touchRef.current = null;
          setSwiping(false);
          if (cur?.axis === 'x') {
            if (dx >= THRESHOLD && onSwipeRight) {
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
          transition: swiping ? 'none' : 'transform 180ms cubic-bezier(0.2, 0.9, 0.2, 1)',
        }}
      >
        {children}
      </div>
    </div>
  );
}

function LongPressDeckCard({
  onLongPress,
  children,
}: {
  onLongPress: () => void;
  children: ReactNode;
}) {
  const { pressing, handlers, consumeLongPress } = useLongPress({
    delayMs: 450,
    onLongPress,
  });

  return (
    <div
      {...handlers}
      onClick={() => {
        consumeLongPress();
      }}
      style={{
        backgroundColor: pressing ? 'var(--pd-surface-2)' : 'var(--pd-surface-1)',
        WebkitTouchCallout: 'none',
      }}
      className="select-none space-y-2 rounded-[16px] p-3.5 transition-colors"
    >
      {children}
    </div>
  );
}

export function MobileDeckTab({
  scrollRef,
  onOpenPicker,
  onOpenCert,
}: {
  scrollRef?: RefObject<HTMLElement | null>;
  onOpenPicker: (job: DownloadJob) => void;
  onOpenCert: (cert: MobileCertPayload) => void;
}) {
  const qc = useQueryClient();
  const isOnline = useConnectionStore((s) => s.pcStatus === 'online');
  const studioTelemetry = useUiPrefsStore((s) => s.studioTelemetry);
  const { data: jobs = [], refetch: refetchJobs } = useLiveDownloadJobs();
  const offlineItems = useOfflineQueueStore((s) => s.items);
  const removeOffline = useOfflineQueueStore((s) => s.removeItem);
  const flushToPc = useOfflineQueueStore((s) => s.flushToPc);

  const [filter, setFilter] = useState<DeckFilter>('active');
  const [search, setSearch] = useState('');
  const [groupByAlbum, setGroupByAlbum] = useState(false);
  const [collapsedAlbums, setCollapsedAlbums] = useState<Record<string, boolean>>({});
  const [menuTarget, setMenuTarget] = useState<{
    title: string;
    subtitle?: string;
    coverUrl?: string | null;
    actions: MobileActionSheetItem[];
  } | null>(null);

  const ptr = usePullToRefresh(scrollRef, async () => {
    await refetchJobs();
  });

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
        (acc, it) =>
          acc + (it.status === 'completed' ? 100 : Math.max(0, Math.min(100, it.progress || 0))),
        0,
      );
      grp.avgProgress = grp.items.length ? sum / grp.items.length : 0;
    }
    return Array.from(map.entries());
  }, [filtered, groupByAlbum]);

  const hasBulkActions = isOnline && (counts.suspect > 0 || counts.action > 0 || counts.done > 0);

  const openBulkMenu = () => {
    const actions: MobileActionSheetItem[] = [];
    if (counts.suspect > 0) {
      actions.push({
        label: `Approve Suspect (${counts.suspect})`,
        icon: 'check_circle',
        onSelect: () => approveAllSuspectMut.mutate(),
      });
    }
    if (counts.action > 0) {
      actions.push({
        label: 'Retry Failed & Pending',
        icon: 'refresh',
        onSelect: () => retryFailedMut.mutate(),
      });
    }
    if (counts.done > 0) {
      actions.push({
        label: `Clear Completed (${counts.done})`,
        icon: 'delete_sweep',
        destructive: true,
        onSelect: () => clearDoneMut.mutate(),
      });
    }
    setMenuTarget({
      title: 'Queue Actions',
      subtitle: `${counts.all} total jobs`,
      actions,
    });
  };

  const renderJobCard = (j: DownloadJob) => {
    const pct = Math.max(0, Math.min(100, Math.round(j.progress || 0)));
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

    const openJobMenu = () => {
      const actions: MobileActionSheetItem[] = [];
      if (report) {
        actions.push({
          label: 'Mastering Details',
          icon: 'verified',
          onSelect: () =>
            onOpenCert({
              title: j.target_track,
              artist: j.target_artist,
              album: j.target_album,
              peerSource: j.chosen_peer,
              report: report!,
            }),
        });
      }
      actions.push({
        label: 'Pick Soulseek Source',
        icon: 'tune',
        onSelect: () => onOpenPicker(j),
      });
      if (j.status !== 'completed') {
        actions.push({
          label: 'Try Next Peer',
          icon: 'skip_next',
          onSelect: () => nextPeerMut.mutate(j.id),
        });
      }
      if (isRetryable) {
        actions.push({
          label: 'Retry Download',
          icon: 'refresh',
          onSelect: () => retryMut.mutate(j.id),
        });
      }
      if (j.status === 'needs_review') {
        actions.push({
          label: 'Approve & Keep',
          icon: 'check_circle',
          onSelect: () => approveMut.mutate(j.id),
        });
      }
      if (j.status === 'completed') {
        actions.push({
          label: 'Wrong Song? Trash & Re-Pick',
          icon: 'delete',
          destructive: true,
          onSelect: () => trashRepickMut.mutate(j.id),
        });
      }
      actions.push({
        label: j.status === 'completed' ? 'Dismiss Job' : 'Cancel & Remove',
        icon: 'close',
        destructive: true,
        onSelect: () => cancelMut.mutate(j.id),
      });
      setMenuTarget({
        title: j.target_track,
        subtitle: `${j.target_artist} · ${formatJobStatus(j.status, pct)}`,
        coverUrl: j.cover_url ?? null,
        actions,
      });
    };

    // Single calm 44x44 icon action on the right; hold card (450ms / context menu) for full action sheet
    let primaryAction: ReactNode;
    if (j.status === 'needs_review') {
      primaryAction = (
        <IconButton
          icon="check_circle"
          size="lg"
          variant="ghost"
          pill
          style={{
            backgroundColor: 'color-mix(in srgb, var(--pd-ok) 15%, transparent)',
            color: 'var(--pd-ok)',
          }}
          onClick={() => approveMut.mutate(j.id)}
          label={`Approve ${j.target_track}`}
        />
      );
    } else if (j.status === 'awaiting_selection') {
      primaryAction = (
        <IconButton
          icon="tune"
          size="lg"
          variant="ghost"
          pill
          style={{
            backgroundColor: 'var(--pd-accent-soft)',
            color: 'var(--pd-accent)',
          }}
          onClick={() => onOpenPicker(j)}
          label={`Pick source for ${j.target_track}`}
        />
      );
    } else if (j.status === 'failed') {
      primaryAction = (
        <IconButton
          icon="refresh"
          size="lg"
          variant="secondary"
          pill
          disabled={retryMut.isPending}
          onClick={() => retryMut.mutate(j.id)}
          label={`Retry ${j.target_track}`}
        />
      );
    } else if (j.status === 'completed' && report) {
      primaryAction = (
        <IconButton
          icon="verified"
          size="lg"
          variant="secondary"
          pill
          onClick={() =>
            onOpenCert({
              title: j.target_track,
              artist: j.target_artist,
              album: j.target_album,
              peerSource: j.chosen_peer,
              report: report!,
            })
          }
          label="Inspect mastering certificate"
        />
      );
    } else {
      primaryAction = (
        <IconButton
          icon="tune"
          size="lg"
          variant="secondary"
          pill
          onClick={() => onOpenPicker(j)}
          label="Pick source"
        />
      );
    }

    const statusLabel = formatJobStatus(j.status, pct);
    const rawDisplayError = j.error_msg
      ? formatCalmJobError(j.error_msg, j.chosen_peer, studioTelemetry)
      : null;
    const displayError =
      rawDisplayError && rawDisplayError.toLowerCase() !== statusLabel.toLowerCase()
        ? rawDisplayError
        : null;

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
        <LongPressDeckCard onLongPress={openJobMenu}>
          <div className="flex items-center gap-3">
            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex items-center justify-between gap-2">
                <MarqueeText
                  as="p"
                  className="pd-body-md min-w-0 flex-1 font-medium text-[var(--pd-ink-1)]"
                >
                  {j.target_track}
                </MarqueeText>
                <Badge
                  tone={
                    j.status === 'completed'
                      ? 'ok'
                      : j.status === 'failed'
                        ? 'err'
                        : j.status === 'needs_review' || j.status === 'awaiting_selection'
                          ? 'warn'
                          : 'neutral'
                  }
                  className="shrink-0"
                >
                  {statusLabel}
                </Badge>
              </div>
              <p className="pd-caption truncate text-[var(--pd-ink-2)]">
                {j.target_artist} · {j.target_album}
              </p>
              {studioTelemetry &&
                j.chosen_peer &&
                (!displayError ||
                  !displayError.toLowerCase().includes(j.chosen_peer.toLowerCase())) && (
                  <p className="pd-micro pd-tabular truncate text-[var(--pd-ink-3)]">
                    Peer: {j.chosen_peer}
                  </p>
                )}
            </div>

            <div
              data-longpress-ignore="true"
              onClick={(e) => e.stopPropagation()}
              className="flex shrink-0 items-center"
            >
              {primaryAction}
            </div>
          </div>

          {j.status === 'downloading' && (
            <div className="flex items-center gap-2">
              <div className="h-1 flex-1 overflow-hidden rounded-full bg-[var(--pd-surface-3)]">
                <div
                  className="h-full rounded-full bg-[var(--pd-accent)] transition-[width] duration-200"
                  style={{ width: `${Math.max(4, pct)}%` }}
                />
              </div>
              {studioTelemetry && j.speed_bps > 0 && (
                <span className="pd-micro pd-tabular text-[var(--pd-ok)]">
                  {formatSpeed(j.speed_bps)}
                </span>
              )}
            </div>
          )}

          {displayError && (
            <p className="pd-caption line-clamp-2 text-[var(--pd-warn)]">{displayError}</p>
          )}
        </LongPressDeckCard>
      </SwipeableDeckRow>
    );
  };

  return (
    <div {...ptr.handlers} className="space-y-6">
      {ptr.pullDist > 16 && (
        <div className="pd-caption flex items-center justify-center gap-1.5 py-1 text-[var(--pd-ink-2)]">
          <Icon
            name="refresh"
            size={18}
            className={ptr.ready ? 'text-[var(--pd-accent)]' : ''}
          />
          <span>{ptr.ready ? 'Release to refresh' : 'Pull to refresh'}</span>
        </div>
      )}

      {/* Offline Queue Block */}
      {offlineItems.length > 0 && (
        <Card
          radius="lg"
          padding="sm"
          style={{
            border: '1px solid color-mix(in srgb, var(--pd-warn) 35%, transparent)',
          }}
          className="space-y-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <Badge tone="warn" icon="cloud_off">
              Offline Queue ({offlineItems.length})
            </Badge>
            {isOnline && (
              <Button variant="primary" size="lg" onClick={() => void flushToPc()}>
                Push to PC
              </Button>
            )}
          </div>
          <div className="space-y-1.5">
            {offlineItems.map((it) => (
              <div
                key={it.id}
                style={{ borderRadius: 'var(--r-md)', backgroundColor: 'var(--pd-surface-0)' }}
                className="flex min-h-[52px] items-center justify-between gap-2 px-3 py-2"
              >
                <div className="min-w-0">
                  <p className="pd-body-sm truncate font-medium text-[var(--pd-ink-1)]">
                    {it.input.target_track}
                  </p>
                  <p className="pd-caption truncate text-[var(--pd-ink-2)]">
                    {it.input.target_artist} · {it.input.target_album}
                  </p>
                </div>
                <IconButton
                  icon="close"
                  size="lg"
                  variant="ghost"
                  pill
                  onClick={() => {
                    hapticMedium();
                    void removeOffline(it.id);
                  }}
                  label="Remove offline item"
                />
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Clean 2-Row Toolbar (fits 328px cleanly with zero right-edge cutoff or tab truncation) */}
      <div className="space-y-2.5">
        <Segmented<DeckFilter>
          size="lg"
          fullWidth
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: 'All' },
            { value: 'active', label: 'Active' },
            { value: 'action', label: 'Issues' },
            { value: 'done', label: 'Done' },
          ]}
        />

        <div className="flex w-full min-w-0 items-center gap-2">
          <SearchInput
            size="lg"
            value={search}
            onValueChange={setSearch}
            placeholder="Filter track or peer…"
            wrapperClassName="min-w-0 flex-1"
          />
          <div
            style={{
              height: 'var(--pd-h-lg)',
              borderRadius: 'var(--r-pill)',
              backgroundColor: 'var(--pd-surface-2)',
              border: '1px solid var(--pd-hairline-strong)',
            }}
            className="inline-flex shrink-0 items-center overflow-hidden"
          >
            <button
              type="button"
              aria-label="Group by album"
              aria-pressed={groupByAlbum}
              onClick={() => setGroupByAlbum((v) => !v)}
              style={{
                backgroundColor: groupByAlbum ? 'var(--pd-accent-soft)' : 'transparent',
                color: groupByAlbum ? 'var(--pd-accent)' : 'var(--pd-ink-2)',
              }}
              className="pd-press inline-flex h-full w-11 items-center justify-center transition-colors hover:text-[var(--pd-ink-1)]"
            >
              <Icon name="layers" size={20} filled={groupByAlbum} />
            </button>
            <span aria-hidden="true" className="h-5 w-px shrink-0 bg-[var(--pd-hairline-strong)]" />
            <button
              type="button"
              aria-label="Queue actions"
              disabled={!hasBulkActions}
              onClick={openBulkMenu}
              className="pd-press inline-flex h-full w-11 items-center justify-center text-[var(--pd-ink-2)] transition-colors hover:text-[var(--pd-ink-1)] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Icon name="more_vert" size={20} />
            </button>
          </div>
        </div>
      </div>

      {/* Transfers List */}
      {!isOnline ? (
        <EmptyState
          icon="cloud_off"
          title="PC Offline"
          description="Live transfers appear when your PC wakes up."
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon="download"
          title="No jobs in this view"
          description="Queue tracks from Search or Library to start downloading."
        />
      ) : grouped ? (
        <div className="space-y-3">
          {grouped.map(([key, grp]) => {
            const isCollapsed = !!collapsedAlbums[key];
            const pct = Math.max(0, Math.min(100, Math.round(grp.avgProgress)));
            return (
              <section key={key} className="space-y-2">
                <div className="flex min-h-[60px] items-center gap-2 rounded-[16px] bg-[var(--pd-surface-1)] p-3.5">
                  <button
                    type="button"
                    aria-expanded={!isCollapsed}
                    onClick={() =>
                      setCollapsedAlbums((prev) => ({ ...prev, [key]: !prev[key] }))
                    }
                    className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2.5 text-left"
                  >
                    <Icon
                      name="expand_more"
                      size={20}
                      className={`shrink-0 text-[var(--pd-ink-2)] transition-transform duration-200 ${
                        isCollapsed ? '-rotate-90' : 'rotate-0'
                      }`}
                    />
                    <CoverImage
                      src={grp.coverUrl}
                      alt={grp.album || 'Singles'}
                      radius="sm"
                      className="h-9 w-9 shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="pd-body-sm truncate font-medium text-[var(--pd-ink-1)]">
                        {grp.album || 'Singles'}
                      </p>
                      <div className="pd-micro pd-tabular mt-0.5 flex items-center gap-2 text-[var(--pd-ink-2)]">
                        <span>
                          {grp.completed}/{grp.items.length}
                        </span>
                        <span>{pct}%</span>
                        {studioTelemetry && grp.totalSpeedBps > 0 && (
                          <span className="text-[var(--pd-ok)]">
                            {formatSpeed(grp.totalSpeedBps)}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                  <IconButton
                    icon="more_vert"
                    size="lg"
                    variant="ghost"
                    pill
                    onClick={() => {
                      const actions: MobileActionSheetItem[] = [];
                      if (grp.suspectIds.length > 0) {
                        actions.push({
                          label: `Approve Suspect (${grp.suspectIds.length})`,
                          icon: 'check_circle',
                          onSelect: async () => {
                            await Promise.all(
                              grp.suspectIds.map((id) => api.approveSuspectJob(id)),
                            );
                            qc.invalidateQueries({ queryKey: ['downloads'] });
                            qc.invalidateQueries({ queryKey: ['library'] });
                            qc.invalidateQueries({ queryKey: ['missing'] });
                          },
                        });
                      }
                      if (grp.retryIds.length > 0) {
                        actions.push({
                          label: `Retry Failed (${grp.retryIds.length})`,
                          icon: 'refresh',
                          onSelect: async () => {
                            await Promise.all(grp.retryIds.map((id) => api.retryJob(id)));
                            qc.invalidateQueries({ queryKey: ['downloads'] });
                          },
                        });
                      }
                      if (grp.cancellableIds.length > 0) {
                        actions.push({
                          label: `Cancel Album (${grp.cancellableIds.length})`,
                          icon: 'close',
                          destructive: true,
                          onSelect: async () => {
                            await Promise.all(grp.cancellableIds.map((id) => api.cancelJob(id)));
                            qc.invalidateQueries({ queryKey: ['downloads'] });
                          },
                        });
                      }
                      setMenuTarget({
                        title: grp.album || 'Singles',
                        subtitle: `${grp.artist} · ${grp.completed}/${grp.items.length} done`,
                        coverUrl: grp.coverUrl,
                        actions,
                      });
                    }}
                    label={`Actions for ${grp.album || 'album'}`}
                  />
                </div>
                <div
                  style={{
                    transition: 'grid-template-rows var(--pd-dur-decel) var(--pd-ease-decel)',
                  }}
                  className={`grid ${isCollapsed ? 'grid-rows-[0fr]' : 'grid-rows-[1fr]'}`}
                >
                  <div className="overflow-hidden">
                    <div className="space-y-2">{grp.items.map(renderJobCard)}</div>
                  </div>
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        <div className="space-y-2.5">{filtered.map(renderJobCard)}</div>
      )}

      <MobileActionSheet
        open={Boolean(menuTarget)}
        onClose={() => setMenuTarget(null)}
        title={menuTarget?.title ?? ''}
        subtitle={menuTarget?.subtitle}
        coverUrl={menuTarget?.coverUrl}
        actions={menuTarget?.actions ?? []}
      />
    </div>
  );
}
