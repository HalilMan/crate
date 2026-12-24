import { useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/client';
import type { DownloadJob, ForensicsReport } from '../api/types';
import { useCandidatePickerStore } from '../components/CandidatePickerModal';
import { useCertificateModalStore } from '../components/MasteringCertificateModal';
import {
  formatSpeed,
  useDownloadsUiStore,
  useLiveDownloadJobs,
} from '../state/downloadsUi';
import { useUiPrefsStore } from '../state/uiPrefs';
import {
  Badge,
  Button,
  Card,
  ConfirmModal,
  CoverImage,
  EmptyState,
  Icon,
  IconButton,
  SearchInput,
  Segmented,
  copyTextWithToast,
  openCrateContextMenu,
  type BadgeTone,
  type ContextMenuEntry,
} from '../ui';

type StatusFilter = 'all' | 'active' | 'needs_action' | 'done';

const ACTIVE_STATUSES = new Set<DownloadJob['status']>([
  'downloading',
  'verifying',
  'importing',
  'searching',
  'queued',
]);

const NEEDS_ACTION_STATUSES = new Set<DownloadJob['status']>([
  'failed',
  'awaiting_selection',
  'needs_review',
]);

function isActiveJob(j: DownloadJob): boolean {
  return ACTIVE_STATUSES.has(j.status);
}

function isNeedsActionJob(j: DownloadJob): boolean {
  return NEEDS_ACTION_STATUSES.has(j.status);
}

function statusMeta(status: DownloadJob['status']): {
  label: string;
  tone: BadgeTone;
  icon: string;
  spinning?: boolean;
} {
  switch (status) {
    case 'completed':
      return { label: 'Completed', tone: 'ok', icon: 'check_circle' };
    case 'awaiting_selection':
      return { label: 'Pick Source', tone: 'accent', icon: 'tune' };
    case 'verifying':
      return { label: 'FFT Check', tone: 'hires', icon: 'graphic_eq', spinning: true };
    case 'importing':
      return { label: 'Importing', tone: 'ok', icon: 'library_add', spinning: true };
    case 'downloading':
      return { label: 'Downloading', tone: 'accent', icon: 'downloading', spinning: true };
    case 'searching':
      return { label: 'Searching', tone: 'neutral', icon: 'search', spinning: true };
    case 'needs_review':
      return { label: 'Suspect', tone: 'warn', icon: 'warning' };
    case 'failed':
      return { label: 'Failed', tone: 'err', icon: 'error' };
    default:
      return { label: 'Queued', tone: 'neutral', icon: 'schedule' };
  }
}

function parseReport(job: DownloadJob): ForensicsReport | null {
  if (!job.forensics_json) return null;
  try {
    return JSON.parse(job.forensics_json) as ForensicsReport;
  } catch {
    return null;
  }
}

function humanizeJobError(
  raw: string,
  status: DownloadJob['status'],
): { summary: string; raw: string; showDetails: boolean } {
  const cleaned = raw.trim();
  const cutoffMatch = cleaned.match(/SUSPECT[_\s-](\d+)(?:[_\.](\d+))?KHZ[_\s-]?CUTOFF/i);
  if (cutoffMatch) {
    const khz = cutoffMatch[2] ? `${cutoffMatch[1]}.${cutoffMatch[2]}` : cutoffMatch[1];
    return {
      summary: `Possible 320k transcode (~${khz} kHz cutoff)`,
      raw: cleaned,
      showDetails: true,
    };
  }

  const lower = cleaned.toLowerCase();
  let summary: string | null = null;

  if (lower.includes('only one concurrent operation') || lower.includes('concurrent operation')) {
    summary = 'Peer busy, try again shortly';
  } else if (lower.includes('timed out') || lower.includes('timeout')) {
    summary = 'Connection timed out — try again or pick another peer';
  } else if (
    lower.includes('no matching') ||
    lower.includes('no candidates') ||
    lower.includes('no results') ||
    lower.includes('not found on soulseek')
  ) {
    summary = 'No matching lossless source found';
  } else if (lower.includes('queue') && (lower.includes('full') || lower.includes('limit'))) {
    summary = 'Peer queue is full';
  } else if (lower.includes('transfer rejected') || lower.includes('rejected') || lower.includes('aborted')) {
    summary = 'Peer declined the transfer';
  } else if (
    lower.includes('offline') ||
    lower.includes('disconnected') ||
    lower.includes('connection refused') ||
    lower.includes('connection reset') ||
    lower.includes('unreachable')
  ) {
    summary = 'Peer went offline';
  } else if (lower.includes('upsamp') || lower.includes('fake lossless') || lower.includes('transcod')) {
    summary = 'Possible lossy transcode detected';
  } else if (lower.includes('clipping')) {
    summary = 'Audio clipping detected during check';
  } else if (lower.includes('corrupt') || lower.includes('decode error') || lower.includes('invalid flac')) {
    summary = 'File appears corrupted or unreadable';
  } else if (lower.includes('permission denied') || lower.includes('access denied') || lower.includes('read-only')) {
    summary = 'Could not write file to library folder';
  } else if (lower.includes('no space') || lower.includes('disk full')) {
    summary = 'Not enough disk space';
  } else if (lower.includes('suspect_')) {
    summary =
      status === 'needs_review'
        ? 'Flagged for spectral review'
        : 'Verification flagged this file';
  } else if (lower.includes('slskd') && (lower.includes('500') || lower.includes('502') || lower.includes('503') || lower.includes('exception'))) {
    summary = 'Soulseek service returned an error';
  }

  if (summary) {
    return { summary, raw: cleaned, showDetails: cleaned !== summary };
  }

  // Strip common verbose exception prefixes for a calmer 1-line display
  const firstLine = cleaned.split(/\r?\n/)[0] ?? cleaned;
  const withoutPrefix = firstLine.replace(/^[A-Za-z0-9_.]*Exception:\s*/i, '').trim();
  const isLong = withoutPrefix.length > 84 || cleaned.includes('\n');
  const shortened = isLong ? `${withoutPrefix.slice(0, 81).trimEnd()}…` : withoutPrefix;
  return {
    summary: shortened,
    raw: cleaned,
    showDetails: isLong || withoutPrefix !== cleaned,
  };
}

export function DownloadsPage() {
  const qc = useQueryClient();
  const openPicker = useCandidatePickerStore((s) => s.openPicker);
  const openFromReport = useCertificateModalStore((s) => s.openFromReport);
  const { pinnedJobIds, togglePinJob, pushToast } = useDownloadsUiStore();
  const studioTelemetry = useUiPrefsStore((s) => s.studioTelemetry);
  const groupByAlbum = useUiPrefsStore((s) => s.tapeDeckGroupByAlbum);
  const setGroupByAlbum = useUiPrefsStore((s) => s.setTapeDeckGroupByAlbum);

  const [filter, setFilter] = useState<StatusFilter>('all');
  const [search, setSearch] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [collapsedAlbums, setCollapsedAlbums] = useState<Record<string, boolean>>({});
  const [expandedErrors, setExpandedErrors] = useState<Record<string, boolean>>({});
  const [confirmAction, setConfirmAction] = useState<
    null | 'clear_done' | 'clear_failed' | 'approve_suspect'
  >(null);

  const { data: jobs = [] } = useLiveDownloadJobs();

  const cancelMut = useMutation({
    mutationFn: api.cancelJob,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['downloads'] }),
  });

  const retryMut = useMutation({
    mutationFn: api.retryJob,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['downloads'] }),
  });

  const retryFailedMut = useMutation({
    mutationFn: api.retryFailedJobs,
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['downloads'] });
      pushToast({
        title: `Retrying ${res.retried} failed job${res.retried === 1 ? '' : 's'}`,
        subtitle: 'Queued with progressive search and peer failover',
      });
    },
  });

  const nextPeerMut = useMutation({
    mutationFn: (id: string) => api.selectJobCandidate(id, { next_best: true }),
    onSuccess: () => {
      setActionError(null);
      qc.invalidateQueries({ queryKey: ['downloads'] });
    },
    onError: (err) => setActionError((err as Error).message),
  });

  const approveMut = useMutation({
    mutationFn: api.approveSuspectJob,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['downloads'] });
      qc.invalidateQueries({ queryKey: ['library'] });
      qc.invalidateQueries({ queryKey: ['catalog'] });
    },
  });

  const approveAllSuspectMut = useMutation({
    mutationFn: api.approveAllSuspectJobs,
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['downloads'] });
      qc.invalidateQueries({ queryKey: ['library'] });
      qc.invalidateQueries({ queryKey: ['catalog'] });
      qc.invalidateQueries({ queryKey: ['missing'] });
      qc.invalidateQueries({ queryKey: ['audit'] });
      pushToast({
        title: `Approved ${res.approved} suspect file${res.approved === 1 ? '' : 's'}`,
        subtitle:
          res.failed.length > 0
            ? `${res.failed.length} failed to import`
            : 'Imported into your Crate library',
      });
    },
    onError: (err) => setActionError((err as Error).message),
  });

  const trashRepickMut = useMutation({
    mutationFn: api.trashAndRepickJob,
    onSuccess: (updatedJob) => {
      qc.invalidateQueries({ queryKey: ['downloads'] });
      qc.invalidateQueries({ queryKey: ['library'] });
      qc.invalidateQueries({ queryKey: ['catalog'] });
      qc.invalidateQueries({ queryKey: ['missing'] });
      pushToast({
        title: 'Moved bad import to .trash',
        subtitle: 'Pick a replacement Soulseek source below',
      });
      openPicker(updatedJob);
    },
    onError: (err) => setActionError((err as Error).message),
  });

  const clearDoneMut = useMutation({
    mutationFn: api.clearCompletedJobs,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['downloads'] }),
  });

  const clearFailedMut = useMutation({
    mutationFn: api.clearFailedJobs,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['downloads'] }),
  });

  const counts = useMemo(() => {
    let active = 0;
    let needs = 0;
    let done = 0;
    let suspect = 0;
    let failed = 0;
    let totalSpeedBps = 0;
    let activePctSum = 0;
    let downloadingCount = 0;

    for (const j of jobs) {
      if (isActiveJob(j)) {
        active++;
        totalSpeedBps += j.speed_bps || 0;
        if (j.status === 'downloading') {
          downloadingCount++;
          activePctSum += Math.min(100, Math.max(0, j.progress || 0));
        }
      } else if (isNeedsActionJob(j)) {
        needs++;
      } else if (j.status === 'completed') {
        done++;
      }
      if (j.status === 'needs_review') suspect++;
      if (j.status === 'failed') failed++;
    }

    const aggregatePct =
      downloadingCount > 0
        ? Math.max(0, Math.min(100, Math.round(activePctSum / downloadingCount)))
        : 0;
    return {
      all: jobs.length,
      active,
      needs,
      done,
      suspect,
      failed,
      totalSpeedBps,
      aggregatePct,
      downloadingCount,
    };
  }, [jobs]);

  const visibleJobs = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = jobs.filter((j) => {
      if (filter === 'active' && !isActiveJob(j)) return false;
      if (filter === 'needs_action' && !isNeedsActionJob(j)) return false;
      if (filter === 'done' && j.status !== 'completed') return false;
      if (q) {
        const match =
          j.target_track.toLowerCase().includes(q) ||
          j.target_artist.toLowerCase().includes(q) ||
          j.target_album.toLowerCase().includes(q) ||
          (j.chosen_peer ?? '').toLowerCase().includes(q);
        if (!match) return false;
      }
      return true;
    });

    return [...filtered].sort((a, b) => {
      const aPin = pinnedJobIds[a.id] ? 1 : 0;
      const bPin = pinnedJobIds[b.id] ? 1 : 0;
      if (aPin !== bPin) return bPin - aPin;
      const rank = (j: DownloadJob) =>
        j.status === 'downloading'
          ? 5
          : j.status === 'verifying' || j.status === 'importing'
            ? 4
            : j.status === 'searching' || j.status === 'queued'
              ? 3
              : isNeedsActionJob(j)
                ? 2
                : 1;
      const ra = rank(a);
      const rb = rank(b);
      if (ra !== rb) return rb - ra;
      return (b.updated_at ?? b.created_at) - (a.updated_at ?? a.created_at);
    });
  }, [jobs, filter, search, pinnedJobIds]);

  const groupedJobs = useMemo(() => {
    if (!groupByAlbum) return null;
    const map = new Map<
      string,
      {
        artist: string;
        album: string;
        coverUrl: string | null;
        items: DownloadJob[];
        completedCount: number;
        activeCount: number;
        failedCount: number;
        suspectCount: number;
        totalSpeedBps: number;
        avgProgress: number;
        retryIds: string[];
        suspectIds: string[];
        cancellableIds: string[];
      }
    >();

    for (const j of visibleJobs) {
      const key = `${j.target_artist.trim().toLowerCase()}::${j.target_album.trim().toLowerCase()}`;
      let entry = map.get(key);
      if (!entry) {
        entry = {
          artist: j.target_artist,
          album: j.target_album,
          coverUrl: j.cover_url ?? null,
          items: [],
          completedCount: 0,
          activeCount: 0,
          failedCount: 0,
          suspectCount: 0,
          totalSpeedBps: 0,
          avgProgress: 0,
          retryIds: [],
          suspectIds: [],
          cancellableIds: [],
        };
        map.set(key, entry);
      }
      if (!entry.coverUrl && j.cover_url) entry.coverUrl = j.cover_url;
      entry.items.push(j);
      if (j.status === 'completed') entry.completedCount++;
      if (isActiveJob(j)) {
        entry.activeCount++;
        entry.totalSpeedBps += j.speed_bps || 0;
      }
      if (j.status === 'failed' || j.status === 'awaiting_selection') {
        entry.failedCount++;
        entry.retryIds.push(j.id);
      }
      if (j.status === 'needs_review') {
        entry.suspectCount++;
        entry.suspectIds.push(j.id);
      }
      if (j.status !== 'completed') {
        entry.cancellableIds.push(j.id);
      }
    }

    for (const entry of map.values()) {
      const sumProg = entry.items.reduce(
        (acc, it) =>
          acc + (it.status === 'completed' ? 100 : Math.max(0, Math.min(100, it.progress || 0))),
        0,
      );
      entry.avgProgress = entry.items.length > 0 ? sumProg / entry.items.length : 0;
    }

    return Array.from(map.entries());
  }, [visibleJobs, groupByAlbum]);

  const allGroupsCollapsed =
    !!groupedJobs &&
    groupedJobs.length > 0 &&
    groupedJobs.every(([key]) => !!collapsedAlbums[key]);

  const toggleAllGroupsCollapsed = () => {
    if (!groupedJobs) return;
    if (allGroupsCollapsed) {
      setCollapsedAlbums({});
    } else {
      const next: Record<string, boolean> = {};
      for (const [key] of groupedJobs) next[key] = true;
      setCollapsedAlbums(next);
    }
  };

  const openJobContextMenu = (e: React.MouseEvent, job: DownloadJob) => {
    const report = parseReport(job);
    const isPinned = !!pinnedJobIds[job.id];
    const canNextPeer =
      !!(job.chosen_peer || job.candidates_json) &&
      (job.status === 'downloading' ||
        job.status === 'queued' ||
        job.status === 'failed' ||
        job.status === 'needs_review');

    const entries: ContextMenuEntry[] = [];
    if (report) {
      entries.push({
        type: 'item',
        label: 'Mastering Details',
        icon: 'verified',
        onSelect: () =>
          openFromReport({
            title: job.target_track,
            artist: job.target_artist,
            album: job.target_album,
            peerSource: job.chosen_peer,
            report,
          }),
      });
    }
    if (job.status !== 'completed') {
      entries.push({
        type: 'item',
        label: 'Pick Soulseek Source',
        icon: 'tune',
        onSelect: () => openPicker(job),
      });
      if (canNextPeer) {
        entries.push({
          type: 'item',
          label: 'Switch to Next Peer',
          icon: 'skip_next',
          onSelect: () => nextPeerMut.mutate(job.id),
        });
      }
      if (job.status === 'failed' || job.status === 'needs_review') {
        entries.push({
          type: 'item',
          label: 'Retry Download',
          icon: 'refresh',
          onSelect: () => retryMut.mutate(job.id),
        });
      }
      if (job.status === 'needs_review') {
        entries.push({
          type: 'item',
          label: 'Approve',
          icon: 'check_circle',
          onSelect: () => approveMut.mutate(job.id),
        });
      }
    } else {
      entries.push({
        type: 'item',
        label: 'Trash & Repick Source',
        icon: 'refresh',
        onSelect: () => trashRepickMut.mutate(job.id),
      });
    }

    entries.push({ type: 'separator' });
    entries.push({
      type: 'item',
      label: isPinned ? 'Unpin from Top' : 'Pin to Top',
      icon: 'keep',
      onSelect: () => togglePinJob(job.id),
    });
    entries.push({
      type: 'item',
      label: 'Copy Track Title',
      icon: 'content_copy',
      onSelect: () =>
        void copyTextWithToast(`${job.target_artist} - ${job.target_track}`, 'Track title'),
    });
    if (job.chosen_peer) {
      entries.push({
        type: 'item',
        label: `Copy Peer (${job.chosen_peer})`,
        icon: 'person',
        onSelect: () => void copyTextWithToast(job.chosen_peer!, 'Peer username'),
      });
    }
    entries.push({ type: 'separator' });
    entries.push({
      type: 'item',
      label: job.status === 'completed' ? 'Remove from List' : 'Cancel Download',
      icon: 'delete',
      danger: true,
      onSelect: () => cancelMut.mutate(job.id),
    });

    openCrateContextMenu(e, entries);
  };

  const renderJobRow = (job: DownloadJob) => {
    const report = parseReport(job);
    const meta = statusMeta(job.status);
    const isPinned = !!pinnedJobIds[job.id];
    const showProgress =
      (job.status === 'downloading' || job.progress > 0) && job.status !== 'completed';
    const pct = Math.min(100, Math.max(0, Math.round(job.progress || 0)));
    const isSuspect = job.status === 'needs_review';
    const errInfo = job.error_msg ? humanizeJobError(job.error_msg, job.status) : null;
    const isErrExpanded = !!expandedErrors[job.id];

    return (
      <div
        key={job.id}
        onContextMenu={(e) => openJobContextMenu(e, job)}
        className="group relative flex flex-wrap items-center gap-3 px-5 py-3 transition-colors hover:bg-[var(--pd-surface-3)]/50"
      >
        {/* Cover Art + Pin Indicator */}
        <div className="relative shrink-0">
          <CoverImage
            src={job.cover_url}
            alt={job.target_album || job.target_track}
            radius="sm"
            className="h-11 w-11 shrink-0"
          />
          {isPinned && (
            <span
              title="Pinned to top"
              style={{
                backgroundColor: 'var(--pd-accent)',
                color: 'var(--pd-accent-ink)',
              }}
              className="absolute -left-1.5 -top-1.5 flex h-5 w-5 items-center justify-center rounded-full shadow-sm"
            >
              <Icon name="keep" size={12} filled />
            </span>
          )}
        </div>

        {/* Track Info */}
        <div className="min-w-[180px] flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <p className="pd-body-md truncate font-medium text-[var(--pd-ink-1)]">
              {job.target_track}
            </p>
            {studioTelemetry && job.chosen_peer && (
              <span className="selectable pd-caption shrink-0 text-[var(--pd-ink-3)]">
                Peer: {job.chosen_peer}
              </span>
            )}
          </div>

          <p className="pd-caption mt-0.5 truncate text-[var(--pd-ink-2)]">
            {job.target_artist || 'Unknown artist'}
            {job.target_album ? ` · ${job.target_album}` : ''}
          </p>

          {errInfo && (
            <div className="mt-1 space-y-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <Icon
                  name={isSuspect ? 'warning' : 'error'}
                  size={14}
                  className={
                    isSuspect
                      ? 'shrink-0 text-[var(--pd-warn)]'
                      : 'shrink-0 text-[var(--pd-err)]'
                  }
                />
                <span className="pd-caption text-[var(--pd-ink-2)]">{errInfo.summary}</span>
                {errInfo.showDetails && (
                  <button
                    type="button"
                    data-pd-tooltip={isErrExpanded ? 'Hide raw error' : 'Show raw error details'}
                    onClick={() =>
                      setExpandedErrors((prev) => ({ ...prev, [job.id]: !prev[job.id] }))
                    }
                    className="pd-caption cursor-pointer font-medium text-[var(--pd-ink-3)] underline decoration-[var(--pd-hairline-strong)] underline-offset-2 transition-colors hover:text-[var(--pd-ink-1)]"
                  >
                    {isErrExpanded ? 'Hide details' : 'Details'}
                  </button>
                )}
              </div>
              {errInfo.showDetails && isErrExpanded && (
                <p
                  style={{
                    backgroundColor: 'var(--pd-surface-3)',
                    borderRadius: 'var(--r-sm)',
                  }}
                  className="selectable break-all px-2.5 py-1.5 font-mono text-[11px] leading-snug text-[var(--pd-ink-2)]"
                >
                  {errInfo.raw}
                </p>
              )}
            </div>
          )}
        </div>

        {/* Right-aligned Status Column (right before uniform action buttons) */}
        <div className="flex shrink-0 items-center justify-end gap-2">
          {showProgress && (job.status === 'downloading' || studioTelemetry) && (
            <span className="pd-caption pd-tabular text-[var(--pd-ink-3)]">
              {pct}%
              {job.status === 'downloading' && job.speed_bps > 0
                ? ` · ${formatSpeed(job.speed_bps)}`
                : ''}
            </span>
          )}
          <Badge tone={meta.tone} icon={meta.icon}>
            {meta.label}
          </Badge>
        </div>

        {/* Uniform 32x32 (sm) Row Actions */}
        <div className="flex w-[72px] shrink-0 items-center justify-end gap-2">
          {job.status === 'needs_review' ? (
            <IconButton
              size="sm"
              variant="secondary"
              icon="check_circle"
              label="Approve and import"
              disabled={approveMut.isPending}
              style={{
                backgroundColor: 'color-mix(in srgb, var(--pd-ok) 14%, transparent)',
                color: 'var(--pd-ok)',
              }}
              onClick={() => approveMut.mutate(job.id)}
            />
          ) : job.status === 'failed' ? (
            <IconButton
              size="sm"
              variant="secondary"
              icon="refresh"
              label="Retry download"
              disabled={retryMut.isPending}
              onClick={() => retryMut.mutate(job.id)}
            />
          ) : job.status === 'awaiting_selection' ? (
            <IconButton
              size="sm"
              variant="secondary"
              icon="tune"
              label="Pick Soulseek source"
              onClick={() => openPicker(job)}
            />
          ) : job.status === 'completed' ? (
            report ? (
              <IconButton
                size="sm"
                variant="secondary"
                icon={report.verdict === 'Pass' ? 'verified' : 'graphic_eq'}
                label="Inspect Mastering Certificate"
                onClick={() =>
                  openFromReport({
                    title: job.target_track,
                    artist: job.target_artist,
                    album: job.target_album,
                    peerSource: job.chosen_peer,
                    report,
                  })
                }
              />
            ) : (
              <IconButton
                size="sm"
                variant="secondary"
                icon="refresh"
                label="Trash and repick source"
                disabled={trashRepickMut.isPending}
                onClick={() => trashRepickMut.mutate(job.id)}
              />
            )
          ) : (
            <IconButton
              size="sm"
              variant="secondary"
              icon="tune"
              label="Pick Soulseek source"
              onClick={() => openPicker(job)}
            />
          )}

          <IconButton
            size="sm"
            variant="ghost"
            icon="more_horiz"
            label="Download actions"
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              openJobContextMenu(
                {
                  preventDefault: () => {},
                  stopPropagation: () => {},
                  clientX: rect.left,
                  clientY: rect.bottom + 6,
                } as unknown as React.MouseEvent,
                job,
              );
            }}
          />
        </div>

        {/* Sleek flush bottom-edge progress bar (zero added vertical row height) */}
        {showProgress && (
          <div
            style={{ backgroundColor: 'var(--pd-surface-3)' }}
            className="pointer-events-none absolute inset-x-0 bottom-0 h-[2.5px] overflow-hidden"
          >
            <div
              style={{
                width: `${Math.max(3, pct)}%`,
                backgroundColor: isSuspect ? 'var(--pd-warn)' : 'var(--pd-accent)',
              }}
              className="h-full transition-[width] duration-200"
            />
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* Row 1: Page Summary Header */}
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="pd-display-md text-[var(--pd-ink-1)]">Downloads</h1>
          <p className="pd-body-sm pd-tabular mt-0.5 truncate text-[var(--pd-ink-2)]">
            {counts.active > 0
              ? `${counts.active} active${
                  counts.totalSpeedBps > 0 ? ` · ${formatSpeed(counts.totalSpeedBps)}` : ''
                } · ${counts.done} completed`
              : counts.all > 0
                ? `${counts.done} completed · ${counts.needs} needing attention`
                : 'Queue tracks or albums from Search, Home, or Wanted.'}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {counts.suspect > 0 && (
            <Button
              size="md"
              variant="primary"
              icon="check_circle"
              loading={approveAllSuspectMut.isPending}
              onClick={() => setConfirmAction('approve_suspect')}
            >
              Approve ({counts.suspect})
            </Button>
          )}
          {counts.needs > 0 && (
            <Button
              size="md"
              variant={counts.suspect > 0 ? 'secondary' : 'primary'}
              icon="refresh"
              loading={retryFailedMut.isPending}
              onClick={() => retryFailedMut.mutate()}
            >
              Retry
            </Button>
          )}
          {(counts.done > 0 || counts.failed > 0) && (
            <IconButton
              size="md"
              variant="secondary"
              icon="more_horiz"
              label="Queue actions"
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const menuEntries: ContextMenuEntry[] = [];
                if (counts.done > 0) {
                  menuEntries.push({
                    type: 'item',
                    label: `Clear Done (${counts.done})`,
                    icon: 'clear_all',
                    onSelect: () => setConfirmAction('clear_done'),
                  });
                }
                if (counts.failed > 0) {
                  menuEntries.push({
                    type: 'item',
                    label: `Clear Failed (${counts.failed})`,
                    icon: 'delete',
                    danger: true,
                    onSelect: () => setConfirmAction('clear_failed'),
                  });
                }
                openCrateContextMenu(
                  {
                    preventDefault: () => {},
                    stopPropagation: () => {},
                    clientX: rect.left,
                    clientY: rect.bottom + 6,
                  } as unknown as React.MouseEvent,
                  menuEntries,
                  'Downloads',
                );
              }}
            />
          )}
        </div>
      </div>

      {/* Aggregate Transfer Bar when actively downloading */}
      {counts.downloadingCount > 0 && (
        <Card radius="xl" padding="md">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-2.5">
              <Icon name="downloading" size={20} filled className="text-[var(--pd-accent)]" />
              <span className="pd-body-sm font-medium text-[var(--pd-ink-1)]">
                Transferring {counts.downloadingCount} track
                {counts.downloadingCount === 1 ? '' : 's'}
              </span>
            </div>
            <span className="pd-body-sm pd-tabular font-medium text-[var(--pd-ink-2)]">
              {Math.round(counts.aggregatePct)}%
              {counts.totalSpeedBps > 0 ? ` · ${formatSpeed(counts.totalSpeedBps)}` : ''}
            </span>
          </div>
          <div
            style={{ backgroundColor: 'var(--pd-surface-3)' }}
            className="mt-3 h-2 w-full overflow-hidden rounded-full"
          >
            <div
              style={{
                width: `${Math.max(3, counts.aggregatePct)}%`,
                backgroundColor: 'var(--pd-accent)',
              }}
              className="h-full rounded-full transition-[width] duration-200"
            />
          </div>
        </Card>
      )}

      {/* Row 2: Uniform Filter, Search & Group Controls (all md = 38px on one row) */}
      <div className="flex items-center gap-2">
        <Segmented<StatusFilter>
          size="md"
          value={filter}
          onChange={setFilter}
          className="shrink-0"
          options={[
            { value: 'all', label: 'All', badge: counts.all },
            { value: 'active', label: 'Active', badge: counts.active },
            { value: 'needs_action', label: 'Needs Action', badge: counts.needs },
            { value: 'done', label: 'Completed', badge: counts.done },
          ]}
        />

        <SearchInput
          size="md"
          value={search}
          onValueChange={setSearch}
          placeholder="Filter tracks, artists, peers…"
          wrapperClassName="min-w-0 flex-1"
        />

        <IconButton
          size="md"
          variant={groupByAlbum ? 'secondary' : 'ghost'}
          icon="layers"
          active={groupByAlbum}
          filled={groupByAlbum}
          aria-pressed={groupByAlbum}
          label={groupByAlbum ? 'Ungroup albums' : 'Group by album'}
          onClick={() => setGroupByAlbum(!groupByAlbum)}
        />

        {groupByAlbum && groupedJobs && groupedJobs.length > 1 && (
          <IconButton
            size="md"
            variant="secondary"
            icon={allGroupsCollapsed ? 'unfold_more' : 'unfold_less'}
            label={allGroupsCollapsed ? 'Expand all' : 'Collapse all'}
            onClick={toggleAllGroupsCollapsed}
          />
        )}
      </div>

      {actionError && (
        <Card radius="lg" padding="sm" surface="surface-2">
          <div className="flex items-center justify-between gap-3 px-2">
            <div className="flex items-center gap-2 text-[var(--pd-warn)]">
              <Icon name="warning" size={18} />
              <span className="selectable pd-body-sm text-[var(--pd-ink-1)]">{actionError}</span>
            </div>
            <IconButton
              size="sm"
              variant="ghost"
              icon="close"
              label="Dismiss error"
              onClick={() => setActionError(null)}
            />
          </div>
        </Card>
      )}

      {/* Main Downloads List */}
      <div key={filter} className="pd-view-enter">
      {visibleJobs.length === 0 ? (
        <Card radius="xl" padding="lg">
          <EmptyState
            icon="download"
            title={jobs.length === 0 ? 'No downloads yet' : 'No matching downloads'}
            description={
              jobs.length === 0
                ? 'Queued tracks, album completions, and lossless upgrades will appear here with live progress.'
                : 'Try clearing your search or switching to another status filter.'
            }
          />
        </Card>
      ) : groupedJobs ? (
        <div className="space-y-4">
          {groupedJobs.map(([key, grp]) => {
            const isCollapsed = !!collapsedAlbums[key];
            const pct = Math.max(0, Math.min(100, Math.round(grp.avgProgress)));
            const cleanAlbum = grp.album.trim();
            const cleanArtist = grp.artist.trim();
            const groupTitle = cleanAlbum || cleanArtist || 'Single / Standalone';
            const groupSubtitlePrefix = cleanAlbum && cleanArtist ? `${cleanArtist} · ` : !cleanAlbum && cleanArtist ? 'Single / Standalone · ' : '';
            return (
              <Card key={key} radius="xl" padding="none" className="overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
                  <button
                    type="button"
                    aria-expanded={!isCollapsed}
                    onClick={() =>
                      setCollapsedAlbums((prev) => ({ ...prev, [key]: !prev[key] }))
                    }
                    className="flex min-w-0 flex-1 items-center gap-3 text-left cursor-pointer"
                  >
                    <Icon
                      name="expand_more"
                      size={20}
                      className={`shrink-0 text-[var(--pd-ink-3)] transition-transform duration-200 ${
                        isCollapsed ? '-rotate-90' : 'rotate-0'
                      }`}
                    />
                    <CoverImage
                      src={grp.coverUrl}
                      alt={groupTitle}
                      radius="sm"
                      className="h-[38px] w-[38px] shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="pd-body-md truncate font-semibold text-[var(--pd-ink-1)]">
                        {groupTitle}
                      </p>
                      <p className="pd-caption pd-tabular truncate text-[var(--pd-ink-2)]">
                        {groupSubtitlePrefix}
                        {grp.completedCount}/{grp.items.length} completed ({pct}%)
                        {grp.totalSpeedBps > 0 ? ` · ${formatSpeed(grp.totalSpeedBps)}` : ''}
                      </p>
                    </div>
                  </button>

                  <div className="flex shrink-0 items-center gap-2">
                    {grp.suspectIds.length > 0 && (
                      <Button
                        size="sm"
                        variant="secondary"
                        icon="check_circle"
                        onClick={async () => {
                          await Promise.all(grp.suspectIds.map((id) => api.approveSuspectJob(id)));
                          qc.invalidateQueries({ queryKey: ['downloads'] });
                          qc.invalidateQueries({ queryKey: ['library'] });
                          qc.invalidateQueries({ queryKey: ['missing'] });
                          qc.invalidateQueries({ queryKey: ['audit'] });
                        }}
                      >
                        Approve ({grp.suspectIds.length})
                      </Button>
                    )}
                    {grp.retryIds.length > 0 &&
                      (grp.suspectIds.length > 0 ? (
                        <IconButton
                          size="sm"
                          variant="secondary"
                          icon="refresh"
                          label={`Retry ${grp.retryIds.length} failed`}
                          onClick={async () => {
                            await Promise.all(grp.retryIds.map((id) => api.retryJob(id)));
                            qc.invalidateQueries({ queryKey: ['downloads'] });
                          }}
                        />
                      ) : (
                        <Button
                          size="sm"
                          variant="secondary"
                          icon="refresh"
                          onClick={async () => {
                            await Promise.all(grp.retryIds.map((id) => api.retryJob(id)));
                            qc.invalidateQueries({ queryKey: ['downloads'] });
                          }}
                        >
                          Retry ({grp.retryIds.length})
                        </Button>
                      ))}
                    {grp.cancellableIds.length > 0 &&
                      (grp.suspectIds.length > 0 ? (
                        <IconButton
                          size="sm"
                          variant="ghost"
                          icon="close"
                          label="Cancel group"
                          onClick={async () => {
                            await Promise.all(grp.cancellableIds.map((id) => api.cancelJob(id)));
                            qc.invalidateQueries({ queryKey: ['downloads'] });
                          }}
                        />
                      ) : (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={async () => {
                            await Promise.all(grp.cancellableIds.map((id) => api.cancelJob(id)));
                            qc.invalidateQueries({ queryKey: ['downloads'] });
                          }}
                        >
                          Cancel
                        </Button>
                      ))}
                  </div>
                </div>
                <div
                  style={{
                    transition: 'grid-template-rows var(--pd-dur-decel) var(--pd-ease-decel)',
                  }}
                  className={`grid ${isCollapsed ? 'grid-rows-[0fr]' : 'grid-rows-[1fr]'}`}
                >
                  <div className="overflow-hidden">
                    <div
                      style={{ borderTop: '1px solid var(--pd-hairline)' }}
                      className="divide-y divide-[var(--pd-hairline)]"
                    >
                      {grp.items.map(renderJobRow)}
                    </div>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      ) : (
        <Card radius="xl" padding="none" className="overflow-hidden">
          <div className="divide-y divide-[var(--pd-hairline)]">
            {visibleJobs.map(renderJobRow)}
          </div>
        </Card>
      )}
      </div>

      <ConfirmModal
        open={confirmAction !== null}
        onClose={() => setConfirmAction(null)}
        onConfirm={() => {
          const action = confirmAction;
          setConfirmAction(null);
          if (action === 'clear_done') clearDoneMut.mutate();
          else if (action === 'clear_failed') clearFailedMut.mutate();
          else if (action === 'approve_suspect') approveAllSuspectMut.mutate();
        }}
        title={
          confirmAction === 'clear_done'
            ? `Clear ${counts.done} completed ${counts.done === 1 ? 'download' : 'downloads'}?`
            : confirmAction === 'clear_failed'
              ? `Clear ${counts.failed} failed ${counts.failed === 1 ? 'download' : 'downloads'}?`
              : `Approve ${counts.suspect} suspect ${counts.suspect === 1 ? 'file' : 'files'}?`
        }
        description={
          confirmAction === 'clear_done'
            ? 'This removes completed entries from the Downloads list. Your imported audio files stay untouched in your library.'
            : confirmAction === 'clear_failed'
              ? 'This removes failed download entries from the queue so you can start fresh.'
              : 'These files failed spectral verification and may be upsampled or transcoded. Approving will import them into your library anyway.'
        }
        confirmLabel={
          confirmAction === 'clear_done'
            ? 'Clear Done'
            : confirmAction === 'clear_failed'
              ? 'Clear Failed'
              : `Approve (${counts.suspect})`
        }
        danger={confirmAction === 'clear_failed'}
      />
    </div>
  );
}
