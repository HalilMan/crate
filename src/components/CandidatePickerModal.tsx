import { useMemo, useState } from 'react';
import { create } from 'zustand';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Clock,
  Download,
  Loader2,
  RefreshCw,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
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
        className="crate-modal-in flex max-h-full min-h-0 w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[#f3efe6]/[0.10] bg-[#151412] shadow-2xl"
      >
        <div className="flex shrink-0 items-start justify-between gap-4 border-b border-[#f3efe6]/[0.08] px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 font-mono-spec text-[12px] uppercase tracking-wider text-[#e8482c]">
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Pick Soulseek Source
            </div>
            <h3 className="mt-0.5 truncate text-[17px] font-semibold tracking-[-0.02em] text-[#f3efe6]">
              {job.target_track}
            </h3>
            <p className="truncate font-mono-spec text-[12px] text-[#a8a095]">
              {job.target_artist} · {job.target_album}
              {job.target_duration_ms
                ? ` · TARGET ${fmtSec(Math.round(job.target_duration_ms / 1000))}`
                : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={closePicker}
            className="crate-press rounded-lg p-1.5 text-[#a8a095] hover:bg-[#24211e] hover:text-[#f3efe6]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            triggerQuery(input);
          }}
          className="flex shrink-0 flex-wrap items-center gap-2 border-b border-[#f3efe6]/[0.08] px-5 py-3"
        >
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#6e675e]" />
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Edit Soulseek search query..."
              className="w-full rounded-xl border border-[#f3efe6]/[0.08] bg-[#0e0d0c] py-2 pl-9 pr-3 text-[13.5px] text-[#f3efe6] placeholder:text-[#6e675e] focus:border-[#e8482c]/50 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={isFetching || input.trim().length < 2}
            className="crate-press inline-flex items-center gap-1.5 rounded-xl bg-[#e8482c] px-3.5 py-2 font-mono-spec text-[12px] font-medium uppercase text-[#f3efe6] hover:bg-[#d63b20] disabled:opacity-50"
          >
            {isFetching ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Search className="h-3.5 w-3.5" />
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
            className="crate-press inline-flex items-center gap-1 rounded-xl border border-[#f3efe6]/[0.08] bg-[#1b1917] px-3 py-2 font-mono-spec text-[12px] uppercase text-[#f3efe6] hover:bg-[#24211e] disabled:opacity-50"
            title="Re-run progressive Soulseek search"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </form>

        <div className="flex shrink-0 items-center justify-between border-b border-[#f3efe6]/[0.08] px-5 py-2 font-mono-spec text-[12px] text-[#a8a095]">
          <span>
            SWARM CEILING:{' '}
            <strong className="text-[#d4a853]">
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
            <div className="my-2 rounded-xl border border-[#e8482c]/30 bg-[#e8482c]/10 p-3 text-[12.5px] text-[#e8482c]">
              {(error as Error).message}
            </div>
          )}

          {selectMut.error && (
            <div className="my-2 rounded-xl border border-[#e8482c]/30 bg-[#e8482c]/10 p-3 text-[12.5px] text-[#e8482c]">
              {(selectMut.error as Error).message}
            </div>
          )}

          {isFetching && candidates.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-14 text-[13px] text-[#a8a095]">
              <Loader2 className="h-5 w-5 animate-spin text-[#e8482c]" />
              Hunting Soulseek peers with progressive query relaxation…
            </div>
          ) : candidates.length === 0 ? (
            <div className="space-y-3 py-10 text-center">
              <p className="text-[13.5px] text-[#a8a095]">
                No candidates matched &ldquo;{activeQuery || input}&rdquo;. Soulseek matches ALL words strictly — try dropping extra words or punctuation:
              </p>
              {broaderChips.length > 0 && (
                <div className="flex flex-wrap justify-center gap-2">
                  {broaderChips.map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      onClick={() => triggerQuery(chip)}
                      className="crate-press inline-flex items-center gap-1.5 rounded-lg border border-[#e8482c]/35 bg-[#e8482c]/12 px-3 py-1.5 font-mono-spec text-[12px] text-[#f3efe6] hover:bg-[#e8482c] hover:text-[#f3efe6]"
                    >
                      <Search className="h-3 w-3" />
                      Try &ldquo;{chip}&rdquo;
                    </button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className="divide-y divide-[#f3efe6]/[0.08]">
              {candidates.map((c, idx) => {
                const fileBase = c.filename.split(/[\\/]/).pop() ?? c.filename;
                const folderHint = c.directory.split(/[\\/]/).slice(-2).join(' / ');
                const isCurrent =
                  job.chosen_peer === c.username && job.chosen_remote_path === c.filename;

                return (
                  <div
                    key={`${c.username}-${c.filename}-${idx}`}
                    className={`flex flex-wrap items-center gap-3 px-2 py-3 transition-colors duration-150 ${
                      isCurrent ? 'rounded-lg bg-[#e8482c]/[0.08]' : 'hover:bg-[#24211e]/60'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <p className="truncate text-[14px] font-medium text-[#f3efe6]">
                          {fileBase}
                        </p>
                        {c.is_outlier_suspect && (
                          <span className="inline-flex items-center gap-1 rounded border border-[#d98a36]/35 bg-[#d98a36]/12 px-1.5 py-0.5 font-mono-spec text-[11px] uppercase text-[#d98a36]">
                            <AlertTriangle className="h-3 w-3" /> Outlier
                          </span>
                        )}
                        {c.peer_on_cooldown && (
                          <span className="inline-flex items-center gap-1 rounded border border-[#e8482c]/35 bg-[#e8482c]/12 px-1.5 py-0.5 font-mono-spec text-[11px] uppercase text-[#e8482c]">
                            <Clock className="h-3 w-3" /> Cooldown
                          </span>
                        )}
                        {c.artist_match === false && (
                          <span className="inline-flex items-center gap-1 rounded border border-[#d98a36]/35 bg-[#d98a36]/12 px-1.5 py-0.5 font-mono-spec text-[11px] uppercase text-[#d98a36]">
                            Artist?
                          </span>
                        )}
                        {c.is_fallback_match && (
                          <span className="rounded bg-[#1b1917] px-1.5 py-0.5 font-mono-spec text-[11px] uppercase text-[#6e675e]">
                            Fallback
                          </span>
                        )}
                        {isCurrent && (
                          <span className="rounded bg-[#e8482c]/20 px-1.5 py-0.5 font-mono-spec text-[11px] uppercase text-[#e8482c]">
                            Active
                          </span>
                        )}
                      </div>
                      {folderHint && (
                        <p className="truncate font-mono-spec text-[12px] text-[#6e675e]">
                          {folderHint}
                        </p>
                      )}
                      <div className="mt-1 flex flex-wrap items-center gap-2 font-mono-spec text-[12px] text-[#a8a095]">
                        <span className="font-medium text-[#f3efe6]">
                          {c.codec.toUpperCase()}
                          {c.bit_depth ? ` ${c.bit_depth}B` : ''}
                          {c.sample_rate ? `/${(c.sample_rate / 1000).toFixed(1)}K` : ''}
                          {c.bitrate_kbps ? ` ${c.bitrate_kbps}K` : ''}
                        </span>
                        <span>· {fmtSec(c.duration_sec)}</span>
                        {c.duration_diff_sec != null && c.duration_diff_sec > 10 && (
                          <span className="text-[#d98a36]">(±{c.duration_diff_sec}s)</span>
                        )}
                        <span>· {fmtBytes(c.size)}</span>
                        <span>· {c.username}</span>
                        {c.has_free_slot ? (
                          <span className="text-[#5ea87a]">FREE SLOT</span>
                        ) : (
                          <span className="text-[#d98a36]">QUEUE {c.queue_length}</span>
                        )}
                        <span className="text-[#f3efe6]">· {fmtSpeed(c.upload_speed_bps)}</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => selectMut.mutate(c)}
                      disabled={selectMut.isPending}
                      className="crate-press inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-[#e8482c] px-3 py-1.5 font-mono-spec text-[12px] font-medium uppercase text-[#f3efe6] hover:bg-[#d63b20] disabled:opacity-50"
                    >
                      <Download className="h-3.5 w-3.5" />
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
