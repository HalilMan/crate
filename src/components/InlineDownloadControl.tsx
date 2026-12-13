import type { ReactNode } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  Check,
  Download,
  Loader2,
  RotateCcw,
  SkipForward,
  SlidersHorizontal,
} from 'lucide-react';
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
          <span className="inline-flex items-center gap-1 font-mono-spec text-[11px] font-medium uppercase text-[#5ea87a]">
            <Check className="h-3.5 w-3.5" /> Owned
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
      <span className="inline-flex items-center gap-1 font-mono-spec text-[11px] font-medium uppercase text-[#5ea87a]">
        <Check className="h-3.5 w-3.5" /> Owned
      </span>
    );
  }

  if (!job && optimisticQueued) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-lg border border-[#f3efe6]/[0.08] bg-[#1b1917] px-2.5 py-1 font-mono-spec text-[11px] uppercase text-[#a8a095]">
        <Loader2 className="h-3 w-3 animate-spin text-[#e8482c]" />
        Queued
      </span>
    );
  }

  if (job?.status === 'queued') {
    return (
      <button
        onClick={() => openPicker(job)}
        className="inline-flex items-center gap-1.5 rounded-lg border border-[#f3efe6]/[0.08] bg-[#1b1917] px-2.5 py-1 font-mono-spec text-[11px] uppercase text-[#a8a095] transition-colors duration-150 hover:border-[#f3efe6]/[0.18] hover:text-[#f3efe6]"
        title="Queued — click to pick Soulseek source manually"
      >
        <Loader2 className="h-3 w-3 animate-spin text-[#e8482c]" />
        Queued
      </button>
    );
  }

  if (job?.status === 'searching') {
    return (
      <div className="flex items-center gap-1">
        <span className="inline-flex items-center gap-1.5 rounded-lg border border-[#f3efe6]/[0.08] bg-[#1b1917] px-2.5 py-1 font-mono-spec text-[11px] uppercase text-[#f3efe6]">
          <Loader2 className="h-3 w-3 animate-spin text-[#e8482c]" />
          Searching
        </span>
        <button
          onClick={() => openPicker(job)}
          className="rounded-lg border border-[#f3efe6]/[0.08] bg-[#1b1917] p-1.5 text-[#a8a095] transition-colors duration-150 hover:border-[#f3efe6]/[0.18] hover:text-[#f3efe6]"
          title="Pick Source"
        >
          <SlidersHorizontal className="h-3 w-3" />
        </button>
      </div>
    );
  }

  if (job?.status === 'downloading') {
    const pct = Math.min(100, Math.max(0, Math.round(job.progress || 0)));
    const speedLabel = job.speed_bps > 0 ? formatSpeed(job.speed_bps) : 'QUEUED';
    return (
      <div className="flex items-center gap-1.5">
        <div
          onClick={() => openPicker(job)}
          className="min-w-[144px] cursor-pointer rounded-lg border border-[#f3efe6]/[0.10] bg-[#1b1917] px-2.5 py-1 transition-colors duration-150 hover:border-[#f3efe6]/[0.20] sm:min-w-[172px]"
          title={`Downloading from ${job.chosen_peer ?? 'peer'} — click to change source`}
        >
          <div className="flex items-center justify-between gap-2 font-mono-spec text-[10.5px]">
            <span className="font-medium text-[#f3efe6]">{pct}%</span>
            <span className="truncate text-[#a8a095]">{speedLabel}</span>
          </div>
          <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-[#f3efe6]/[0.08]">
            <div
              className="h-full rounded-full bg-[#e8482c] transition-all duration-150"
              style={{ width: `${Math.max(4, pct)}%` }}
            />
          </div>
        </div>
        {(job.chosen_peer || job.candidates_json) && (
          <button
            onClick={() => nextPeerMut.mutate(job.id)}
            disabled={nextPeerMut.isPending}
            className="rounded-lg border border-[#f3efe6]/[0.08] bg-[#1b1917] p-1.5 text-[#a8a095] transition-colors duration-150 hover:border-[#f3efe6]/[0.18] hover:text-[#f3efe6] disabled:opacity-40"
            title="Skip current peer and try next fastest source"
          >
            <SkipForward className="h-3 w-3" />
          </button>
        )}
        <button
          onClick={() => openPicker(job)}
          className="rounded-lg border border-[#f3efe6]/[0.08] bg-[#1b1917] p-1.5 text-[#a8a095] transition-colors duration-150 hover:border-[#f3efe6]/[0.18] hover:text-[#f3efe6]"
          title="Pick Source"
        >
          <SlidersHorizontal className="h-3 w-3" />
        </button>
      </div>
    );
  }

  if (job?.status === 'verifying') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-lg border border-[#d4a853]/30 bg-[#d4a853]/10 px-2.5 py-1 font-mono-spec text-[11px] uppercase text-[#d4a853]">
        <Loader2 className="h-3 w-3 animate-spin" />
        FFT Check
      </span>
    );
  }

  if (job?.status === 'importing') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-lg border border-[#5ea87a]/30 bg-[#5ea87a]/10 px-2.5 py-1 font-mono-spec text-[11px] uppercase text-[#5ea87a]">
        <Loader2 className="h-3 w-3 animate-spin" />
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
      <div className="flex items-center gap-1">
        <button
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
          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-mono-spec text-[11px] font-medium uppercase transition-colors duration-150 ${
            isWarn
              ? 'border-[#d98a36]/35 bg-[#d98a36]/12 text-[#d98a36] hover:bg-[#d98a36]/20'
              : 'border-[#e8482c]/35 bg-[#e8482c]/12 text-[#e8482c] hover:bg-[#e8482c]/20'
          }`}
          title={job.error_msg ?? 'Click to inspect certificate or pick source'}
        >
          <SlidersHorizontal className="h-3 w-3" />
          {isWarn ? 'Suspect · Cert' : 'Pick Source'}
        </button>
        {isWarn && (
          <button
            onClick={() => approveMut.mutate(job.id)}
            disabled={approveMut.isPending}
            className="crate-press inline-flex items-center gap-1 rounded-lg border border-[#5ea87a]/35 bg-[#5ea87a]/15 px-2.5 py-1 font-mono-spec text-[11px] font-medium uppercase text-[#5ea87a] hover:bg-[#5ea87a] hover:text-[#0e0d0c] disabled:opacity-40"
            title="Approve & import verified audio into your library"
          >
            <Check className="h-3 w-3" />
            {approveMut.isPending ? 'Importing…' : 'Approve'}
          </button>
        )}
        {job.status === 'failed' && (
          <button
            onClick={() => retryMut.mutate(job.id)}
            disabled={retryMut.isPending}
            className="rounded-lg border border-[#f3efe6]/[0.08] bg-[#1b1917] p-1.5 text-[#a8a095] transition-colors duration-150 hover:border-[#f3efe6]/[0.18] hover:text-[#f3efe6] disabled:opacity-40"
            title="Retry automatic search"
          >
            <RotateCcw className="h-3 w-3" />
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="flex shrink-0 items-center gap-1.5">
      {onChooseSource && (
        <button
          onClick={onChooseSource}
          className="inline-flex items-center gap-1 rounded-lg border border-[#f3efe6]/[0.08] bg-[#1b1917] px-2 py-1 font-mono-spec text-[11px] uppercase text-[#a8a095] transition-colors duration-150 hover:border-[#f3efe6]/[0.18] hover:text-[#f3efe6]"
          title="Choose Soulseek source"
        >
          <SlidersHorizontal className="h-3 w-3" />
          <span className="hidden md:inline">Source</span>
        </button>
      )}
      <button
        onClick={onDownload}
        className="crate-press inline-flex items-center gap-1.5 rounded-lg border border-[#e8482c]/35 bg-[#e8482c]/12 px-3 py-1 font-mono-spec text-[12px] font-medium uppercase text-[#e8482c] hover:bg-[#e8482c] hover:text-[#f3efe6]"
      >
        <Download className="h-3.5 w-3.5" />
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
  onGrabMissing,
}: {
  complete: boolean;
  ownedTracks: number;
  totalTracks: number;
  albumJobs: DownloadJob[];
  optimisticQueued?: boolean;
  missingCount?: number;
  variant?: 'card' | 'header';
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
      <span className="inline-flex items-center gap-1.5 font-mono-spec text-[11px] uppercase text-[#a8a095]">
        <Loader2 className="h-3.5 w-3.5 animate-spin text-[#e8482c]" />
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
        onClick={() => setDrawerOpen(true)}
        className={`group flex flex-col gap-1 text-left ${
          variant === 'header'
            ? 'mt-4 w-56 rounded-xl border border-[#f3efe6]/[0.08] bg-[#1b1917] px-3 py-2'
            : 'w-full'
        }`}
        title="View active transfers"
      >
        <div className="flex items-center justify-between gap-2 font-mono-spec text-[11px]">
          <span className="font-medium text-[#f3efe6]">
            {avgPct}% · {activeJobs.length} ACTIVE
          </span>
          <span className="text-[#a8a095]">
            {totalSpeed > 0 ? formatSpeed(totalSpeed) : 'HUNTING'}
          </span>
        </div>
        <div className="h-1 w-full overflow-hidden rounded-full bg-[#f3efe6]/[0.08]">
          <div
            className="h-full rounded-full bg-[#e8482c] transition-all duration-150"
            style={{ width: `${Math.max(5, avgPct)}%` }}
          />
        </div>
      </button>
    );
  }

  if (verifyingJobs.length > 0) {
    return (
      <button
        onClick={() => setDrawerOpen(true)}
        className={`inline-flex items-center gap-1.5 font-mono-spec text-[11px] uppercase text-[#d4a853] ${
          variant === 'header'
            ? 'mt-4 rounded-xl border border-[#d4a853]/30 bg-[#1b1917] px-3.5 py-2'
            : ''
        }`}
      >
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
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
        onClick={() => setDrawerOpen(true)}
        className={`inline-flex items-center gap-1.5 font-mono-spec text-[11px] uppercase text-[#a8a095] hover:text-[#f3efe6] ${
          variant === 'header'
            ? 'mt-4 rounded-xl border border-[#f3efe6]/[0.08] bg-[#1b1917] px-3.5 py-2'
            : ''
        }`}
      >
        <Loader2 className="h-3.5 w-3.5 animate-spin text-[#e8482c]" />
        {label}
      </button>
    );
  }

  if (complete) {
    return (
      <span className="inline-flex items-center gap-1 font-mono-spec text-[11px] font-medium uppercase text-[#5ea87a]">
        <Check className="h-3.5 w-3.5" />
        {variant === 'header' ? 'Complete in Archive' : 'Complete'}
      </span>
    );
  }

  if (failedOrAwait.length > 0 && variant === 'card') {
    return (
      <div className="flex w-full items-center justify-between gap-2">
        <button
          onClick={() => openPicker(failedOrAwait[0]!)}
          className="inline-flex items-center gap-1 rounded-lg border border-[#e8482c]/35 bg-[#e8482c]/12 px-2 py-1 font-mono-spec text-[10.5px] uppercase text-[#e8482c] transition-colors duration-150 hover:bg-[#e8482c]/20"
        >
          <SlidersHorizontal className="h-3 w-3" />
          Source ({failedOrAwait.length})
        </button>
        <button
          onClick={onGrabMissing}
          className="inline-flex items-center gap-1 rounded-lg border border-[#f3efe6]/[0.08] bg-[#1b1917] px-2 py-1 font-mono-spec text-[10.5px] uppercase text-[#f3efe6] transition-colors duration-150 hover:bg-[#24211e]"
        >
          <Download className="h-3 w-3" /> Retry
        </button>
      </div>
    );
  }

  if (variant === 'header') {
    const count = missingCount ?? Math.max(0, totalTracks - ownedTracks);
    if (count <= 0) return null;
    return (
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button
          onClick={onGrabMissing}
          className="crate-press inline-flex items-center gap-2 rounded-xl bg-[#e8482c] px-4 py-2 font-mono-spec text-[12px] font-medium uppercase tracking-tight text-[#f3efe6] hover:bg-[#d63b20]"
        >
          <Download className="h-3.5 w-3.5" />
          Grab Pack ({count})
        </button>
        {failedOrAwait.length > 0 && (
          <button
            onClick={() => openPicker(failedOrAwait[0]!)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#e8482c]/35 bg-[#1b1917] px-3 py-2 font-mono-spec text-[11px] uppercase text-[#e8482c] transition-colors duration-150 hover:border-[#e8482c]/60"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            Pick Source ({failedOrAwait.length})
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="flex w-full items-center justify-between gap-2">
      <span className="font-mono-spec text-[12px] text-[#a8a095]">
        {ownedTracks > 0
          ? totalTracks > 0
            ? `${ownedTracks}/${totalTracks}`
            : `${ownedTracks} OWNED`
          : totalTracks > 0
            ? `${totalTracks} TRK`
            : 'MISSING'}
      </span>
      <button
        onClick={onGrabMissing}
        className="crate-press inline-flex items-center gap-1.5 rounded-lg border border-[#e8482c]/35 bg-[#e8482c]/12 px-3 py-1 font-mono-spec text-[12px] font-medium uppercase text-[#e8482c] hover:bg-[#e8482c] hover:text-[#f3efe6]"
        title="Hunt missing tracks from single fastest peer"
      >
        <Download className="h-3.5 w-3.5" /> Grab
      </button>
    </div>
  );
}
