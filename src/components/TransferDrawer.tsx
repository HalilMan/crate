import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FolderOpen,
  Layers,
  Loader2,
  Maximize2,
  Minimize2,
  Pin,
  RotateCcw,
  Search,
  SkipForward,
  SlidersHorizontal,
  Star,
  Trash2,
  X,
} from 'lucide-react';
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
      return <span className="text-[#5ea87a]">IMPORTED</span>;
    case 'awaiting_selection':
      return <span className="text-[#e8482c]">PICK SOURCE</span>;
    case 'verifying':
      return <span className="text-[#d4a853]">FFT CHECK…</span>;
    case 'importing':
      return <span className="text-[#5ea87a]">FILING…</span>;
    case 'downloading':
      return <span className="text-[#f3efe6]">TRANSFERRING</span>;
    case 'searching':
      return <span className="text-[#a8a095]">HUNTING…</span>;
    case 'needs_review':
      return <span className="text-[#d98a36]">SUSPECT · REVIEW</span>;
    case 'failed':
      return <span className="text-[#e8482c]">FAILED</span>;
    default:
      return <span className="text-[#6e675e]">QUEUED</span>;
  }
}

function statusDotCls(status: DownloadJob['status']): string {
  switch (status) {
    case 'completed':
    case 'importing':
      return 'bg-[#5ea87a]';
    case 'downloading':
    case 'awaiting_selection':
    case 'failed':
      return 'bg-[#e8482c]';
    case 'verifying':
      return 'bg-[#d4a853]';
    case 'needs_review':
      return 'bg-[#d98a36]';
    default:
      return 'bg-[#a8a095]';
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

export function TransferDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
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
  const { data: jobs = [] } = useLiveDownloadJobs();

  useEffect(() => {
    if (!open || tapeDeckPinned) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, tapeDeckPinned, onClose]);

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
        subtitle: res.failed.length > 0 ? `${res.failed.length} failed to import` : 'Imported into your Crate library',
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
    for (const j of jobs) {
      if (isActiveJob(j)) active++;
      else if (isNeedsActionJob(j)) needs++;
      else if (j.status === 'completed') done++;
      if (j.status === 'needs_review') suspect++;
    }
    return { all: jobs.length, active, needs, done, suspect };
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
        (acc, it) => acc + (it.status === 'completed' ? 1 : it.progress || 0),
        0,
      );
      entry.avgProgress = entry.items.length > 0 ? sumProg / entry.items.length : 0;
    }
    return Array.from(map.entries());
  }, [visibleJobs, tapeDeckGroupByAlbum]);

  if (!open) return null;

  const bottomOffsetCls = playerOpen ? 'bottom-[86px]' : 'bottom-14 sm:bottom-3';
  const heightCls = tapeDeckExpanded
    ? 'h-[76vh] max-h-[calc(100vh-110px)]'
    : 'h-[42vh] min-h-[280px] max-h-[calc(100vh-120px)]';

  const renderJobRow = (job: DownloadJob) => {
    const report = parseReport(job);
    const active = isActiveJob(job);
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

    if (tapeDeckDensity === 'micro') {
      return (
        <div
          key={job.id}
          className="flex h-8 items-center gap-2 px-3 transition-colors duration-150 hover:bg-[#1b1917]"
        >
          <button
            type="button"
            onClick={() => togglePinJob(job.id)}
            title={isPinned ? 'Unpin row' : 'Pin row to top'}
            className={`crate-press shrink-0 ${isPinned ? 'text-[#d4a853]' : 'text-[#6e675e]/60 hover:text-[#f3efe6]'}`}
          >
            <Star className={`h-3 w-3 ${isPinned ? 'fill-current' : ''}`} />
          </button>

          {spinning ? (
            <Loader2 className="h-3 w-3 shrink-0 animate-spin text-[#e8482c]" />
          ) : (
            <span className={`h-2 w-2 shrink-0 rounded-full ${statusDotCls(job.status)}`} />
          )}

          <p className="min-w-0 flex-1 truncate text-[12.5px] text-[#f3efe6]">
            <span className="font-medium">{job.target_track}</span>{' '}
            <span className="text-[#a8a095]">— {job.target_artist}</span>
          </p>

          <span className="hidden max-w-[120px] truncate font-mono-spec text-[11.5px] text-[#6e675e] md:inline">
            {job.chosen_peer ?? job.status.toUpperCase()}
          </span>

          {job.status === 'downloading' ? (
            <div className="flex w-32 shrink-0 items-center gap-1.5 font-mono-spec text-[11.5px]">
              <div className="h-1 flex-1 overflow-hidden rounded-full bg-[#f3efe6]/[0.08]">
                <div
                  className="h-full rounded-full bg-[#e8482c] transition-all duration-150"
                  style={{ width: `${Math.min(100, Math.max(4, job.progress || 0))}%` }}
                />
              </div>
              <span className="text-[#a8a095]">{formatSpeed(job.speed_bps)}</span>
            </div>
          ) : (
            <span className="shrink-0 font-mono-spec text-[11.5px]">{statusBadge(job.status)}</span>
          )}

          <div className="flex shrink-0 items-center gap-1">
            {job.status !== 'completed' ? (
              <>
                <button
                  type="button"
                  onClick={() => openPicker(job)}
                  title="Pick Source"
                  className="crate-press rounded p-1 text-[#a8a095] hover:bg-[#24211e] hover:text-[#f3efe6]"
                >
                  <SlidersHorizontal className="h-3 w-3" />
                </button>
                {canNextPeer && (
                  <button
                    type="button"
                    onClick={() => nextPeerMut.mutate(job.id)}
                    title="Next Peer"
                    className="crate-press rounded p-1 text-[#a8a095] hover:bg-[#24211e] hover:text-[#f3efe6]"
                  >
                    <SkipForward className="h-3 w-3" />
                  </button>
                )}
                {(job.status === 'failed' || job.status === 'needs_review') && (
                  <button
                    type="button"
                    onClick={() => retryMut.mutate(job.id)}
                    title="Retry"
                    className="crate-press rounded p-1 text-[#a8a095] hover:bg-[#24211e] hover:text-[#f3efe6]"
                  >
                    <RotateCcw className="h-3 w-3" />
                  </button>
                )}
              </>
            ) : (
              <button
                type="button"
                onClick={() => trashRepickMut.mutate(job.id)}
                disabled={trashRepickMut.isPending}
                title="Wrong song? Trash & Pick Another"
                className="crate-press rounded p-1 text-[#d98a36] hover:bg-[#24211e] hover:text-[#e8482c]"
              >
                <FolderOpen className="h-3 w-3" />
              </button>
            )}
            <button
              type="button"
              onClick={() => cancelMut.mutate(job.id)}
              title="Remove / Cancel"
              className="crate-press rounded p-1 text-[#6e675e] hover:bg-[#24211e] hover:text-[#e8482c]"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        </div>
      );
    }

    if (tapeDeckDensity === 'compact') {
      return (
        <div
          key={job.id}
          className="px-4 py-2 transition-colors duration-150 hover:bg-[#1b1917]"
        >
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => togglePinJob(job.id)}
              title={isPinned ? 'Unpin row' : 'Pin row to top'}
              className={`crate-press shrink-0 ${isPinned ? 'text-[#d4a853]' : 'text-[#6e675e]/60 hover:text-[#f3efe6]'}`}
            >
              <Star className={`h-3.5 w-3.5 ${isPinned ? 'fill-current' : ''}`} />
            </button>

            {job.cover_url ? (
              <img
                src={job.cover_url}
                alt={job.target_album}
                className="h-7 w-7 shrink-0 rounded object-cover ring-1 ring-[#f3efe6]/[0.08]"
              />
            ) : (
              <div className="h-7 w-7 shrink-0 rounded bg-[#1b1917] ring-1 ring-[#f3efe6]/[0.08]" />
            )}

            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="min-w-0 flex-1 truncate text-[13.5px] text-[#f3efe6]">
                  <span className="font-medium">{job.target_track}</span>{' '}
                  <span className="text-[#a8a095]">
                    · {job.target_artist}
                    {job.target_album ? ` — ${job.target_album}` : ''}
                  </span>
                </p>

                <div className="flex shrink-0 items-center gap-2">
                  {active && job.status === 'downloading' && (
                    <div className="flex w-28 items-center gap-1.5 font-mono-spec text-[11.5px]">
                      <div className="h-1 flex-1 overflow-hidden rounded-full bg-[#f3efe6]/[0.08]">
                        <div
                          className="h-full rounded-full bg-[#e8482c] transition-all duration-150"
                          style={{ width: `${Math.min(100, Math.max(4, job.progress || 0))}%` }}
                        />
                      </div>
                      <span className="text-[#f3efe6]">{Math.round(job.progress || 0)}%</span>
                    </div>
                  )}

                  {job.status !== 'completed' ? (
                    <>
                      <button
                        type="button"
                        onClick={() => openPicker(job)}
                        className="crate-press inline-flex items-center gap-1 rounded-md border border-[#f3efe6]/[0.08] bg-[#1b1917] px-2 py-0.5 font-mono-spec text-[11.5px] uppercase text-[#f3efe6] hover:bg-[#24211e]"
                      >
                        <SlidersHorizontal className="h-3 w-3" /> Source
                      </button>
                      {canNextPeer && (
                        <button
                          type="button"
                          onClick={() => nextPeerMut.mutate(job.id)}
                          disabled={nextPeerMut.isPending}
                          className="crate-press inline-flex items-center gap-1 rounded-md border border-[#f3efe6]/[0.08] bg-[#1b1917] px-2 py-0.5 font-mono-spec text-[11.5px] uppercase text-[#f3efe6] hover:bg-[#24211e]"
                        >
                          <SkipForward className="h-3 w-3" /> Next
                        </button>
                      )}
                      {(job.status === 'failed' || job.status === 'needs_review') && (
                        <button
                          type="button"
                          onClick={() => retryMut.mutate(job.id)}
                          className="crate-press rounded-md border border-[#f3efe6]/[0.08] bg-[#1b1917] p-1 text-[#a8a095] hover:text-[#f3efe6]"
                          title="Retry"
                        >
                          <RotateCcw className="h-3 w-3" />
                        </button>
                      )}
                      {job.status === 'needs_review' && (
                        <button
                          type="button"
                          onClick={() => approveMut.mutate(job.id)}
                          className="crate-press rounded-md border border-[#d98a36]/35 bg-[#d98a36]/15 px-2 py-0.5 font-mono-spec text-[11.5px] uppercase text-[#d98a36] hover:bg-[#d98a36]/25"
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
                      className="crate-press inline-flex items-center gap-1 rounded-md border border-[#d98a36]/35 bg-[#d98a36]/10 px-2 py-0.5 font-mono-spec text-[11.5px] uppercase text-[#d98a36] hover:bg-[#d98a36]/20"
                      title="Move imported audio to .trash and pick a different Soulseek source"
                    >
                      Wrong song?
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => cancelMut.mutate(job.id)}
                    className="crate-press rounded p-1 text-[#6e675e] hover:bg-[#24211e] hover:text-[#e8482c]"
                    title="Remove / Cancel"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="mt-1 flex flex-wrap items-center gap-2 font-mono-spec text-[11.5px]">
                <span className="inline-flex items-center gap-1 font-medium">
                  {spinning && <Loader2 className="h-3 w-3 animate-spin text-[#e8482c]" />}
                  {job.status === 'completed' && <CheckCircle2 className="h-3 w-3 text-[#5ea87a]" />}
                  {job.status === 'needs_review' && <AlertTriangle className="h-3 w-3 text-[#d98a36]" />}
                  {statusBadge(job.status)}
                </span>
                {job.chosen_peer && <span className="text-[#6e675e]">PEER:{job.chosen_peer}</span>}
                {job.status === 'downloading' && (
                  <span className="text-[#5ea87a]">{formatSpeed(job.speed_bps)}</span>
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
                    className={`crate-press inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] uppercase hover:brightness-125 ${
                      report.verdict === 'Pass'
                        ? 'border-[#5ea87a]/35 bg-[#5ea87a]/10 text-[#5ea87a]'
                        : 'border-[#d98a36]/35 bg-[#d98a36]/10 text-[#d98a36]'
                    }`}
                  >
                    <MasterStampIcon className="h-2.5 w-2.5" />
                    {report.verdict === 'Pass' ? 'CERT' : 'INSPECT'}
                  </button>
                )}
                {job.error_msg && (
                  <span className="min-w-0 truncate text-[#e8482c]/90">{job.error_msg}</span>
                )}
              </div>
            </div>
          </div>
        </div>
      );
    }

    // Detailed mode
    return (
      <div key={job.id} className="px-4 py-3 transition-colors duration-150 hover:bg-[#1b1917]">
        <div className="flex items-start gap-3">
          <button
            type="button"
            onClick={() => togglePinJob(job.id)}
            title={isPinned ? 'Unpin row' : 'Pin row to top'}
            className={`crate-press mt-1 shrink-0 ${isPinned ? 'text-[#d4a853]' : 'text-[#6e675e]/60 hover:text-[#f3efe6]'}`}
          >
            <Star className={`h-3.5 w-3.5 ${isPinned ? 'fill-current' : ''}`} />
          </button>

          {job.cover_url ? (
            <img
              src={job.cover_url}
              alt={job.target_album}
              className="h-10 w-10 shrink-0 rounded-lg object-cover ring-1 ring-[#f3efe6]/[0.08]"
            />
          ) : (
            <div className="h-10 w-10 shrink-0 rounded-lg bg-[#1b1917] ring-1 ring-[#f3efe6]/[0.08]" />
          )}
          <div className="min-w-0 flex-1">
            <p className="truncate text-[14px] font-medium text-[#f3efe6]">{job.target_track}</p>
            <p className="truncate text-[12.5px] text-[#a8a095]">
              {job.target_artist} · {job.target_album}
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-2 font-mono-spec text-[12px]">
              <span className="flex items-center gap-1 font-medium">
                {spinning && <Loader2 className="h-3 w-3 animate-spin text-[#e8482c]" />}
                {job.status === 'completed' && <CheckCircle2 className="h-3 w-3 text-[#5ea87a]" />}
                {job.status === 'needs_review' && (
                  <AlertTriangle className="h-3 w-3 text-[#d98a36]" />
                )}
                {statusBadge(job.status)}
              </span>
              {job.chosen_peer && <span className="text-[#6e675e]">PEER:{job.chosen_peer}</span>}
              {job.status === 'downloading' && (
                <span className="text-[#f3efe6]">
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
                  className={`crate-press inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] uppercase hover:brightness-125 ${
                    report.verdict === 'Pass'
                      ? 'border-[#5ea87a]/35 bg-[#5ea87a]/10 text-[#5ea87a]'
                      : 'border-[#d98a36]/35 bg-[#d98a36]/10 text-[#d98a36]'
                  }`}
                >
                  <MasterStampIcon className="h-3 w-3" />
                  {report.verdict === 'Pass' ? 'CERT' : 'INSPECT'}
                </button>
              )}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {(job.status === 'failed' || job.status === 'needs_review') && (
              <button
                type="button"
                onClick={() => retryMut.mutate(job.id)}
                className="crate-press rounded-lg p-1.5 text-[#a8a095] hover:bg-[#24211e] hover:text-[#f3efe6]"
                title="Retry next candidate"
              >
                <RotateCcw className="h-3.5 w-3.5" />
              </button>
            )}
            {job.status === 'needs_review' && (
              <button
                type="button"
                onClick={() => approveMut.mutate(job.id)}
                className="crate-press rounded-lg border border-[#d98a36]/35 bg-[#d98a36]/15 px-2.5 py-1 font-mono-spec text-[11.5px] uppercase text-[#d98a36] hover:bg-[#d98a36]/25"
                title="Approve & import suspect file anyway"
              >
                Import
              </button>
            )}
            <button
              type="button"
              onClick={() => cancelMut.mutate(job.id)}
              className="crate-press rounded-lg p-1.5 text-[#6e675e] hover:bg-[#24211e] hover:text-[#e8482c]"
              title="Remove / Cancel"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {(job.status === 'downloading' || job.progress > 0) && job.status !== 'completed' && (
          <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-[#f3efe6]/[0.08]">
            <div
              className="h-full rounded-full bg-[#e8482c] transition-all duration-150"
              style={{ width: `${Math.min(100, Math.max(0, job.progress))}%` }}
            />
          </div>
        )}

        {job.error_msg && <p className="mt-1.5 text-[12.5px] text-[#e8482c]/90">{job.error_msg}</p>}

        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {job.status !== 'completed' ? (
            <>
              <button
                type="button"
                onClick={() => openPicker(job)}
                className="crate-press inline-flex items-center gap-1 rounded-lg border border-[#f3efe6]/[0.08] bg-[#1b1917] px-2.5 py-1 font-mono-spec text-[12px] uppercase text-[#f3efe6] hover:bg-[#24211e]"
              >
                <SlidersHorizontal className="h-3 w-3" />
                Pick Source
              </button>
              {canNextPeer && (
                <button
                  type="button"
                  onClick={() => nextPeerMut.mutate(job.id)}
                  disabled={nextPeerMut.isPending}
                  className="crate-press inline-flex items-center gap-1 rounded-lg border border-[#f3efe6]/[0.08] bg-[#1b1917] px-2.5 py-1 font-mono-spec text-[12px] uppercase text-[#f3efe6] hover:bg-[#24211e] disabled:opacity-50"
                >
                  <SkipForward className="h-3 w-3" />
                  Next Peer
                </button>
              )}
            </>
          ) : (
            <button
              type="button"
              onClick={() => trashRepickMut.mutate(job.id)}
              disabled={trashRepickMut.isPending}
              className="crate-press inline-flex items-center gap-1.5 rounded-lg border border-[#d98a36]/35 bg-[#d98a36]/10 px-2.5 py-1 font-mono-spec text-[12px] uppercase text-[#d98a36] hover:bg-[#d98a36]/20"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              Wrong song? Trash &amp; Pick Another
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div
      onClick={tapeDeckPinned ? undefined : onClose}
      className={
        tapeDeckPinned
          ? `pointer-events-none fixed inset-x-0 ${bottomOffsetCls} z-40 px-4 sm:px-6`
          : 'crate-backdrop-in fixed inset-0 z-50 flex items-end justify-center bg-black/55 p-3 sm:p-5 backdrop-blur-[2px]'
      }
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`crate-modal-in pointer-events-auto mx-auto flex w-full max-w-[1440px] flex-col overflow-hidden rounded-2xl border border-[#f3efe6]/[0.12] bg-[#151412]/98 shadow-2xl backdrop-blur-xl ${heightCls}`}
      >
        {/* Top Console Header + Controls */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-b border-[#f3efe6]/[0.08] px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-2">
              <TransferTapeIcon className="h-4 w-4 text-[#e8482c]" />
              <h2 className="text-[14.5px] font-semibold tracking-tight text-[#f3efe6]">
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
                { value: 'needs_action', label: 'Needs Action', badge: counts.needs },
                { value: 'done', label: 'Done', badge: counts.done },
              ]}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6e675e]" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter track, artist, peer…"
                className="w-44 rounded-lg border border-[#f3efe6]/[0.08] bg-[#0e0d0c] py-1 pl-8 pr-2.5 text-[12.5px] text-[#f3efe6] placeholder:text-[#6e675e] focus:border-[#e8482c]/50 focus:outline-none sm:w-52"
              />
            </div>

            <button
              type="button"
              onClick={() => setTapeDeckFollowActive(!tapeDeckFollowActive)}
              className={`crate-press rounded-lg border px-2.5 py-1 font-mono-spec text-[11.5px] uppercase ${
                tapeDeckFollowActive
                  ? 'border-[#e8482c]/40 bg-[#e8482c]/12 text-[#f3efe6]'
                  : 'border-[#f3efe6]/[0.08] bg-[#1b1917] text-[#a8a095]'
              }`}
              title="Keep active downloads pinned above completed jobs"
            >
              Follow Active
            </button>

            <button
              type="button"
              onClick={() => setTapeDeckGroupByAlbum(!tapeDeckGroupByAlbum)}
              className={`crate-press inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 font-mono-spec text-[11.5px] uppercase ${
                tapeDeckGroupByAlbum
                  ? 'border-[#e8482c]/40 bg-[#e8482c]/12 text-[#f3efe6]'
                  : 'border-[#f3efe6]/[0.08] bg-[#1b1917] text-[#a8a095]'
              }`}
              title="Group transfers under album headers"
            >
              <Layers className="h-3 w-3" /> Group
            </button>

            <SegmentedControl<TapeDeckDensity>
              size="sm"
              value={tapeDeckDensity}
              onChange={setTapeDeckDensity}
              options={[
                { value: 'micro', label: 'Micro' },
                { value: 'compact', label: 'Compact' },
                { value: 'detailed', label: 'Detailed' },
              ]}
            />

            <div className="flex items-center gap-1 border-l border-[#f3efe6]/[0.08] pl-2">
              {counts.suspect > 0 && (
                <button
                  type="button"
                  onClick={() => approveAllSuspectMut.mutate()}
                  disabled={approveAllSuspectMut.isPending}
                  className="crate-press inline-flex items-center gap-1 rounded-lg bg-[#5ea87a]/15 border border-[#5ea87a]/35 px-2 py-1 font-mono-spec text-[11.5px] uppercase text-[#5ea87a] hover:bg-[#5ea87a]/25 disabled:opacity-50"
                >
                  {approveAllSuspectMut.isPending ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-3 w-3" />
                  )}
                  Approve All Suspect ({counts.suspect})
                </button>
              )}
              {counts.needs > 0 && (
                <button
                  type="button"
                  onClick={() => retryFailedMut.mutate()}
                  disabled={retryFailedMut.isPending}
                  className="crate-press rounded-lg border border-[#f3efe6]/[0.08] bg-[#1b1917] px-2 py-1 font-mono-spec text-[11.5px] uppercase text-[#f3efe6] hover:bg-[#24211e]"
                >
                  Retry Failed
                </button>
              )}
              {counts.done > 0 && (
                <button
                  type="button"
                  onClick={() => clearDoneMut.mutate()}
                  className="crate-press rounded-lg px-2 py-1 font-mono-spec text-[11.5px] uppercase text-[#a8a095] hover:bg-[#24211e] hover:text-[#f3efe6]"
                >
                  Clear Done
                </button>
              )}
              <button
                type="button"
                onClick={() => clearFailedMut.mutate()}
                className="crate-press rounded-lg px-2 py-1 font-mono-spec text-[11.5px] uppercase text-[#a8a095] hover:bg-[#24211e] hover:text-[#e8482c]"
              >
                Clear Failed
              </button>
              <button
                type="button"
                onClick={() => setTapeDeckPinned(!tapeDeckPinned)}
                title={tapeDeckPinned ? 'Unpin console (restore backdrop)' : 'Pin console while browsing'}
                className={`crate-press rounded-lg p-1.5 ${
                  tapeDeckPinned
                    ? 'bg-[#e8482c]/15 text-[#e8482c]'
                    : 'text-[#a8a095] hover:bg-[#24211e] hover:text-[#f3efe6]'
                }`}
              >
                <Pin className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setTapeDeckExpanded(!tapeDeckExpanded)}
                title={tapeDeckExpanded ? 'Collapse height' : 'Expand height'}
                className="crate-press rounded-lg p-1.5 text-[#a8a095] hover:bg-[#24211e] hover:text-[#f3efe6]"
              >
                {tapeDeckExpanded ? (
                  <Minimize2 className="h-3.5 w-3.5" />
                ) : (
                  <Maximize2 className="h-3.5 w-3.5" />
                )}
              </button>
              <button
                type="button"
                onClick={onClose}
                title="Close Tape Deck"
                className="crate-press rounded-lg p-1.5 text-[#a8a095] hover:bg-[#24211e] hover:text-[#f3efe6]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="min-h-0 flex-1 overflow-y-auto">
          {actionError && (
            <div className="mx-4 mt-3 flex items-center justify-between gap-2 rounded-xl border border-[#d98a36]/30 bg-[#d98a36]/10 px-3 py-2 text-[12.5px] text-[#f3efe6]">
              <span>{actionError}</span>
              <button
                type="button"
                onClick={() => setActionError(null)}
                className="text-[#d98a36] hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {visibleJobs.length === 0 ? (
            <div className="py-14 text-center text-[13.5px] text-[#6e675e]">
              {jobs.length === 0
                ? 'No active or recent transfers yet.'
                : 'No transfers match the active filter or search.'}
            </div>
          ) : groupedJobs ? (
            <div className="divide-y divide-[#f3efe6]/[0.08]">
              {groupedJobs.map(([key, grp]) => {
                const isCollapsed = !!collapsedAlbums[key];
                const pct = Math.round(grp.avgProgress * 100);
                return (
                  <div key={key}>
                    <div className="sticky top-0 z-10 flex flex-wrap items-center gap-3 border-b border-[#f3efe6]/[0.06] bg-[#1b1917]/95 px-4 py-2 text-[12px] backdrop-blur-sm">
                      <button
                        type="button"
                        onClick={() =>
                          setCollapsedAlbums((prev) => ({ ...prev, [key]: !prev[key] }))
                        }
                        className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                      >
                        {isCollapsed ? (
                          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[#6e675e]" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#6e675e]" />
                        )}
                        {grp.coverUrl ? (
                          <img
                            src={grp.coverUrl}
                            alt=""
                            className="h-7 w-7 shrink-0 rounded object-cover"
                          />
                        ) : (
                          <div className="h-7 w-7 shrink-0 rounded border border-[#f3efe6]/[0.08] bg-[#151412]" />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="truncate font-medium text-[#f3efe6]">
                              {grp.album || 'Singles'}
                            </span>
                            <span className="truncate text-[#a8a095]">· {grp.artist}</span>
                          </div>
                          <div className="mt-1 flex items-center gap-2">
                            <div className="h-1 w-28 overflow-hidden rounded-full bg-[#f3efe6]/[0.08]">
                              <div
                                className={`h-full rounded-full transition-all duration-150 ${
                                  grp.completedCount === grp.items.length
                                    ? 'bg-[#5ea87a]'
                                    : 'bg-[#e8482c]'
                                }`}
                                style={{ width: `${Math.max(4, pct)}%` }}
                              />
                            </div>
                            <span className="font-mono-spec text-[11px] text-[#a8a095]">
                              {grp.completedCount}/{grp.items.length}
                            </span>
                            {grp.totalSpeedBps > 0 && (
                              <span className="font-mono-spec text-[11px] text-[#5ea87a]">
                                {formatSpeed(grp.totalSpeedBps)}
                              </span>
                            )}
                            {grp.suspectCount > 0 && (
                              <span className="rounded bg-[#d98a36]/15 px-1.5 py-0.5 font-mono-spec text-[10px] uppercase text-[#d98a36]">
                                {grp.suspectCount} suspect
                              </span>
                            )}
                            {grp.failedCount > 0 && (
                              <span className="rounded bg-[#e8482c]/15 px-1.5 py-0.5 font-mono-spec text-[10px] uppercase text-[#e8482c]">
                                {grp.failedCount} failed
                              </span>
                            )}
                          </div>
                        </div>
                      </button>

                      <div className="flex shrink-0 items-center gap-1.5">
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
                            className="crate-press rounded-lg border border-[#5ea87a]/35 bg-[#5ea87a]/15 px-2 py-1 font-mono-spec text-[11px] uppercase text-[#5ea87a] hover:bg-[#5ea87a]/25"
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
                            className="crate-press rounded-lg border border-[#f3efe6]/[0.08] bg-[#151412] px-2 py-1 font-mono-spec text-[11px] uppercase text-[#f3efe6] hover:bg-[#24211e]"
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
                            className="crate-press rounded-lg px-2 py-1 font-mono-spec text-[11px] uppercase text-[#a8a095] hover:bg-[#24211e] hover:text-[#e8482c]"
                          >
                            Cancel
                          </button>
                        )}
                      </div>
                    </div>
                    {!isCollapsed && (
                      <div className="divide-y divide-[#f3efe6]/[0.06]">
                        {grp.items.map(renderJobRow)}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="divide-y divide-[#f3efe6]/[0.06]">{visibleJobs.map(renderJobRow)}</div>
          )}
        </div>
      </div>
    </div>
  );
}
