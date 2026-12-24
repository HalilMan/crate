import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ArrowCounterClockwise as RotateCcw,
  ArrowsInSimple as Minimize2,
  ArrowsOutSimple as Maximize2,
  CaretDown as ChevronDown,
  CaretRight as ChevronRight,
  CheckCircle as CheckCircle2,
  CircleNotch as Loader2,
  MagnifyingGlass as Search,
  PushPin as Pin,
  SkipForward,
  SlidersHorizontal,
  Stack as Layers,
  Star,
  Warning as AlertTriangle,
  X,
} from '@phosphor-icons/react';
import { api } from '../api/client';
import type { DownloadJob, ForensicsReport } from '../api/types';
import {
  formatSpeed,
  useDownloadsUiStore,
  useLiveDownloadJobs,
} from '../state/downloadsUi';
import { useUiPrefsStore, type TapeDeckDensity } from '../state/uiPrefs';
import { useCandidatePickerStore } from './CandidatePickerModal';
import { MasterStampIcon, TransferTapeIcon } from './icons/CrateIcons';
import { useCertificateModalStore } from './MasteringCertificateModal';
import { usePlayerStore } from './MiniPlayerBar';
import { SegmentedControl } from './SegmentedControl';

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

function statusBadge(status: DownloadJob['status']) {
  switch (status) {
    case 'completed':
      return <span className="text-ok">IMPORTED</span>;
    case 'awaiting_selection':
      return <span className="text-accent">PICK SOURCE</span>;
    case 'verifying':
      return <span className="text-hi">FFT CHECK</span>;
    case 'importing':
      return <span className="text-ok">FILING</span>;
    case 'downloading':
      return <span className="text-ink">TRANSFERRING</span>;
    case 'searching':
      return <span className="text-ink-2">HUNTING</span>;
    case 'needs_review':
      return <span className="text-warn">SUSPECT</span>;
    case 'failed':
      return <span className="text-err">FAILED</span>;
    default:
      return <span className="text-muted">QUEUED</span>;
  }
}

