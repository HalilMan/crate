import { useMemo, useState } from 'react';
import { create } from 'zustand';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowsClockwise,
  CircleNotch,
  Clock,
  DownloadSimple,
  MagnifyingGlass,
  SlidersHorizontal,
  Warning,
  X,
} from '@phosphor-icons/react';
import { api } from '../api/client';
import type { DownloadJob, SoulseekCandidate } from '../api/types';

interface PickerState {
  job: DownloadJob | null;
  openPicker: (job: DownloadJob) => void;
  closePicker: () => void;
}

export const useCandidatePickerStore = create<PickerState>((set) => ({
  job: null,
  openPicker: (job) => set({ job }),
  closePicker: () => set({ job: null }),
}));

function fmtBytes(n: number): string {
  if (!n || n <= 0) return '—';
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / 1024).toFixed(0)} KB`;
}

function fmtSpeed(bps: number): string {
  if (!bps || bps <= 0) return '0 KB/S';
  if (bps >= 1024 * 1024) return `${(bps / (1024 * 1024)).toFixed(1)} MB/S`;
  return `${(bps / 1024).toFixed(0)} KB/S`;
}

function fmtSec(s?: number | null): string {
  if (!s || s <= 0) return '—';
  return `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, '0')}`;
}

export function sanitizeSoulseekQuery(q: string): string {
  return q
    .replace(/[\(\[][^)\]]*[\)\]]/g, ' ')
    .replace(/['’`"“”]/g, '')
    .replace(/[,?!;:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildBroaderQueryChips(job: DownloadJob): string[] {
  const artistClean = sanitizeSoulseekQuery(job.target_artist);
  const trackClean = sanitizeSoulseekQuery(job.target_track);
  const albumClean = sanitizeSoulseekQuery(job.target_album);
  const artistWords = artistClean.split(' ').filter(Boolean);
  const chips: string[] = [];

  if (artistClean && trackClean && !artistClean.toLowerCase().includes('soulseek direct')) {
    chips.push(`${artistClean} ${trackClean}`);
  }
  if (trackClean) chips.push(trackClean);
  if (artistWords.length >= 2 && trackClean) {
    const lastMeaningful = [...artistWords]
      .reverse()
      .find((w) => w.length >= 4 && !['feat', 'with', 'the', 'and'].includes(w.toLowerCase()));
    if (lastMeaningful) chips.push(`${lastMeaningful} ${trackClean}`);
  }
  if (albumClean && albumClean.toLowerCase() !== trackClean.toLowerCase()) {
    chips.push(albumClean);
  }
  return Array.from(new Set(chips));
}

function CandidatePickerContent({
  job,
  closePicker,
}: {
  job: DownloadJob;
  closePicker: () => void;
}) {
  const qc = useQueryClient();

  const defaultQuery = sanitizeSoulseekQuery(
    job.target_artist.toLowerCase() === 'soulseek direct'
      ? job.target_track
      : `${job.target_artist} ${job.target_track}`,
  );
  const [input, setInput] = useState(defaultQuery);
  const [activeQuery, setActiveQuery] = useState('');
  const [refreshNonce, setRefreshNonce] = useState(0);

  const { data, isFetching, error } = useQuery({
    queryKey: ['download-candidates', job.id, activeQuery, refreshNonce],
    queryFn: () =>
      api.getJobCandidates(job.id, {
        q: activeQuery || undefined,
        refresh: refreshNonce > 0 || !!activeQuery,
      }),
    staleTime: 0,
  });

  const selectMut = useMutation({
    mutationFn: (c: SoulseekCandidate) =>
      api.selectJobCandidate(job.id, {
        username: c.username,
        filename: c.filename,
        size: c.size,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['downloads'] });
      closePicker();
    },
  });

  const broaderChips = useMemo(() => buildBroaderQueryChips(job), [job]);
  const candidates = data?.candidates ?? [];

  const triggerQuery = (q: string) => {
    const clean = sanitizeSoulseekQuery(q) || q.trim();
    setInput(clean);
    setActiveQuery(clean);
    setRefreshNonce((n) => n + 1);
  };

  return (
    <div
      onClick={closePicker}
      className="crate-backdrop-in fixed inset-0 z-[60] flex items-center justify-center overflow-hidden bg-black/80 p-4 sm:p-6 backdrop-blur-sm"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="crate-modal-in flex max-h-full min-h-0 w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-hairline bg-rail shadow-2xl"
      >
        <div className="flex shrink-0 items-start justify-between gap-4 border-b border-hairline px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[12px] uppercase tracking-wider text-accent font-medium">
              <SlidersHorizontal size={14} weight="regular" />
              Pick Soulseek Source
            </div>
            <h3 className="mt-0.5 truncate text-[17px] font-semibold tracking-[-0.02em] text-ink">
              {job.target_track}
            </h3>
            <p className="truncate text-[12px] text-ink-2">
              {job.target_artist} · {job.target_album}
              {job.target_duration_ms
                ? ` · TARGET ${fmtSec(Math.round(job.target_duration_ms / 1000))}`
                : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={closePicker}
            className="crate-press rounded-lg p-1.5 text-ink-2 hover:bg-hover hover:text-ink"
          >
            <X size={16} weight="regular" />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            triggerQuery(input);
          }}
          className="flex shrink-0 flex-wrap items-center gap-2 border-b border-hairline px-5 py-3"
        >
          <div className="relative min-w-[200px] flex-1">
            <MagnifyingGlass
              size={15}
              weight="regular"
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted"
            />
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Edit Soulseek search query..."
              className="h-[34px] w-full rounded-[6px] border border-hairline bg-canvas pl-9 pr-3 text-[13px] text-ink placeholder:text-muted focus:border-accent/50 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={isFetching || input.trim().length < 2}
            className="crate-press inline-flex h-[34px] items-center gap-1.5 rounded-[6px] bg-accent px-3.5 text-[13px] font-medium text-accent-ink hover:bg-accent/90 disabled:opacity-50"
          >
            {isFetching ? (
              <CircleNotch size={15} weight="regular" className="animate-spin" />
            ) : (
              <MagnifyingGlass size={15} weight="regular" />
            )}
            Search
          </button>
          <button
            type="button"
            disabled={isFetching}
            onClick={() => {
              setActiveQuery('');
              setRefreshNonce((n) => n + 1);
            }}
            className="crate-press inline-flex h-[34px] items-center gap-1.5 rounded-[6px] border border-hairline bg-desk px-3 text-[13px] font-medium text-ink hover:border-hairline-strong hover:bg-hover disabled:opacity-50"
            title="Re-run progressive Soulseek search"
          >
            <ArrowsClockwise size={15} weight="regular" className={isFetching ? 'animate-spin' : ''} />
            Refresh
          </button>
        </form>

        <div className="flex shrink-0 items-center justify-between border-b border-hairline px-5 py-2 text-[12px] text-ink-2">
          <span>
            SWARM CEILING:{' '}
            <strong className="text-brass">
              {data?.swarm_ceiling_label ?? (isFetching ? 'SCANNING PEERS…' : '—')}
            </strong>
          </span>
          <span>
            {isFetching
              ? 'PROGRESSIVE SEARCH IN FLIGHT…'
              : `${candidates.length} CANDIDATES${data?.from_cache ? ' (SAVED)' : ''}`}
          </span>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-2">
          {error && (
            <div className="my-2 rounded-xl border border-accent/30 bg-accent/10 p-3 text-[12.5px] text-accent">
              {(error as Error).message}
            </div>
          )}

          {selectMut.error && (
            <div className="my-2 rounded-xl border border-accent/30 bg-accent/10 p-3 text-[12.5px] text-accent">
              {(selectMut.error as Error).message}
            </div>
          )}

          {isFetching && candidates.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-14 text-[13px] text-ink-2">
              <CircleNotch size={20} weight="regular" className="animate-spin text-accent" />
              Hunting Soulseek peers with progressive query relaxation…
            </div>
          ) : candidates.length === 0 ? (
            <div className="space-y-3 py-10 text-center">
              <p className="text-[13.5px] text-ink-2">
                No candidates matched &ldquo;{activeQuery || input}&rdquo;. Soulseek matches ALL words strictly — try dropping extra words or punctuation:
              </p>
              {broaderChips.length > 0 && (
                <div className="flex flex-wrap justify-center gap-2">
                  {broaderChips.map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      onClick={() => triggerQuery(chip)}
                      className="crate-press inline-flex items-center gap-1.5 rounded-lg border border-accent/35 bg-accent/12 px-3 py-1.5 text-[12px] text-accent-ink hover:bg-accent hover:text-accent-ink"
                    >
                      <MagnifyingGlass size={13} weight="regular" />
                      Try &ldquo;{chip}&rdquo;
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="divide-y divide-hairline">
              {candidates.map((c, idx) => {
                const fileBase = c.filename.split(/[\\/]/).pop() ?? c.filename;
                const folderHint = c.directory.split(/[\\/]/).slice(-2).join(' / ');
                const isCurrent =
                  job.chosen_peer === c.username && job.chosen_remote_path === c.filename;

                return (
                  <div
                    key={`${c.username}-${c.filename}-${idx}`}
                    className={`flex flex-wrap items-center gap-3 px-2 py-3 transition-colors duration-150 ${
                      isCurrent ? 'rounded-lg bg-accent/[0.08]' : 'hover:bg-hover/60'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="truncate text-[14px] font-medium text-ink">
                          {fileBase}
                        </p>
                        {c.is_outlier_suspect && (
                          <span className="inline-flex items-center gap-1 rounded border border-amber/35 bg-amber/12 px-1.5 py-0.5 text-[11px] uppercase text-amber font-medium">
                            <Warning size={12} weight="fill" /> Outlier
                          </span>
                        )}
                        {c.peer_on_cooldown && (
                          <span className="inline-flex items-center gap-1 rounded border border-accent/35 bg-accent/12 px-1.5 py-0.5 text-[11px] uppercase text-accent font-medium">
                            <Clock size={12} weight="regular" /> Cooldown
                          </span>
                        )}
                        {c.artist_match === false && (
                          <span className="inline-flex items-center gap-1 rounded border border-amber/35 bg-amber/12 px-1.5 py-0.5 text-[11px] uppercase text-amber font-medium">
                            Artist?
                          </span>
                        )}
                        {c.is_fallback_match && (
                          <span className="rounded bg-desk px-1.5 py-0.5 text-[11px] uppercase text-muted font-medium">
                            Fallback
                          </span>
                        )}
                        {isCurrent && (
                          <span className="rounded bg-accent/20 px-1.5 py-0.5 text-[11px] uppercase text-accent font-medium">
                            Active
                          </span>
                        )}
                      </div>
                      {folderHint && (
                        <p className="truncate font-mono-spec text-[12px] text-muted">
                          {folderHint}
                        </p>
                      )}
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-[12px] text-ink-2">
                        <span className="font-medium text-ink">
                          {c.codec.toUpperCase()}
                          {c.bit_depth ? ` ${c.bit_depth}B` : ''}
                          {c.sample_rate ? `/${(c.sample_rate / 1000).toFixed(1)}K` : ''}
                          {c.bitrate_kbps ? ` ${c.bitrate_kbps}K` : ''}
                        </span>
                        <span>· {fmtSec(c.duration_sec)}</span>
                        {c.duration_diff_sec != null && c.duration_diff_sec > 10 && (
                          <span className="text-amber">(±{c.duration_diff_sec}s)</span>
                        )}
                        <span>· {fmtBytes(c.size)}</span>
                        <span>· {c.username}</span>
                        {c.has_free_slot ? (
                          <span className="text-sage">FREE SLOT</span>
                        ) : (
                          <span className="text-amber">QUEUE {c.queue_length}</span>
                        )}
                        <span className="text-ink">· {fmtSpeed(c.upload_speed_bps)}</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => selectMut.mutate(c)}
                      disabled={selectMut.isPending}
                      className="crate-press inline-flex h-[28px] shrink-0 items-center gap-1.5 rounded-[6px] border border-hairline bg-desk px-2.5 text-[12px] font-medium text-ink-2 hover:border-hairline-strong hover:bg-hover hover:text-ink disabled:opacity-50"
                    >
                      <DownloadSimple size={14} weight="regular" />
                      Grab
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function CandidatePickerModal() {
  const { job, closePicker } = useCandidatePickerStore();
  if (!job) return null;
  return <CandidatePickerContent key={job.id} job={job} closePicker={closePicker} />;
}
