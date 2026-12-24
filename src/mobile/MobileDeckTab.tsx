import { useMemo, useRef, useState, type ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/client';
import type { DownloadJob, ForensicsReport } from '../api/types';
import { useConnectionStore } from '../state/connection';
import { formatSpeed, useLiveDownloadJobs } from '../state/downloadsUi';
import { useOfflineQueueStore } from '../state/offlineQueue';
import { Badge, Button, Card, EmptyState, Icon, IconButton, SearchInput, Segmented } from '../ui';
import { hapticMedium } from './mobileNative';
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
        (acc, it) =>
          acc + (it.status === 'completed' ? 100 : Math.max(0, Math.min(100, it.progress || 0))),
        0,
      );
      grp.avgProgress = grp.items.length ? sum / grp.items.length : 0;
    }
    return Array.from(map.entries());
  }, [filtered, groupByAlbum]);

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
          <Card padding="none" className="flex h-11 items-center gap-2 px-3">
            <span
              className="h-2 w-2 shrink-0 rounded-full"
              style={{
                backgroundColor:
                  j.status === 'completed'
                    ? 'var(--pd-ok)'
                    : j.status === 'failed' || j.status === 'needs_review'
                      ? 'var(--pd-err)'
                      : 'var(--pd-warn)',
              }}
            />
            <p className="pd-body-sm min-w-0 flex-1 truncate text-[var(--pd-ink-1)]">
              {j.target_track} <span className="text-[var(--pd-ink-3)]">— {j.target_artist}</span>
            </p>
            <span className="pd-micro pd-tabular shrink-0 text-[var(--pd-ink-2)]">
              {j.status === 'downloading'
                ? `${pct}%`
                : j.speed_bps > 0
                  ? formatSpeed(j.speed_bps)
                  : j.status.replace('_', ' ')}
            </span>
            <IconButton
              icon="tune"
              size="sm"
              variant="ghost"
              onClick={() => onOpenPicker(j)}
              label="Pick source"
            />
          </Card>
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
        <Card padding="sm" className="space-y-2">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="pd-body-md truncate font-medium text-[var(--pd-ink-1)]">
                {j.target_track}
              </p>
              <p className="pd-caption truncate text-[var(--pd-ink-2)]">
                {j.target_artist} · {j.target_album}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {j.status === 'completed' && report && (
                <button
                  type="button"
                  onClick={() =>
                    onOpenCert({
                      title: j.target_track,
                      artist: j.target_artist,
                      album: j.target_album,
                      peerSource: j.chosen_peer,
                      report: report!,
                    })
                  }
                >
                  <Badge tone="ok" icon="verified">
                    {report.bit_depth ? `${report.bit_depth}b` : report.codec.toUpperCase()}
                  </Badge>
                </button>
              )}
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
              >
                {j.status === 'downloading' ? `${pct}%` : j.status.replace('_', ' ')}
              </Badge>
            </div>
          </div>

          {j.status === 'downloading' && (
            <div className="flex items-center gap-2">
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--pd-surface-3)]">
                <div
                  className="h-full rounded-full bg-[var(--pd-accent)] transition-[width] duration-200"
                  style={{ width: `${Math.max(4, pct)}%` }}
                />
              </div>
              <span className="pd-micro pd-tabular text-[var(--pd-ok)]">
                {formatSpeed(j.speed_bps)}
              </span>
            </div>
          )}

          {j.error_msg && <p className="pd-caption line-clamp-2 text-[var(--pd-warn)]">{j.error_msg}</p>}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <span className="pd-caption truncate text-[var(--pd-ink-3)]">
              {j.chosen_peer ? `Peer: ${j.chosen_peer}` : 'Auto peer'}
            </span>
            <div className="flex items-center gap-1.5">
              <Button variant="secondary" size="sm" icon="tune" onClick={() => onOpenPicker(j)}>
                Pick
              </Button>
              {j.status !== 'completed' && (
                <Button
                  variant="secondary"
                  size="sm"
                  icon="skip_next"
                  onClick={() => nextPeerMut.mutate(j.id)}
                >
                  Next
                </Button>
              )}
              {(j.status === 'failed' || j.status === 'awaiting_selection') && (
                <Button
                  variant="primary"
                  size="sm"
                  icon="refresh"
                  loading={retryMut.isPending}
                  onClick={() => retryMut.mutate(j.id)}
                >
                  Retry
                </Button>
              )}
              {j.status === 'needs_review' && (
                <Button
                  variant="primary"
                  size="sm"
                  icon="check_circle"
                  onClick={() => approveMut.mutate(j.id)}
                >
                  Approve
                </Button>
              )}
              {j.status === 'completed' && (
                <Button
                  variant="danger"
                  size="sm"
                  icon="delete"
                  onClick={() => {
                    hapticMedium();
                    trashRepickMut.mutate(j.id);
                  }}
                  title="Wrong song? Trash & Re-Pick"
                >
                  Wrong?
                </Button>
              )}
              <IconButton
                icon="close"
                size="sm"
                variant="ghost"
                onClick={() => {
                  hapticMedium();
                  cancelMut.mutate(j.id);
                }}
                label="Remove job"
              />
            </div>
          </div>
        </Card>
      </SwipeableDeckRow>
    );
  };

  return (
    <div className="space-y-4">
      {/* Offline Queue Block */}
      {offlineItems.length > 0 && (
        <Card
          padding="sm"
          style={{
            borderColor: 'color-mix(in srgb, var(--pd-warn) 35%, transparent)',
          }}
          className="space-y-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <Badge tone="warn" icon="cloud_off">
              Offline Queue ({offlineItems.length})
            </Badge>
            {isOnline && (
              <Button
                variant="primary"
                size="sm"
                onClick={() => void flushToPc()}
              >
                Push to PC
              </Button>
            )}
          </div>
          <div className="space-y-1.5">
            {offlineItems.map((it) => (
              <div
                key={it.id}
                style={{ borderRadius: 'var(--r-md)', backgroundColor: 'var(--pd-surface-0)' }}
                className="flex items-center justify-between gap-2 px-3 py-2"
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
                  size="sm"
                  variant="ghost"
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

      {/* Uniform Locked 32px Filter & Toolbar Controls */}
      <div className="space-y-2.5">
        <Segmented<DeckFilter>
          size="sm"
          fullWidth
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'active', label: 'Active', badge: counts.active },
            { value: 'action', label: 'Action', badge: counts.action },
            { value: 'done', label: 'Done', badge: counts.done },
            { value: 'all', label: 'All', badge: counts.all },
          ]}
        />

        {/* Uniform locked 32px (sm) sibling row: SearchInput + Group + 1L/2L */}
        <div className="flex items-center gap-2">
          <SearchInput
            size="sm"
            value={search}
            onValueChange={setSearch}
            placeholder="Filter track or peer…"
            className="min-w-0 flex-1"
          />
          <IconButton
            icon="layers"
            size="sm"
            variant="secondary"
            active={groupByAlbum}
            onClick={() => setGroupByAlbum((v) => !v)}
            label="Group by album"
          />
          <Segmented<'micro' | 'compact'>
            size="sm"
            value={density}
            onChange={setDensity}
            options={[
              { value: 'micro', label: '1L' },
              { value: 'compact', label: '2L' },
            ]}
          />
        </div>

        {isOnline && (counts.action > 0 || counts.done > 0 || counts.suspect > 0) && (
          <div className="flex flex-wrap gap-2">
            {counts.suspect > 0 && (
              <Button
                variant="secondary"
                size="sm"
                icon="check_circle"
                loading={approveAllSuspectMut.isPending}
                onClick={() => approveAllSuspectMut.mutate()}
                className="flex-1"
              >
                Approve Suspect ({counts.suspect})
              </Button>
            )}
            {counts.action > 0 && (
              <Button
                variant="secondary"
                size="sm"
                icon="refresh"
                onClick={() => retryFailedMut.mutate()}
                className="flex-1"
              >
                Retry Failed
              </Button>
            )}
            {counts.done > 0 && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  hapticMedium();
                  clearDoneMut.mutate();
                }}
                className="flex-1"
              >
                Clear Done
              </Button>
            )}
          </div>
        )}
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
              <Card key={key} padding="none" className="overflow-hidden">
                <div
                  style={{ backgroundColor: 'var(--pd-surface-3)' }}
                  className="flex items-center gap-2.5 p-2.5"
                >
                  <button
                    type="button"
                    aria-expanded={!isCollapsed}
                    onClick={() =>
                      setCollapsedAlbums((prev) => ({ ...prev, [key]: !prev[key] }))
                    }
                    className="flex min-w-0 flex-1 items-center gap-2 text-left"
                  >
                    <Icon
                      name="expand_more"
                      size={18}
                      className={`shrink-0 text-[var(--pd-ink-2)] transition-transform duration-200 ${
                        isCollapsed ? '-rotate-90' : 'rotate-0'
                      }`}
                    />
                    {grp.coverUrl && (
                      <img
                        src={grp.coverUrl}
                        alt=""
                        className="h-8 w-8 shrink-0 rounded-[6px] object-cover"
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="pd-body-sm truncate font-medium text-[var(--pd-ink-1)]">
                        {grp.album || 'Singles'}
                      </p>
                      <div className="pd-micro pd-tabular mt-0.5 flex items-center gap-2 text-[var(--pd-ink-2)]">
                        <span>
                          {grp.completed}/{grp.items.length}
                        </span>
                        <span>{pct}%</span>
                        {grp.totalSpeedBps > 0 && (
                          <span className="text-[var(--pd-ok)]">
                            {formatSpeed(grp.totalSpeedBps)}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                  <div className="flex shrink-0 items-center gap-1">
                    {grp.suspectIds.length > 0 && (
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={async () => {
                          await Promise.all(grp.suspectIds.map((id) => api.approveSuspectJob(id)));
                          qc.invalidateQueries({ queryKey: ['downloads'] });
                          qc.invalidateQueries({ queryKey: ['library'] });
                          qc.invalidateQueries({ queryKey: ['missing'] });
                        }}
                      >
                        Keep {grp.suspectIds.length}
                      </Button>
                    )}
                    {grp.retryIds.length > 0 && (
                      <Button
                        variant="primary"
                        size="sm"
                        onClick={async () => {
                          await Promise.all(grp.retryIds.map((id) => api.retryJob(id)));
                          qc.invalidateQueries({ queryKey: ['downloads'] });
                        }}
                      >
                        Retry {grp.retryIds.length}
                      </Button>
                    )}
                    {grp.cancellableIds.length > 0 && (
                      <IconButton
                        icon="close"
                        size="sm"
                        variant="ghost"
                        onClick={async () => {
                          hapticMedium();
                          await Promise.all(grp.cancellableIds.map((id) => api.cancelJob(id)));
                          qc.invalidateQueries({ queryKey: ['downloads'] });
                        }}
                        label="Cancel album"
                      />
                    )}
                  </div>
                </div>
                <div
                  style={{
                    transition: 'grid-template-rows var(--pd-dur-decel) var(--pd-ease-decel)',
                  }}
                  className={`grid ${isCollapsed ? 'grid-rows-[0fr]' : 'grid-rows-[1fr]'}`}
                >
                  <div className="overflow-hidden">
                    <div className="space-y-2 p-2">{grp.items.map(renderJobCard)}</div>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      ) : (
        <div className="space-y-2">{filtered.map(renderJobCard)}</div>
      )}
    </div>
  );
}
