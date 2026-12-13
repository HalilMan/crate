import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDownToLine,
  Check,
  Loader2,
  Pause,
  Play,
  QrCode,
  RefreshCw,
  Search,
  Unplug,
} from 'lucide-react';
import { api } from '../api/client';
import type { DownloadJob, ForensicsReport, SoulseekCandidate } from '../api/types';
import { sanitizeSoulseekQuery } from '../components/CandidatePickerModal';
import { HardwareLed, MasterStampIcon } from '../components/icons/CrateIcons';
import { useConnectionStore } from '../state/connection';
import { useOfflineQueueStore } from '../state/offlineQueue';
import { useUiPrefsStore } from '../state/uiPrefs';
import { APP_VERSION, useUpdaterStore } from '../state/updater';
import { hapticMedium, hapticTap } from './mobileNative';
import { MobileSheet } from './MobileSheet';
import { PairingScreen } from './PairingScreen';

export interface MobileCertPayload {
  title: string;
  artist?: string;
  album?: string;
  peerSource?: string | null;
  report: ForensicsReport;
}

export function MobilePickSourceSheet({
  job,
  onClose,
}: {
  job: DownloadJob | null;
  onClose: () => void;
}) {
  if (!job) return null;
  return (
    <MobileSheet
      open={true}
      onClose={onClose}
      title={job.target_track}
      subtitle={`${job.target_artist} · Pick Soulseek Source`}
    >
      <PickSourceBody key={job.id} job={job} onClose={onClose} />
    </MobileSheet>
  );
}