function statusDotCls(status: DownloadJob['status']): string {
  switch (status) {
    case 'completed':
    case 'importing':
      return 'bg-ok';
    case 'downloading':
    case 'awaiting_selection':
      return 'bg-accent';
    case 'failed':
      return 'bg-err';
    case 'verifying':
      return 'bg-hi';
    case 'needs_review':
      return 'bg-warn';
    default:
      return 'bg-muted';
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

export function TransferDrawer({
  open,
  onClose,
  inline = false,
}: {
  open: boolean;
  onClose: () => void;
  inline?: boolean;
}) {
  const qc = useQueryClient();
  const openPicker = useCandidatePickerStore((s) => s.openPicker);
  const openFromReport = useCertificateModalStore((s) => s.openFromReport);
  const playerOpen = usePlayerStore((s) => !!s.current);
  const { pinnedJobIds, togglePinJob, pushToast } = useDownloadsUiStore();
  const {
    tapeDeckDensity,
    setTapeDeckDensity,
    tapeDeckPinned,
    setTapeDeckPinned,
    tapeDeckExpanded,
    setTapeDeckExpanded,
    tapeDeckFollowActive,
    setTapeDeckFollowActive,
    tapeDeckGroupByAlbum,
    setTapeDeckGroupByAlbum,
  } = useUiPrefsStore();

  const [filter, setFilter] = useState<StatusFilter>('all');
  const [search, setSearch] = useState('');
  const [actionError, setActionError] = useState<string | null>(null);
  const [viewMenuOpen, setViewMenuOpen] = useState(false);
  const viewMenuRef = useRef<HTMLDivElement>(null);
  const { data: jobs = [] } = useLiveDownloadJobs();

  useEffect(() => {
    if (!viewMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (viewMenuRef.current && !viewMenuRef.current.contains(e.target as Node)) {
        setViewMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [viewMenuOpen]);

  useEffect(() => {
    if (!open || tapeDeckPinned) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (viewMenuOpen) {
          setViewMenuOpen(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, tapeDeckPinned, viewMenuOpen, onClose]);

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
        title: `Retrying ${res.retried} failed jobs`,
        subtitle: 'Queued with progressive search & failover',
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
        subtitle: 'Pick the correct Soulseek release below',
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

  const [collapsedAlbums, setCollapsedAlbums] = useState<Record<string, boolean>>({});

  const counts = useMemo(() => {
    let active = 0;
    let needs = 0;
    let done = 0;
    let suspect = 0;
    let failed = 0;
    let activePctSum = 0;
    let downloadingCount = 0;
    for (const j of jobs) {
      if (isActiveJob(j)) {
        active++;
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
    const aggregatePct = downloadingCount > 0 ? activePctSum / downloadingCount : 0;
    return { all: jobs.length, active, needs, done, suspect, failed, aggregatePct, downloadingCount };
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
      if (tapeDeckFollowActive) {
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
      }
      return (b.updated_at ?? b.created_at) - (a.updated_at ?? a.created_at);
    });
  }, [jobs, filter, search, pinnedJobIds, tapeDeckFollowActive]);

  const groupedJobs = useMemo(() => {
    if (!tapeDeckGroupByAlbum) return null;
    const map = new Map<
      string,
      {
        label: string;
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
          label: `${j.target_album || 'Singles'} — ${j.target_artist}`,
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
        (acc, it) => acc + (it.status === 'completed' ? 1 : (it.progress || 0) / 100),
        0,
      );
      entry.avgProgress = entry.items.length > 0 ? sumProg / entry.items.length : 0;
    }
    return Array.from(map.entries());
  }, [visibleJobs, tapeDeckGroupByAlbum]);

  if (!open && !inline) return null;

  const bottomOffsetCls = playerOpen ? 'bottom-14' : 'bottom-0';
  const heightCls = tapeDeckExpanded ? 'max-h-[70vh]' : 'max-h-[42vh]';
  const rowBtnCls =
    'crate-press inline-flex h-6 items-center gap-1 rounded-[4px] border border-hairline bg-desk px-2 text-[11px] font-medium text-ink-2 hover:border-hairline-strong hover:bg-hover hover:text-ink disabled:opacity-50';

  const renderJobRow = (job: DownloadJob) => {
    const report = parseReport(job);
    const spinning =
      job.status === 'downloading' ||
      job.status === 'searching' ||
      job.status === 'verifying' ||
      job.status === 'importing';
    const isPinned = !!pinnedJobIds[job.id];
    const canNextPeer =
      !!(job.chosen_peer || job.candidates_json) &&
      (job.status === 'downloading' ||
        job.status === 'queued' ||
        job.status === 'failed' ||
        job.status === 'needs_review');

    if (tapeDeckDensity === 'compact') {
      return (
        <div
          key={job.id}
          className="flex min-h-[36px] items-center gap-2.5 px-4 py-1.5 transition-colors duration-140 hover:bg-desk"
        >
          {/* Pin */}
          <button
            type="button"
            onClick={() => togglePinJob(job.id)}
            title={isPinned ? 'Unpin row' : 'Pin row to top'}
            className={`crate-press flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] ${
              isPinned ? 'text-hi' : 'text-muted/60 hover:text-ink'
            }`}
          >
            <Star weight="regular" className={`h-3 w-3 ${isPinned ? 'fill-current' : ''}`} />
          </button>

          {/* Status / Cover */}
          <div className="relative flex h-6 w-6 shrink-0 items-center justify-center">
            {job.cover_url ? (
              <img
                src={job.cover_url}
                alt=""
                className="h-6 w-6 rounded-[4px] object-cover ring-1 ring-hairline"
              />
            ) : (
              <div className="flex h-6 w-6 items-center justify-center rounded-[4px] border border-hairline bg-canvas">
                {spinning ? (
                  <Loader2 weight="regular" className="h-3 w-3 animate-spin text-accent" />
                ) : (
                  <span className={`h-1.5 w-1.5 rounded-full ${statusDotCls(job.status)}`} />
                )}
              </div>
            )}
          </div>

          {/* Track — Artist */}
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] text-ink">
              <span className="font-medium">{job.target_track}</span>{' '}
              <span className="text-ink-2">— {job.target_artist}</span>
            </p>
            {job.error_msg && (
              <p className="selectable truncate text-[11px] text-err">{job.error_msg}</p>
            )}
          </div>

          {/* Peer */}
          <span className="selectable hidden w-28 shrink-0 truncate font-mono-spec text-[11px] text-muted md:inline">
            {job.chosen_peer ?? '—'}
          </span>

          {/* Progress / Status */}
          <div className="flex w-36 shrink-0 items-center justify-end gap-2 font-mono-spec text-[11px]">
            {job.status === 'downloading' ? (
              <>
                <div className="h-[3px] flex-1 overflow-hidden rounded-[2px] bg-hairline">
                  <div
                    className="h-full bg-accent transition-[width] duration-150"
                    style={{ width: `${Math.min(100, Math.max(4, job.progress || 0))}%` }}
                  />
                </div>
                <span className="w-14 text-right text-ok">{formatSpeed(job.speed_bps)}</span>
              </>
            ) : (
              <span className="inline-flex items-center gap-1.5 font-medium">
                {spinning && <Loader2 weight="regular" className="h-3 w-3 animate-spin text-accent" />}
                {job.status === 'completed' && <CheckCircle2 weight="regular" className="h-3 w-3 text-ok" />}
                {job.status === 'needs_review' && (
                  <AlertTriangle weight="regular" className="h-3 w-3 text-warn" />
                )}
                {statusBadge(job.status)}
              </span>
            )}
          </div>

          {/* Cert stamp if present */}
          {report && (
            <button
              type="button"
              onClick={() =>
                openFromReport({
                  title: job.target_track,
                  artist: job.target_artist,
                  album: job.target_album,
                  peerSource: job.chosen_peer,
                  report,
                })
              }
              className={`crate-press inline-flex h-6 shrink-0 items-center gap-1 rounded-[4px] border px-1.5 font-mono-spec text-[10.5px] uppercase hover:brightness-110 ${
                report.verdict === 'Pass'
                  ? 'border-ok/35 bg-ok/10 text-ok'
                  : 'border-warn/35 bg-warn/10 text-warn'
              }`}
            >
              <MasterStampIcon className="h-2.5 w-2.5" />
              {report.verdict === 'Pass' ? 'Cert' : 'FFT'}
            </button>
          )}

          {/* Row Actions (strict 24px height) */}
          <div className="flex shrink-0 items-center gap-1">
            {job.status !== 'completed' ? (
              <>
                <button
                  type="button"
                  onClick={() => openPicker(job)}
                  className={rowBtnCls}
                  title="Pick Soulseek source"
                >
                  <SlidersHorizontal weight="regular" className="h-3 w-3" />
                  <span className="hidden sm:inline">Source</span>
                </button>
                {canNextPeer && (
                  <button
                    type="button"
                    onClick={() => nextPeerMut.mutate(job.id)}
                    disabled={nextPeerMut.isPending}
                    className={rowBtnCls}
                    title="Switch to next peer"
                  >
                    <SkipForward weight="regular" className="h-3 w-3" />
                    <span className="hidden lg:inline">Next</span>
                  </button>
                )}
                {(job.status === 'failed' || job.status === 'needs_review') && (
                  <button
                    type="button"
                    onClick={() => retryMut.mutate(job.id)}
                    className="crate-press flex h-6 w-6 items-center justify-center rounded-[4px] border border-hairline bg-desk text-ink-2 hover:border-hairline-strong hover:bg-hover hover:text-ink"
                    title="Retry"
                    aria-label="Retry"
                  >
                    <RotateCcw weight="regular" className="h-3 w-3" />
                  </button>
                )}
                {job.status === 'needs_review' && (
                  <button
                    type="button"
                    onClick={() => approveMut.mutate(job.id)}
                    className="crate-press inline-flex h-6 items-center rounded-[4px] border border-warn/40 bg-warn/15 px-2 text-[11px] font-medium text-warn hover:bg-warn/25"
                  >
                    Import
                  </button>
                )}
              </>
            ) : (
              <button
                type="button"
                onClick={() => trashRepickMut.mutate(job.id)}
                disabled={trashRepickMut.isPending}
                className="crate-press inline-flex h-6 items-center gap-1 rounded-[4px] border border-warn/35 bg-warn/10 px-2 text-[11px] font-medium text-warn hover:bg-warn/20 disabled:opacity-50"
                title="Move imported audio to .trash and pick a different Soulseek source"
              >
                <RotateCcw weight="regular" className="h-3 w-3" />
                Repick
              </button>
            )}

            <button
              type="button"
              onClick={() => cancelMut.mutate(job.id)}
              className="crate-press flex h-6 w-6 items-center justify-center rounded-[4px] text-muted hover:bg-hover hover:text-err"
              title="Remove / Cancel"
              aria-label="Remove or cancel"
            >
              <X weight="regular" className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      );
    }

    // Detailed mode (52px+ rows with full metadata & inline progress bar)
    return (
      <div
        key={job.id}
        className="min-h-[52px] px-4 py-2.5 transition-colors duration-140 hover:bg-desk"
      >
        <div className="flex items-start gap-3">
          <button
            type="button"
            onClick={() => togglePinJob(job.id)}
            title={isPinned ? 'Unpin row' : 'Pin row to top'}
            className={`crate-press mt-1 flex h-5 w-5 shrink-0 items-center justify-center rounded-[4px] ${
              isPinned ? 'text-hi' : 'text-muted/60 hover:text-ink'
            }`}
          >
            <Star weight="regular" className={`h-3.5 w-3.5 ${isPinned ? 'fill-current' : ''}`} />
          </button>

          {job.cover_url ? (
            <img
              src={job.cover_url}
              alt={job.target_album}
              className="h-9 w-9 shrink-0 rounded-[4px] object-cover ring-1 ring-hairline"
            />
          ) : (
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[4px] border border-hairline bg-canvas">
              <span className={`h-2 w-2 rounded-full ${statusDotCls(job.status)}`} />
            </div>
          )}

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 flex-1">
                <p className="selectable truncate text-[13.5px] font-medium leading-snug text-ink">
                  {job.target_track}
                </p>
                <p className="truncate text-[12px] text-ink-2">
                  {job.target_artist}
                  {job.target_album ? ` · ${job.target_album}` : ''}
                </p>
              </div>

              <div className="flex shrink-0 items-center gap-1">
                {job.status !== 'completed' ? (
                  <>
                    <button
                      type="button"
                      onClick={() => openPicker(job)}
                      className={rowBtnCls}
                    >
                      <SlidersHorizontal weight="regular" className="h-3 w-3" />
                      Source
                    </button>
                    {canNextPeer && (
                      <button
                        type="button"
                        onClick={() => nextPeerMut.mutate(job.id)}
                        disabled={nextPeerMut.isPending}
                        className={rowBtnCls}
                      >
                        <SkipForward weight="regular" className="h-3 w-3" />
                        Next
                      </button>
                    )}
                    {(job.status === 'failed' || job.status === 'needs_review') && (
                      <button
                        type="button"
                        onClick={() => retryMut.mutate(job.id)}
                        className={rowBtnCls}
                        title="Retry next candidate"
                      >
                        <RotateCcw weight="regular" className="h-3 w-3" />
                        Retry
                      </button>
                    )}
                    {job.status === 'needs_review' && (
                      <button
                        type="button"
                        onClick={() => approveMut.mutate(job.id)}
                        className="crate-press inline-flex h-6 items-center rounded-[4px] border border-warn/40 bg-warn/15 px-2 text-[11px] font-medium text-warn hover:bg-warn/25"
                        title="Approve & import suspect file anyway"
                      >
                        Import
                      </button>
                    )}
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => trashRepickMut.mutate(job.id)}
                    disabled={trashRepickMut.isPending}
                    className="crate-press inline-flex h-6 items-center gap-1 rounded-[4px] border border-warn/35 bg-warn/10 px-2 text-[11px] font-medium text-warn hover:bg-warn/20 disabled:opacity-50"
                    title="Move imported audio to .trash and pick a different Soulseek source"
                  >
                    <RotateCcw weight="regular" className="h-3 w-3" />
                    Repick
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => cancelMut.mutate(job.id)}
                  className="crate-press flex h-6 w-6 items-center justify-center rounded-[4px] text-muted hover:bg-hover hover:text-err"
                  title="Remove / Cancel"
                  aria-label="Remove or cancel"
                >
                  <X weight="regular" className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="mt-1 flex flex-wrap items-center gap-2 font-mono-spec text-[11px]">
              <span className="inline-flex items-center gap-1 font-medium">
                {spinning && <Loader2 weight="regular" className="h-3 w-3 animate-spin text-accent" />}
                {job.status === 'completed' && <CheckCircle2 weight="regular" className="h-3 w-3 text-ok" />}
                {job.status === 'needs_review' && (
                  <AlertTriangle weight="regular" className="h-3 w-3 text-warn" />
                )}
                {statusBadge(job.status)}
              </span>
              {job.chosen_peer && (
                <span className="selectable text-muted">peer:{job.chosen_peer}</span>
              )}
              {job.status === 'downloading' && (
                <span className="text-ok">
                  {Math.round(job.progress || 0)}% · {formatSpeed(job.speed_bps)}
                </span>
              )}
              {report && (
                <button
                  type="button"
                  onClick={() =>
                    openFromReport({
                      title: job.target_track,
                      artist: job.target_artist,
                      album: job.target_album,
                      peerSource: job.chosen_peer,
                      report,
                    })
                  }
                  className={`crate-press inline-flex h-5 items-center gap-1 rounded-[4px] border px-1.5 text-[10.5px] uppercase hover:brightness-110 ${
                    report.verdict === 'Pass'
                      ? 'border-ok/35 bg-ok/10 text-ok'
                      : 'border-warn/35 bg-warn/10 text-warn'
                  }`}
                >
                  <MasterStampIcon className="h-2.5 w-2.5" />
                  {report.verdict === 'Pass' ? 'Cert' : 'Inspect'}
                </button>
              )}
            </div>

            {(job.status === 'downloading' || job.progress > 0) && job.status !== 'completed' && (
              <div className="mt-1.5 h-[2px] w-full overflow-hidden rounded-[2px] bg-hairline">
                <div
                  className="h-full bg-accent transition-[width] duration-150"
                  style={{ width: `${Math.min(100, Math.max(0, job.progress))}%` }}
                />
              </div>
            )}

            {job.error_msg && (
              <p className="selectable mt-1 text-[11.5px] text-err">{job.error_msg}</p>
            )}
          </div>
        </div>
      </div>
    );
  };

  if (inline) {
    return (
      <div
        style={{
          borderRadius: 'var(--r-xl)',
          backgroundColor: 'var(--pd-surface-1)',
          border: '1px solid var(--pd-hairline)',
        }}
        className="relative flex min-h-[calc(100vh-140px)] w-full flex-col overflow-hidden"
      >
        {counts.downloadingCount > 0 && (
          <div className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-hairline">
            <div
              className="h-full bg-accent transition-[width] duration-150"
              style={{ width: `${Math.max(3, counts.aggregatePct)}%` }}
            />
          </div>
        )}

        {/* Single-Row Header */}
        <div className="flex min-h-12 w-full shrink-0 flex-wrap items-center justify-between gap-2 border-b border-hairline px-5 py-2.5">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex shrink-0 items-center gap-2">
              <TransferTapeIcon className="h-4 w-4 text-accent" />
              <h1 className="pd-heading-sm text-ink">Downloads</h1>
            </div>

            <SegmentedControl<StatusFilter>
              size="sm"
              value={filter}
              onChange={setFilter}
              options={[
                { value: 'all', label: 'All', badge: counts.all },
                { value: 'active', label: 'Active', badge: counts.active },
                { value: 'needs_action', label: 'Action', badge: counts.needs },
                { value: 'done', label: 'Done', badge: counts.done },
              ]}
            />
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <div className="relative hidden sm:block">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter downloads…"
                className="h-8 w-44 rounded-[8px] border border-hairline bg-surface-2 pl-8 pr-3 text-[12.5px] text-ink placeholder:text-muted focus:border-accent focus:outline-none"
              />
            </div>

            {counts.needs > 0 && (
              <button
                type="button"
                onClick={() => retryFailedMut.mutate()}
                className="crate-press inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-hairline bg-surface-2 px-3 text-[12px] font-medium text-ink hover:bg-hover"
              >
                <RotateCcw size={13} />
                <span>Retry Failed</span>
              </button>
            )}

            {counts.done > 0 && (
              <button
                type="button"
                onClick={async () => {
                  await api.clearCompletedJobs();
                  qc.invalidateQueries({ queryKey: ['downloads'] });
                }}
                className="crate-press inline-flex h-8 items-center gap-1.5 rounded-[8px] border border-hairline bg-surface-2 px-3 text-[12px] font-medium text-ink-2 hover:bg-hover hover:text-ink"
              >
                <span>Clear Done</span>
              </button>
            )}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-3">
          {visibleJobs.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 text-center">
              <p className="pd-body-md font-medium text-ink-2">No downloads in this view</p>
              <p className="pd-caption mt-1 text-muted">
                Queued tracks and album grabs will appear here with live progress.
              </p>
            </div>
          ) : (
            <div className="divide-y divide-hairline">{visibleJobs.map(renderJobRow)}</div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      onClick={tapeDeckPinned ? undefined : onClose}
      className={
        tapeDeckPinned
          ? `pointer-events-none fixed inset-x-0 ${bottomOffsetCls} z-35`
          : `crate-backdrop-in fixed inset-x-0 top-0 ${bottomOffsetCls} z-50 flex items-end bg-black/45`
      }
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`crate-drawer-in pointer-events-auto relative flex w-full flex-col border-t border-hairline-strong bg-rail ${heightCls}`}
      >
        {/* Top-seam 2px aggregate progress hairline when transferring */}
        {counts.downloadingCount > 0 && (
          <div className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-hairline">
            <div
              className="h-full bg-accent transition-[width] duration-150"
              style={{ width: `${Math.max(3, counts.aggregatePct)}%` }}
            />
          </div>
        )}

        {/* Single-Row 40px Docked Header */}
        <div className="mx-auto flex h-10 w-full max-w-[1440px] shrink-0 items-center justify-between gap-2 border-b border-hairline px-4 lg:px-8">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex shrink-0 items-center gap-1.5">
              <TransferTapeIcon className="h-3.5 w-3.5 text-accent" />
              <h2 className="text-[13px] font-semibold tracking-[-0.01em] text-ink">
                Tape Deck
              </h2>
            </div>

            <SegmentedControl<StatusFilter>
              size="sm"
              value={filter}
              onChange={setFilter}
              options={[
                { value: 'all', label: 'All', badge: counts.all },
                { value: 'active', label: 'Active', badge: counts.active },
                { value: 'needs_action', label: 'Action', badge: counts.needs },
                { value: 'done', label: 'Done', badge: counts.done },
              ]}
            />
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <div className="relative hidden sm:block">
              <Search
                weight="regular"
                className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted"
              />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter track, peer…"
                className="h-7 w-40 rounded-[6px] border border-hairline bg-canvas pl-7 pr-2 text-[12px] text-ink placeholder:text-muted focus:border-accent/60 focus:outline-none"
              />
            </div>

            <div ref={viewMenuRef} className="relative">
              <button
                type="button"
                onClick={() => setViewMenuOpen((o) => !o)}
                aria-expanded={viewMenuOpen}
                aria-haspopup="menu"
                title="Row density, Follow Active, and album grouping"
                className={`crate-press inline-flex h-7 items-center gap-1.5 rounded-[6px] border px-2.5 text-[12px] font-medium ${
                  viewMenuOpen
                    ? 'border-accent/50 bg-accent/12 text-ink'
                    : 'border-hairline bg-desk text-ink-2 hover:border-hairline-strong hover:text-ink'
                }`}
              >
                <SlidersHorizontal weight="regular" className="h-3.5 w-3.5" />
                <span>View</span>
                <ChevronDown
                  weight="regular"
                  className={`h-3 w-3 transition-transform ${viewMenuOpen ? 'rotate-180' : ''}`}
                />
              </button>

              {viewMenuOpen && (
                <div className="absolute bottom-full right-0 z-30 mb-1.5 w-56 rounded-[8px] border border-hairline-strong bg-rail p-2.5 shadow-lg">
                  <div className="space-y-2.5">
                    <div>
                      <p className="mb-1.5 text-[10.5px] font-medium uppercase tracking-wider text-muted">
                        Row Density
                      </p>
                      <SegmentedControl<TapeDeckDensity>
                        size="sm"
                        className="w-full justify-between"
                        value={tapeDeckDensity}
                        onChange={setTapeDeckDensity}
                        options={[
                          { value: 'compact', label: 'Compact' },
                          { value: 'detailed', label: 'Detailed' },
                        ]}
                      />
                    </div>

                    <div className="space-y-1 border-t border-hairline pt-2">
                      <button
                        type="button"
                        onClick={() => setTapeDeckFollowActive(!tapeDeckFollowActive)}
                        className="crate-press flex h-7 w-full items-center justify-between rounded-[6px] px-2 text-[12px] text-ink hover:bg-desk"
                      >
                        <span>Follow Active</span>
                        <span
                          className={`rounded-[4px] px-1.5 py-0.5 font-mono-spec text-[10px] uppercase ${
                            tapeDeckFollowActive
                              ? 'bg-accent/15 text-accent'
                              : 'bg-canvas text-muted'
                          }`}
                        >
                          {tapeDeckFollowActive ? 'On' : 'Off'}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setTapeDeckGroupByAlbum(!tapeDeckGroupByAlbum)}
                        className="crate-press flex h-7 w-full items-center justify-between rounded-[6px] px-2 text-[12px] text-ink hover:bg-desk"
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <Layers weight="regular" className="h-3.5 w-3.5 text-ink-2" />
                          Group by Album
                        </span>
                        <span
                          className={`rounded-[4px] px-1.5 py-0.5 font-mono-spec text-[10px] uppercase ${
                            tapeDeckGroupByAlbum
                              ? 'bg-accent/15 text-accent'
                              : 'bg-canvas text-muted'
                          }`}
                        >
                          {tapeDeckGroupByAlbum ? 'On' : 'Off'}
                        </span>
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="flex items-center gap-1 border-l border-hairline pl-1.5">
              {counts.suspect > 0 && (
                <button
                  type="button"
                  onClick={() => approveAllSuspectMut.mutate()}
                  disabled={approveAllSuspectMut.isPending}
                  className="crate-press inline-flex h-7 items-center gap-1 rounded-[6px] border border-ok/35 bg-ok/15 px-2 text-[11.5px] font-medium text-ok hover:bg-ok/25 disabled:opacity-50"
                >
                  {approveAllSuspectMut.isPending ? (
                    <Loader2 weight="regular" className="h-3 w-3 animate-spin" />
                  ) : (
                    <CheckCircle2 weight="regular" className="h-3 w-3" />
                  )}
                  Approve ({counts.suspect})
                </button>
              )}
              {counts.needs > 0 && (
                <button
                  type="button"
                  onClick={() => retryFailedMut.mutate()}
                  disabled={retryFailedMut.isPending}
                  className="crate-press inline-flex h-7 items-center rounded-[6px] border border-hairline bg-desk px-2 text-[11.5px] font-medium text-ink hover:border-hairline-strong hover:bg-hover disabled:opacity-50"
                >
                  Retry Failed
                </button>
              )}
              {counts.done > 0 && (
                <button
                  type="button"
                  onClick={() => clearDoneMut.mutate()}
                  className="crate-press inline-flex h-7 items-center rounded-[6px] px-2 text-[11.5px] text-ink-2 hover:bg-hover hover:text-ink"
                >
                  Clear Done
                </button>
              )}
              {counts.failed > 0 && (
                <button
                  type="button"
                  onClick={() => clearFailedMut.mutate()}
                  className="crate-press inline-flex h-7 items-center rounded-[6px] px-2 text-[11.5px] text-ink-2 hover:bg-hover hover:text-err"
                >
                  Clear Failed
                </button>
              )}
              <button
                type="button"
                onClick={() => setTapeDeckPinned(!tapeDeckPinned)}
                title={tapeDeckPinned ? 'Unpin console' : 'Pin console while browsing'}
                aria-label={tapeDeckPinned ? 'Unpin console' : 'Pin console'}
                className={`crate-press flex h-7 w-7 items-center justify-center rounded-[6px] ${
                  tapeDeckPinned
                    ? 'bg-accent/15 text-accent'
                    : 'text-ink-2 hover:bg-hover hover:text-ink'
                }`}
              >
                <Pin weight="regular" className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setTapeDeckExpanded(!tapeDeckExpanded)}
                title={tapeDeckExpanded ? 'Collapse height' : 'Expand height'}
                aria-label={tapeDeckExpanded ? 'Collapse height' : 'Expand height'}
                className="crate-press flex h-7 w-7 items-center justify-center rounded-[6px] text-ink-2 hover:bg-hover hover:text-ink"
              >
                {tapeDeckExpanded ? (
                  <Minimize2 weight="regular" className="h-3.5 w-3.5" />
                ) : (
                  <Maximize2 weight="regular" className="h-3.5 w-3.5" />
                )}
              </button>
              <button
                type="button"
                onClick={onClose}
                title="Close Tape Deck (T / Esc)"
                aria-label="Close Tape Deck"
                className="crate-press flex h-7 w-7 items-center justify-center rounded-[6px] text-ink-2 hover:bg-hover hover:text-ink"
              >
                <X weight="regular" className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="mx-auto min-h-0 w-full max-w-[1440px] flex-auto overflow-y-auto">
          {actionError && (
            <div className="mx-4 mt-2.5 flex items-center justify-between gap-2 rounded-[6px] border border-warn/35 bg-warn/10 px-3 py-1.5 text-[12px] text-ink">
              <span className="selectable">{actionError}</span>
              <button
                type="button"
                onClick={() => setActionError(null)}
                className="flex h-5 w-5 items-center justify-center rounded-[4px] text-warn hover:bg-hover"
              >
                <X weight="regular" className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {visibleJobs.length === 0 ? (
            <div className="py-10 text-center text-[13px] text-muted">
              {jobs.length === 0
                ? 'No active or recent transfers.'
                : 'No transfers match the active filter.'}
            </div>
          ) : groupedJobs ? (
            <div className="divide-y divide-hairline">
              {groupedJobs.map(([key, grp]) => {
                const isCollapsed = !!collapsedAlbums[key];
                const pct = Math.round(grp.avgProgress * 100);
                return (
                  <div key={key}>
                    <div className="sticky top-0 z-10 flex flex-wrap items-center gap-3 border-b border-hairline bg-desk px-4 py-1.5 text-[12px]">
                      <button
                        type="button"
                        onClick={() =>
                          setCollapsedAlbums((prev) => ({ ...prev, [key]: !prev[key] }))
                        }
                        className="flex min-w-0 flex-1 items-center gap-2 text-left"
                      >
                        {isCollapsed ? (
                          <ChevronRight weight="regular" className="h-3.5 w-3.5 shrink-0 text-muted" />
                        ) : (
                          <ChevronDown weight="regular" className="h-3.5 w-3.5 shrink-0 text-muted" />
                        )}
                        {grp.coverUrl ? (
                          <img
                            src={grp.coverUrl}
                            alt=""
                            className="h-6 w-6 shrink-0 rounded-[4px] object-cover ring-1 ring-hairline"
                          />
                        ) : (
                          <div className="h-6 w-6 shrink-0 rounded-[4px] border border-hairline bg-rail" />
                        )}
                        <span className="truncate font-medium text-ink">
                          {grp.album || 'Singles'}
                        </span>
                        <span className="truncate text-ink-2">· {grp.artist}</span>
                        <div className="ml-2 hidden items-center gap-2 sm:flex">
                          <div className="h-[3px] w-24 overflow-hidden rounded-[2px] bg-hairline">
                            <div
                              className={`h-full transition-[width] duration-150 ${
                                grp.completedCount === grp.items.length ? 'bg-ok' : 'bg-accent'
                              }`}
                              style={{ width: `${Math.max(4, pct)}%` }}
                            />
                          </div>
                          <span className="font-mono-spec text-[11px] text-ink-2">
                            {grp.completedCount}/{grp.items.length}
                          </span>
                          {grp.totalSpeedBps > 0 && (
                            <span className="font-mono-spec text-[11px] text-ok">
                              {formatSpeed(grp.totalSpeedBps)}
                            </span>
                          )}
                          {grp.suspectCount > 0 && (
                            <span className="rounded-[4px] bg-warn/15 px-1.5 py-0.5 font-mono-spec text-[10px] uppercase text-warn">
                              {grp.suspectCount} suspect
                            </span>
                          )}
                          {grp.failedCount > 0 && (
                            <span className="rounded-[4px] bg-err/15 px-1.5 py-0.5 font-mono-spec text-[10px] uppercase text-err">
                              {grp.failedCount} failed
                            </span>
                          )}
                        </div>
                      </button>

                      <div className="flex shrink-0 items-center gap-1">
                        {grp.suspectIds.length > 0 && (
                          <button
                            type="button"
                            onClick={async () => {
                              await Promise.all(grp.suspectIds.map((id) => api.approveSuspectJob(id)));
                              qc.invalidateQueries({ queryKey: ['downloads'] });
                              qc.invalidateQueries({ queryKey: ['library'] });
                              qc.invalidateQueries({ queryKey: ['missing'] });
                              qc.invalidateQueries({ queryKey: ['audit'] });
                            }}
                            className="crate-press inline-flex h-6 items-center rounded-[4px] border border-ok/35 bg-ok/15 px-2 text-[11px] font-medium text-ok hover:bg-ok/25"
                          >
                            Approve ({grp.suspectIds.length})
                          </button>
                        )}
                        {grp.retryIds.length > 0 && (
                          <button
                            type="button"
                            onClick={async () => {
                              await Promise.all(grp.retryIds.map((id) => api.retryJob(id)));
                              qc.invalidateQueries({ queryKey: ['downloads'] });
                            }}
                            className={rowBtnCls}
                          >
                            Retry ({grp.retryIds.length})
                          </button>
                        )}
                        {grp.cancellableIds.length > 0 && (
                          <button
                            type="button"
                            onClick={async () => {
                              await Promise.all(grp.cancellableIds.map((id) => api.cancelJob(id)));
                              qc.invalidateQueries({ queryKey: ['downloads'] });
                            }}
                            className="crate-press inline-flex h-6 items-center rounded-[4px] px-2 text-[11px] text-ink-2 hover:bg-hover hover:text-err"
                          >
                            Cancel
                          </button>
                        )}
                      </div>
                    </div>
                    {!isCollapsed && (
                      <div className="divide-y divide-hairline">
                        {grp.items.map(renderJobRow)}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="divide-y divide-hairline">{visibleJobs.map(renderJobRow)}</div>
          )}
        </div>
      </div>
    </div>
  );
}
