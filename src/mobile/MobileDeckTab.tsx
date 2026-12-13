import { useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  CloudOff,
  Loader2,
  RefreshCw,
  Search,
  SkipForward,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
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
    onSuccess: () => qc.invalidateQueries({ queryKey: ['downloads'] }),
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
    for (const j of jobs) {
      if (isActiveStatus(j.status)) active++;
      else if (isActionStatus(j.status)) action++;
      else if (j.status === 'completed') done++;
    }
    return { all: jobs.length, active, action, done };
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

  return (
    <div className="space-y-4">
      {/* Offline Queue Block */}
      {offlineItems.length > 0 && (
        <div className="rounded-2xl border border-[#d4a853]/35 bg-[#151412] p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CloudOff className="h-4 w-4 text-[#d4a853]" />
              <span className="font-mono-spec text-[12px] font-medium uppercase text-[#d4a853]">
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
                className="crate-press rounded-xl bg-[#e8482c] px-3 py-1.5 font-mono-spec text-[11px] font-medium uppercase text-[#f3efe6]"
              >
                Push to PC
              </button>
            )}
          </div>
          <div className="space-y-1.5">
            {offlineItems.map((it) => (
              <div
                key={it.id}
                className="flex items-center justify-between gap-2 rounded-xl bg-[#0e0d0c] px-3 py-2"
              >
                <div className="min-w-0">
                  <p className="truncate text-[13px] font-medium text-[#f3efe6]">
                    {it.input.target_track}
                  </p>
                  <p className="truncate text-[11.5px] text-[#a8a095]">
                    {it.input.target_artist} · {it.input.target_album}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    hapticTap();
                    void removeOffline(it.id);
                  }}
                  className="p-1.5 text-[#6e675e]"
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
              className={`crate-press rounded-xl px-3 py-1.5 font-mono-spec text-[11px] uppercase ${
                filter === pill.id
                  ? 'bg-[#e8482c] text-[#f3efe6]'
                  : 'border border-[#f3efe6]/[0.08] bg-[#151412] text-[#a8a095]'
              }`}
            >
              {pill.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-2 rounded-2xl border border-[#f3efe6]/[0.08] bg-[#151412] px-3 py-2">
            <Search className="h-4 w-4 shrink-0 text-[#6e675e]" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter track or peer…"
              className="min-w-0 flex-1 bg-transparent text-[13.5px] text-[#f3efe6] placeholder:text-[#6e675e] focus:outline-none"
            />
          </div>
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

        {isOnline && (counts.action > 0 || counts.done > 0) && (
          <div className="flex gap-2">
            {counts.action > 0 && (
              <button
                type="button"
                onClick={() => {
                  hapticMedium();
                  retryFailedMut.mutate();
                }}
                className="crate-press flex-1 rounded-xl border border-[#f3efe6]/[0.08] bg-[#151412] py-2 font-mono-spec text-[11px] uppercase text-[#f3efe6]"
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
                className="crate-press flex-1 rounded-xl border border-[#f3efe6]/[0.08] bg-[#151412] py-2 font-mono-spec text-[11px] uppercase text-[#a8a095]"
              >
                Clear Done
              </button>
            )}
          </div>
        )}
      </div>

      {/* Transfers List */}
      {!isOnline ? (
        <p className="py-6 text-center font-mono-spec text-[12px] text-[#6e675e]">
          PC OFFLINE — LIVE TRANSFERS APPEAR WHEN PC WAKES
        </p>
      ) : filtered.length === 0 ? (
        <p className="py-8 text-center font-mono-spec text-[12px] text-[#6e675e]">
          NO JOBS IN THIS VIEW
        </p>
      ) : (
        <div className="space-y-2">
          {filtered.map((j) => {
            const pct = Math.round((j.progress || 0) * 100);
            let report: ForensicsReport | null = null;
            if (j.forensics_json) {
              try {
                report = JSON.parse(j.forensics_json) as ForensicsReport;
              } catch {
                report = null;
              }
            }

            if (density === 'micro') {
              return (
                <div
                  key={j.id}
                  className="flex h-10 items-center gap-2 rounded-xl border border-[#f3efe6]/[0.08] bg-[#151412] px-3"
                >
                  <span
                    className={`h-2 w-2 shrink-0 rounded-full ${
                      j.status === 'completed'
                        ? 'bg-[#5ea87a]'
                        : j.status === 'failed' || j.status === 'needs_review'
                          ? 'bg-[#e8482c]'
                          : 'bg-[#d4a853]'
                    }`}
                  />
                  <p className="min-w-0 flex-1 truncate text-[13px] text-[#f3efe6]">
                    {j.target_track} <span className="text-[#6e675e]">— {j.target_artist}</span>
                  </p>
                  <span className="shrink-0 font-mono-spec text-[11px] text-[#a8a095]">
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
                    className="p-1.5 text-[#a8a095]"
                    aria-label="Pick source"
                  >
                    <SlidersHorizontal className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            }

            return (
              <div
                key={j.id}
                className="rounded-2xl border border-[#f3efe6]/[0.08] bg-[#151412] p-3 space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-[14px] font-medium text-[#f3efe6]">
                      {j.target_track}
                    </p>
                    <p className="truncate text-[12px] text-[#a8a095]">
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
                        className="rounded-lg border border-[#d4a853]/35 bg-[#d4a853]/15 px-2 py-0.5 font-mono-spec text-[10.5px] uppercase text-[#d4a853]"
                      >
                        {report.bit_depth ? `${report.bit_depth}B` : report.codec.toUpperCase()} CERT
                      </button>
                    )}
                    <span className="font-mono-spec text-[11px] uppercase text-[#a8a095]">
                      {j.status === 'downloading' ? `${pct}%` : j.status.replace('_', ' ')}
                    </span>
                  </div>
                </div>

                {j.status === 'downloading' && (
                  <div className="flex items-center gap-2">
                    <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#f3efe6]/[0.08]">
                      <div
                        className="h-full rounded-full bg-[#e8482c]"
                        style={{ width: `${Math.max(4, pct)}%` }}
                      />
                    </div>
                    <span className="font-mono-spec text-[11px] text-[#5ea87a]">
                      {formatSpeed(j.speed_bps)}
                    </span>
                  </div>
                )}

                {j.error_msg && (
                  <p className="line-clamp-2 text-[12px] text-[#d98a36]">{j.error_msg}</p>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                  <span className="truncate font-mono-spec text-[11px] text-[#6e675e]">
                    {j.chosen_peer ? `Peer: ${j.chosen_peer}` : 'Auto peer'}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        hapticTap();
                        onOpenPicker(j);
                      }}
                      className="crate-press inline-flex items-center gap-1 rounded-xl border border-[#f3efe6]/[0.08] bg-[#1b1917] px-2.5 py-1.5 font-mono-spec text-[11px] uppercase text-[#f3efe6]"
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
                        className="crate-press inline-flex items-center gap-1 rounded-xl border border-[#f3efe6]/[0.08] bg-[#1b1917] px-2.5 py-1.5 font-mono-spec text-[11px] uppercase text-[#a8a095]"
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
                        className="crate-press inline-flex items-center gap-1 rounded-xl bg-[#e8482c] px-2.5 py-1.5 font-mono-spec text-[11px] uppercase text-[#f3efe6]"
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
                        className="crate-press inline-flex items-center gap-1 rounded-xl bg-[#5ea87a] px-2.5 py-1.5 font-mono-spec text-[11px] uppercase text-[#0e0d0c]"
                      >
                        <CheckCircle2 className="h-3 w-3" /> Keep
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
                        className="crate-press inline-flex items-center gap-1 rounded-xl border border-[#e8482c]/35 bg-[#e8482c]/10 px-2.5 py-1.5 font-mono-spec text-[11px] uppercase text-[#e8482c]"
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
                      className="rounded-xl p-1.5 text-[#6e675e]"
                      aria-label="Remove job"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
