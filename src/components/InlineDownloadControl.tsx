import type { ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ArrowCounterClockwise,
  Check,
  CircleNotch,
  DownloadSimple,
  SkipForward,
  SlidersHorizontal,
} from '@phosphor-icons/react';
import { api } from '../api/client';
import type { DownloadJob, ForensicsReport } from '../api/types';
import { formatSpeed, useDownloadsUiStore } from '../state/downloadsUi';
import { useCandidatePickerStore } from './CandidatePickerModal';
import { useCertificateModalStore } from './MasteringCertificateModal';
import { QualityBadge } from './QualityBadge';

function parseJobReport(job: DownloadJob): ForensicsReport | null {
  if (!job.forensics_json) return null;
  try {
    return JSON.parse(job.forensics_json) as ForensicsReport;
  } catch {
    return null;
  }
}

export function InlineTrackAction({
  owned = false,
  ownedSlot,
  job,
  optimisticQueued = false,
  idleLabel = 'Grab',
  onDownload,
  onChooseSource,
}: {
  owned?: boolean;
  ownedSlot?: ReactNode;
  job?: DownloadJob;
  optimisticQueued?: boolean;
  idleLabel?: string;
  onDownload: () => void;
  onChooseSource?: () => void;
}) {
  const qc = useQueryClient();
  const openPicker = useCandidatePickerStore((s) => s.openPicker);
  const openFromReport = useCertificateModalStore((s) => s.openFromReport);
  const pushToast = useDownloadsUiStore((s) => s.pushToast);

  const nextPeerMut = useMutation({
    mutationFn: (id: string) => api.selectJobCandidate(id, { next_best: true }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['downloads'] }),
    onError: (err) => {
      pushToast({
        title: 'No next peer saved',
        subtitle: (err as Error).message,
        tone: 'error',
      });
      if (job) openPicker(job);
    },
  });

  const retryMut = useMutation({
    mutationFn: (id: string) => api.retryJob(id),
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
      pushToast({ title: 'Approved & imported', tone: 'success' });
    },
    onError: (err) => {
      pushToast({ title: 'Approval failed', subtitle: (err as Error).message, tone: 'error' });
    },
  });

  const hasActiveJob = job && job.status !== 'completed' && job.status !== 'failed';

  if (owned && !hasActiveJob && !optimisticQueued) {
    return (
      <>
        {ownedSlot ?? (
          <span className="inline-flex h-[24px] items-center gap-1 text-[12px] font-medium text-sage">
            <Check size={14} weight="regular" /> Owned
          </span>
        )}
      </>
    );
  }

  if (job?.status === 'completed') {
    const report = parseJobReport(job);
    if (report) {
      const isHiRes =
        report.verdict === 'Pass' &&
        ((report.bit_depth ?? 16) >= 24 || (report.sample_rate ?? 44100) > 48000);
      return (
        <QualityBadge
          tier={isHiRes ? 'hires_verified' : 'cd_verified'}
          codec={report.codec}
          bitDepth={report.bit_depth}
          sampleRate={report.sample_rate}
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
      );
    }
    return (
      <span className="inline-flex h-[24px] items-center gap-1 text-[12px] font-medium text-sage">
        <Check size={14} weight="regular" /> Owned
      </span>
    );
  }

  if (!job && optimisticQueued) {
    return (
      <span className="inline-flex h-[28px] items-center gap-1.5 rounded-[6px] border border-hairline bg-desk px-2.5 text-[12px] font-medium text-ink-2">
        <CircleNotch size={14} weight="regular" className="animate-spin text-accent" />
        Queued
      </span>
    );
  }

  if (job?.status === 'queued') {
    return (
      <button
        type="button"
        onClick={() => openPicker(job)}
        className="crate-press inline-flex h-[28px] items-center gap-1.5 rounded-[6px] border border-hairline bg-desk px-2.5 text-[12px] font-medium text-ink-2 hover:border-hairline-strong hover:text-ink"
        title="Queued — click to pick Soulseek source manually"
      >
        <CircleNotch size={14} weight="regular" className="animate-spin text-accent" />
        Queued
      </button>
    );
  }

  if (job?.status === 'searching') {
    return (
      <div className="flex items-center gap-1.5">
        <span className="inline-flex h-[28px] items-center gap-1.5 rounded-[6px] border border-hairline bg-desk px-2.5 text-[12px] font-medium text-ink">
          <CircleNotch size={14} weight="regular" className="animate-spin text-accent" />
          Searching
        </span>
        <button
          type="button"
          onClick={() => openPicker(job)}
          className="crate-press flex h-[28px] w-[28px] items-center justify-center rounded-[6px] border border-hairline bg-desk text-ink-2 hover:border-hairline-strong hover:text-ink"
          title="Pick Source"
        >
          <SlidersHorizontal size={14} weight="regular" />
        </button>
      </div>
    );
  }

  if (job?.status === 'downloading') {
    const pct = Math.min(100, Math.max(0, Math.round(job.progress || 0)));
    const speedLabel = job.speed_bps > 0 ? formatSpeed(job.speed_bps) : 'Queued';
    return (
      <div className="flex items-center gap-1.5">
        <div
          onClick={() => openPicker(job)}
          className="min-w-[144px] cursor-pointer rounded-[6px] border border-hairline bg-desk px-2.5 py-1 transition-colors duration-150 hover:border-hairline-strong sm:min-w-[172px]"
          title={`Downloading from ${job.chosen_peer ?? 'peer'} — click to change source`}
        >
          <div className="flex items-center justify-between gap-2 font-mono-spec text-[10.5px]">
            <span className="font-medium text-ink">{pct}%</span>
            <span className="truncate text-ink-2">{speedLabel}</span>
          </div>
          <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-ink/[0.08]">
            <div
              className="h-full rounded-full bg-accent transition-all duration-150"
              style={{ width: `${Math.max(4, pct)}%` }}
            />
          </div>
        </div>
        {(job.chosen_peer || job.candidates_json) && (
          <button
            type="button"
            onClick={() => nextPeerMut.mutate(job.id)}
            disabled={nextPeerMut.isPending}
            className="crate-press flex h-[28px] w-[28px] items-center justify-center rounded-[6px] border border-hairline bg-desk text-ink-2 hover:border-hairline-strong hover:text-ink disabled:opacity-40"
            title="Skip current peer and try next fastest source"
          >
            <SkipForward size={14} weight="regular" />
          </button>
        )}
        <button
          type="button"
          onClick={() => openPicker(job)}
          className="crate-press flex h-[28px] w-[28px] items-center justify-center rounded-[6px] border border-hairline bg-desk text-ink-2 hover:border-hairline-strong hover:text-ink"
          title="Pick Source"
        >
          <SlidersHorizontal size={14} weight="regular" />
        </button>
      </div>
    );
  }

  if (job?.status === 'verifying') {
    return (
      <span className="inline-flex h-[28px] items-center gap-1.5 rounded-[6px] border border-brass/30 bg-brass/10 px-2.5 text-[12px] font-medium text-brass">
        <CircleNotch size={14} weight="regular" className="animate-spin" />
        FFT Check
      </span>
    );
  }

  if (job?.status === 'importing') {
    return (
      <span className="inline-flex h-[28px] items-center gap-1.5 rounded-[6px] border border-sage/30 bg-sage/10 px-2.5 text-[12px] font-medium text-sage">
        <CircleNotch size={14} weight="regular" className="animate-spin" />
        Filing
      </span>
    );
  }

  if (
    job?.status === 'awaiting_selection' ||
    job?.status === 'failed' ||
    job?.status === 'needs_review'
  ) {
    const isWarn = job.status === 'needs_review';
    const report = parseJobReport(job);
    return (
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => {
            if (isWarn && report) {
              openFromReport({
                title: job.target_track,
                artist: job.target_artist,
                album: job.target_album,
                peerSource: job.chosen_peer,
                approveJobId: job.id,
                report,
              });
            } else {
              openPicker(job);
            }
          }}
          className={`crate-press inline-flex h-[28px] items-center gap-1.5 rounded-[6px] border px-2.5 text-[12px] font-medium ${
            isWarn
              ? 'border-amber/35 bg-amber/12 text-amber hover:bg-amber/20'
              : 'border-hairline bg-desk text-ink hover:border-hairline-strong hover:bg-hover'
          }`}
          title={job.error_msg ?? 'Click to inspect certificate or pick source'}
        >
          <SlidersHorizontal size={14} weight="regular" />
          {isWarn ? 'Suspect · Cert' : 'Pick Source'}
        </button>
        {isWarn && (
          <button
            type="button"
            onClick={() => approveMut.mutate(job.id)}
            disabled={approveMut.isPending}
            className="crate-press inline-flex h-[28px] items-center gap-1 rounded-[6px] border border-sage/35 bg-sage/15 px-2.5 text-[12px] font-medium text-sage hover:bg-sage hover:text-canvas disabled:opacity-40"
            title="Approve & import verified audio into your library"
          >
            <Check size={14} weight="regular" />
            {approveMut.isPending ? 'Importing…' : 'Approve'}
          </button>
        )}
        {job.status === 'failed' && (
          <button
            type="button"
            onClick={() => retryMut.mutate(job.id)}
            disabled={retryMut.isPending}
            className="crate-press flex h-[28px] w-[28px] items-center justify-center rounded-[6px] border border-hairline bg-desk text-ink-2 hover:border-hairline-strong hover:text-ink disabled:opacity-40"
            title="Retry automatic search"
          >
            <ArrowCounterClockwise size={14} weight="regular" />
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="flex shrink-0 items-center gap-1.5">
      {onChooseSource && (
        <button
          type="button"
          onClick={onChooseSource}
          className="crate-press inline-flex h-[28px] items-center gap-1 rounded-[6px] border border-hairline bg-transparent px-2 text-[12px] font-medium text-ink-2 hover:border-hairline-strong hover:bg-desk hover:text-ink"
          title="Choose Soulseek source"
        >
          <SlidersHorizontal size={14} weight="regular" />
          <span className="hidden md:inline">Source</span>
        </button>
      )}
      <button
        type="button"
        onClick={onDownload}
        className="crate-press inline-flex h-[28px] items-center gap-1.5 rounded-[6px] border border-hairline bg-desk px-2.5 text-[12px] font-medium text-ink-2 hover:border-hairline-strong hover:bg-hover hover:text-ink"
      >
        <DownloadSimple size={14} weight="regular" />
        {idleLabel}
      </button>
    </div>
  );
}

export function InlineAlbumAction({
  complete,
  ownedTracks,
  totalTracks,
  albumJobs,
  optimisticQueued = false,
  missingCount,
  variant = 'card',
  tone = 'primary',
  hideCount = false,
  onGrabMissing,
}: {
  complete: boolean;
  ownedTracks: number;
  totalTracks: number;
  albumJobs: DownloadJob[];
  optimisticQueued?: boolean;
  missingCount?: number;
  variant?: 'card' | 'header';
  tone?: 'primary' | 'secondary';
  hideCount?: boolean;
  onGrabMissing: () => void;
}) {
  const setDrawerOpen = useDownloadsUiStore((s) => s.setDrawerOpen);
  const openPicker = useCandidatePickerStore((s) => s.openPicker);

  const activeJobs = albumJobs.filter(
    (j) =>
      j.status === 'queued' ||
      j.status === 'searching' ||
      j.status === 'downloading' ||
      j.status === 'verifying' ||
      j.status === 'importing',
  );
  const downloadingJobs = activeJobs.filter((j) => j.status === 'downloading');
  const verifyingJobs = activeJobs.filter(
    (j) => j.status === 'verifying' || j.status === 'importing',
  );
  const searchingJobs = activeJobs.filter((j) => j.status === 'searching');
  const failedOrAwait = albumJobs.filter(
    (j) => j.status === 'failed' || j.status === 'awaiting_selection' || j.status === 'needs_review',
  );

  if (optimisticQueued && activeJobs.length === 0) {
    return (
      <span className="inline-flex h-[28px] items-center gap-1.5 text-[12px] font-medium text-ink-2">
        <CircleNotch size={14} weight="regular" className="animate-spin text-accent" />
        Queuing…
      </span>
    );
  }

  if (downloadingJobs.length > 0) {
    const avgPct = Math.round(
      downloadingJobs.reduce((acc, j) => acc + (j.progress || 0), 0) / downloadingJobs.length,
    );
    const totalSpeed = downloadingJobs.reduce((acc, j) => acc + (j.speed_bps || 0), 0);
    return (
      <button
        type="button"
        onClick={() => setDrawerOpen(true)}
        className={`group flex flex-col gap-1 text-left ${
          variant === 'header'
            ? 'mt-4 w-56 rounded-[6px] border border-hairline bg-desk px-3 py-2'
            : 'w-full'
        }`}
        title="View active transfers"
      >
        <div className="flex items-center justify-between gap-2 font-mono-spec text-[11px]">
          <span className="font-medium text-ink">
            {avgPct}% · {activeJobs.length} active
          </span>
          <span className="text-ink-2">
            {totalSpeed > 0 ? formatSpeed(totalSpeed) : 'Hunting'}
          </span>
        </div>
        <div className="h-1 w-full overflow-hidden rounded-full bg-ink/[0.08]">
          <div
            className="h-full rounded-full bg-accent transition-all duration-150"
            style={{ width: `${Math.max(5, avgPct)}%` }}
          />
        </div>
      </button>
    );
  }

  if (verifyingJobs.length > 0) {
    return (
      <button
        type="button"
        onClick={() => setDrawerOpen(true)}
        className={`crate-press inline-flex items-center gap-1.5 text-[12px] font-medium text-brass ${
          variant === 'header'
            ? 'mt-4 h-[34px] rounded-[6px] border border-brass/30 bg-desk px-3'
            : 'h-[28px]'
        }`}
      >
        <CircleNotch size={14} weight="regular" className="animate-spin" />
        FFT Check ({verifyingJobs.length})
      </button>
    );
  }

  if (activeJobs.length > 0) {
    const label =
      searchingJobs.length > 0
        ? `Hunting (${activeJobs.length})`
        : `Queued (${activeJobs.length})`;
    return (
      <button
        type="button"
        onClick={() => setDrawerOpen(true)}
        className={`crate-press inline-flex items-center gap-1.5 text-[12px] font-medium text-ink-2 hover:text-ink ${
          variant === 'header'
            ? 'mt-4 h-[34px] rounded-[6px] border border-hairline bg-desk px-3'
            : 'h-[28px]'
        }`}
      >
        <CircleNotch size={14} weight="regular" className="animate-spin text-accent" />
        {label}
      </button>
    );
  }

  if (complete) {
    return (
      <span className="inline-flex h-[24px] items-center gap-1 text-[12px] font-medium text-sage">
        <Check size={14} weight="regular" />
        {variant === 'header' ? 'Complete in Archive' : 'Complete'}
      </span>
    );
  }

  if (failedOrAwait.length > 0 && variant === 'card') {
    return (
      <div className="flex w-full items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => openPicker(failedOrAwait[0]!)}
          className="crate-press inline-flex h-[28px] items-center gap-1 rounded-[6px] border border-hairline bg-desk px-2 text-[12px] font-medium text-ink-2 hover:border-hairline-strong hover:text-ink"
        >
          <SlidersHorizontal size={14} weight="regular" />
          Source ({failedOrAwait.length})
        </button>
        <button
          type="button"
          onClick={onGrabMissing}
          className="crate-press inline-flex h-[28px] items-center gap-1 rounded-[6px] border border-hairline bg-desk px-2 text-[12px] font-medium text-ink hover:border-hairline-strong hover:bg-hover"
        >
          <DownloadSimple size={14} weight="regular" /> Retry
        </button>
      </div>
    );
  }

  if (variant === 'header') {
    const count = missingCount ?? Math.max(0, totalTracks - ownedTracks);
    if (count <= 0) return null;
    const grabCls =
      tone === 'secondary'
        ? 'border border-hairline bg-desk text-ink hover:border-hairline-strong hover:bg-hover'
        : 'bg-accent text-accent-ink hover:bg-accent/90';
    return (
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={onGrabMissing}
          className={`crate-press inline-flex h-[34px] items-center gap-1.5 rounded-[6px] px-3.5 text-[13px] font-medium ${grabCls}`}
        >
          <DownloadSimple size={15} weight="regular" />
          Grab Pack ({count})
        </button>
        {failedOrAwait.length > 0 && (
          <button
            type="button"
            onClick={() => openPicker(failedOrAwait[0]!)}
            className="crate-press inline-flex h-[34px] items-center gap-1.5 rounded-[6px] border border-hairline bg-desk px-3 text-[13px] font-medium text-ink-2 hover:border-hairline-strong hover:text-ink"
          >
            <SlidersHorizontal size={15} weight="regular" />
            Pick Source ({failedOrAwait.length})
          </button>
        )}
      </div>
    );
  }

  return (
    <div className={`flex w-full items-center gap-2 ${hideCount ? 'justify-end' : 'justify-between'}`}>
      {!hideCount && (
        <span className="font-mono-spec text-[12px] text-ink-2">
          {ownedTracks > 0
            ? totalTracks > 0
              ? `${ownedTracks}/${totalTracks}`
              : `${ownedTracks} owned`
            : totalTracks > 0
              ? `${totalTracks} trk`
              : 'Missing'}
        </span>
      )}
      <button
        type="button"
        onClick={onGrabMissing}
        className="crate-press inline-flex h-[28px] items-center gap-1.5 rounded-[6px] border border-hairline bg-desk px-2.5 text-[12px] font-medium text-ink-2 hover:border-hairline-strong hover:bg-hover hover:text-ink"
        title="Hunt missing tracks from single fastest peer"
      >
        <DownloadSimple size={14} weight="regular" /> Grab
      </button>
    </div>
  );
}