function PickSourceBody({ job, onClose }: { job: DownloadJob; onClose: () => void }) {
  const qc = useQueryClient();
  const defaultQ = sanitizeSoulseekQuery(
    job.target_artist.toLowerCase() === 'soulseek direct'
      ? job.target_track
      : `${job.target_artist} ${job.target_track}`,
  );
  const [input, setInput] = useState(defaultQ);
  const [activeQuery, setActiveQuery] = useState('');
  const [refreshNonce, setRefreshNonce] = useState(0);

  const { data, isFetching } = useQuery({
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
      onClose();
    },
  });

  const candidates = data?.candidates ?? [];

  return (
    <div className="space-y-3">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const cleaned = sanitizeSoulseekQuery(input);
          if (cleaned) {
            hapticTap();
            setActiveQuery(cleaned);
            setRefreshNonce((n) => n + 1);
          }
        }}
        className="flex items-center gap-2"
      >
        <div className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-[#f3efe6]/[0.10] bg-[#0e0d0c] px-3 py-2">
          <Search className="h-4 w-4 shrink-0 text-[#6e675e]" />
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            className="min-w-0 flex-1 bg-transparent text-[13.5px] text-[#f3efe6] focus:outline-none"
          />
        </div>
        <button
          type="submit"
          className="crate-press shrink-0 rounded-xl bg-[#e8482c] px-3.5 py-2 font-mono-spec text-[11.5px] font-medium uppercase text-[#f3efe6]"
        >
          Search
        </button>
      </form>

      {isFetching ? (
        <div className="flex items-center justify-center gap-2 py-8 font-mono-spec text-[12px] text-[#a8a095]">
          <Loader2 className="h-4 w-4 animate-spin text-[#e8482c]" /> Searching Soulseek peers…
        </div>
      ) : candidates.length === 0 ? (
        <p className="py-6 text-center text-[13px] text-[#a8a095]">
          No candidates yet — try editing the query above (strip punctuation or artist).
        </p>
      ) : (
        <div className="space-y-2">
          {candidates.map((c, idx) => (
            <button
              key={`${c.username}-${c.filename}-${idx}`}
              type="button"
              disabled={selectMut.isPending}
              onClick={() => {
                hapticMedium();
                selectMut.mutate(c);
              }}
              className="crate-press flex w-full items-center justify-between gap-3 rounded-2xl border border-[#f3efe6]/[0.08] bg-[#1b1917] p-3 text-left"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13.5px] font-medium text-[#f3efe6]">
                  {c.filename.split(/[/\\]/).pop()}
                </p>
                <p className="truncate font-mono-spec text-[11px] text-[#a8a095]">
                  {c.username} · {c.codec.toUpperCase()}
                  {c.bit_depth ? ` ${c.bit_depth}B` : ''}
                  {c.sample_rate ? `/${Math.round(c.sample_rate / 1000)}K` : ''} ·{' '}
                  {c.has_free_slot ? 'OPEN' : `Q${c.queue_length}`} ·{' '}
                  {c.upload_speed_bps >= 1048576
                    ? `${(c.upload_speed_bps / 1048576).toFixed(1)} MB/S`
                    : `${Math.round(c.upload_speed_bps / 1024)} KB/S`}
                </p>
              </div>
              <span className="shrink-0 rounded-xl bg-[#e8482c] px-3 py-1.5 font-mono-spec text-[11px] font-medium uppercase text-[#f3efe6]">
                Pick
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function MobileCertSheet({
  cert,
  onClose,
}: {
  cert: MobileCertPayload | null;
  onClose: () => void;
}) {
  if (!cert) return null;
  const { report } = cert;
  const bins = report.spectrum_bins_db.length ? report.spectrum_bins_db : [-110];
  const w = 360;
  const h = 150;
  const padL = 32;
  const padB = 20;
  const padT = 10;
  const padR = 8;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const dbToY = (db: number) => padT + (-Math.max(-110, Math.min(0, db)) / 110) * plotH;
  const pts = bins
    .map((db, i) => `${(padL + (i / Math.max(1, bins.length - 1)) * plotW).toFixed(1)},${dbToY(db).toFixed(1)}`)
    .join(' ');
  const cutoffX =
    report.detected_cutoff_hz && report.max_freq_hz > 0
      ? padL + Math.min(1, report.detected_cutoff_hz / report.max_freq_hz) * plotW
      : null;

  return (
    <MobileSheet
      open={true}
      onClose={onClose}
      title={cert.title}
      subtitle="DSP MASTERING CERTIFICATE"
    >
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2 rounded-2xl border border-[#f3efe6]/[0.08] bg-[#1b1917] p-3.5">
          <div>
            <p className="text-[14px] font-medium text-[#f3efe6]">
              {cert.artist ?? '—'} {cert.album ? `· ${cert.album}` : ''}
            </p>
            <p className="font-mono-spec text-[11.5px] uppercase text-[#a8a095]">
              {report.codec.toUpperCase()}
              {report.bit_depth ? ` · ${report.bit_depth}-BIT` : ''}
              {report.sample_rate ? ` / ${(report.sample_rate / 1000).toFixed(1)} KHZ` : ''}
            </p>
          </div>
          <span
            className={`inline-flex items-center gap-1 rounded-xl px-2.5 py-1 font-mono-spec text-[11px] font-medium uppercase ${
              report.verdict === 'Pass'
                ? 'bg-[#5ea87a]/15 text-[#5ea87a]'
                : report.verdict === 'Suspect'
                  ? 'bg-[#d98a36]/15 text-[#d98a36]'
                  : 'bg-[#e8482c]/15 text-[#e8482c]'
            }`}
          >
            <MasterStampIcon className="h-3.5 w-3.5" />
            {report.verdict}
          </span>
        </div>

        <div className="rounded-2xl border border-[#f3efe6]/[0.08] bg-[#0e0d0c] p-2.5">
          <svg viewBox={`0 0 ${w} ${h}`} className="w-full">
            <polyline fill="none" stroke="#d4a853" strokeWidth="1.8" points={pts} />
            {cutoffX !== null && (
              <line
                x1={cutoffX}
                x2={cutoffX}
                y1={padT}
                y2={h - padB}
                stroke="#e8482c"
                strokeDasharray="3 3"
                strokeWidth="1.3"
              />
            )}
          </svg>
        </div>

        <div className="grid grid-cols-2 gap-2.5 font-mono-spec text-[11.5px]">
          <div className="rounded-xl border border-[#f3efe6]/[0.08] bg-[#1b1917] p-3">
            <p className="text-[#6e675e]">CUTOFF FREQ</p>
            <p className="mt-0.5 text-[#f3efe6]">
              {report.detected_cutoff_hz ? `${(report.detected_cutoff_hz / 1000).toFixed(1)} kHz` : 'Full Band'}
            </p>
          </div>
          <div className="rounded-xl border border-[#f3efe6]/[0.08] bg-[#1b1917] p-3">
            <p className="text-[#6e675e]">FLAC MD5 / LSB</p>
            <p className="mt-0.5 text-[#f3efe6]">
              {report.md5_valid === false ? 'MISMATCH' : report.md5_valid ? 'VERIFIED OK' : 'CHECKED'}
            </p>
          </div>
        </div>

        {cert.peerSource && (
          <p className="font-mono-spec text-[11.5px] text-[#6e675e]">
            Peer Source: <span className="text-[#a8a095]">{cert.peerSource}</span>
          </p>
        )}
      </div>
    </MobileSheet>
  );
}

export function MobileSettingsSheet({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const { serverBaseUrl, pcStatus, clearConnection, checkHealth } = useConnectionStore();
  const { grain, setGrain, reduceMotion, setReduceMotion } = useUiPrefsStore();
  const offlineCount = useOfflineQueueStore((s) => s.items.length);
  const {
    androidChecking,
    androidUpdate,
    androidError,
    checkAndroid,
  } = useUpdaterStore();
  const [repairing, setRepairing] = useState(false);

  const isOnline = pcStatus === 'online';
  const { data: slskd } = useQuery({
    queryKey: ['slskd'],
    queryFn: api.getSlskdStatus,
    enabled: open && isOnline,
  });

  const pauseMut = useMutation({
    mutationFn: () => (slskd?.paused_by_user ? api.resumeSlskd() : api.pauseSlskd()),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['slskd'] }),
  });

  const scanMut = useMutation({
    mutationFn: api.triggerLibraryScan,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['library'] }),
  });

  return (
    <MobileSheet
      open={open}
      onClose={() => {
        setRepairing(false);
        onClose();
      }}
      title={repairing ? 'Update Pairing' : 'Companion Settings'}
      subtitle={serverBaseUrl || 'UNPAIRED'}
    >
      {repairing ? (
        <PairingScreen isModal onCancel={() => setRepairing(false)} />
      ) : (
        <div className="space-y-4">
          <div className="rounded-2xl border border-[#f3efe6]/[0.08] bg-[#1b1917] p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <HardwareLed tone={isOnline ? 'online' : 'offline'} />
                <span className="font-mono-spec text-[12px] uppercase text-[#f3efe6]">
                  {isOnline ? 'PC Connected' : 'PC Offline'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  hapticTap();
                  void checkHealth();
                }}
                className="crate-press rounded-lg border border-[#f3efe6]/[0.08] bg-[#151412] px-2.5 py-1 font-mono-spec text-[11px] uppercase text-[#a8a095]"
              >
                Ping
              </button>
            </div>
            <p className="truncate font-mono-spec text-[11.5px] text-[#a8a095]">
              {serverBaseUrl || 'No Caddy URL saved'}
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  hapticTap();
                  setRepairing(true);
                }}
                className="crate-press flex items-center justify-center gap-1.5 rounded-xl bg-[#e8482c] py-2.5 font-mono-spec text-[11.5px] uppercase text-[#f3efe6]"
              >
                <QrCode className="h-3.5 w-3.5" /> Re-Pair / QR
              </button>
              <button
                type="button"
                onClick={() => {
                  hapticTap();
                  void clearConnection();
                  onClose();
                }}
                className="crate-press flex items-center justify-center gap-1.5 rounded-xl border border-[#f3efe6]/[0.08] bg-[#151412] py-2.5 font-mono-spec text-[11.5px] uppercase text-[#a8a095]"
              >
                <Unplug className="h-3.5 w-3.5" /> Disconnect
              </button>
            </div>
          </div>

          {isOnline && (
            <div className="rounded-2xl border border-[#f3efe6]/[0.08] bg-[#1b1917] p-3.5 space-y-2.5">
              <p className="font-mono-spec text-[11.5px] uppercase text-[#a8a095]">
                Desktop Controls
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    hapticTap();
                    pauseMut.mutate();
                  }}
                  className="crate-press flex items-center justify-center gap-1.5 rounded-xl border border-[#f3efe6]/[0.08] bg-[#151412] py-2.5 font-mono-spec text-[11px] uppercase text-[#f3efe6]"
                >
                  {slskd?.paused_by_user ? (
                    <>
                      <Play className="h-3.5 w-3.5 text-[#5ea87a]" /> Resume slskd
                    </>
                  ) : (
                    <>
                      <Pause className="h-3.5 w-3.5 text-[#d98a36]" /> Pause slskd
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    hapticTap();
                    scanMut.mutate();
                  }}
                  className="crate-press flex items-center justify-center gap-1.5 rounded-xl border border-[#f3efe6]/[0.08] bg-[#151412] py-2.5 font-mono-spec text-[11px] uppercase text-[#f3efe6]"
                >
                  <RefreshCw className="h-3.5 w-3.5" /> Scan Disk
                </button>
              </div>
            </div>
          )}

          <div className="rounded-2xl border border-[#f3efe6]/[0.08] bg-[#1b1917] p-3.5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[13.5px] font-medium text-[#f3efe6]">Surface Grain</span>
              <div className="flex gap-1">
                {(['off', 'subtle', 'tactile'] as const).map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setGrain(g)}
                    className={`rounded-lg px-2.5 py-1 font-mono-spec text-[11px] uppercase ${
                      grain === g ? 'bg-[#e8482c] text-[#f3efe6]' : 'bg-[#151412] text-[#a8a095]'
                    }`}
                  >
                    {g}
                  </button>
                ))}
              </div>
            </div>
            <label className="flex items-center justify-between text-[13.5px] font-medium text-[#f3efe6]">
              Reduce Motion
              <input
                type="checkbox"
                checked={reduceMotion}
                onChange={(e) => setReduceMotion(e.target.checked)}
                className="h-4 w-4 accent-[#e8482c]"
              />
            </label>
            <div className="flex items-center justify-between border-t border-[#f3efe6]/[0.08] pt-2.5 font-mono-spec text-[11.5px] text-[#6e675e]">
              <span>OFFLINE QUEUE</span>
              <span className="inline-flex items-center gap-1 text-[#f3efe6]">
                <Check className="h-3.5 w-3.5 text-[#5ea87a]" /> {offlineCount} waiting
              </span>
            </div>
          </div>

          <div className="rounded-2xl border border-[#f3efe6]/[0.08] bg-[#1b1917] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="font-mono-spec text-[11.5px] uppercase text-[#a8a095]">
                  App Version · v{APP_VERSION}
                </p>
                <p className="text-[12px] text-[#6e675e]">
                  {androidUpdate
                    ? `v${androidUpdate.version} available on GitHub`
                    : androidError
                      ? androidError
                      : 'Up to date'}
                </p>
              </div>
              <button
                type="button"
                disabled={androidChecking}
                onClick={() => {
                  hapticTap();
                  void checkAndroid(true);
                }}
                className="crate-press inline-flex items-center gap-1.5 rounded-xl border border-[#f3efe6]/[0.08] bg-[#151412] px-3 py-1.5 font-mono-spec text-[11px] uppercase text-[#f3efe6]"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${androidChecking ? 'animate-spin text-[#e8482c]' : ''}`} />
                Check
              </button>
            </div>
            {androidUpdate && (
              <a
                href={androidUpdate.apkUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => hapticMedium()}
                className="crate-press flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#e8482c] py-2.5 font-mono-spec text-[11.5px] font-medium uppercase text-[#f3efe6]"
              >
                <ArrowDownToLine className="h-3.5 w-3.5" /> Download &amp; Install v{androidUpdate.version}
              </a>
            )}
          </div>
        </div>
      )}
    </MobileSheet>
  );
}
