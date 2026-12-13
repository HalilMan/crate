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
import {
  ACCENT_PRESETS,
  SPEC_FONT_OPTIONS,
  SURFACE_THEMES,
  useUiPrefsStore,
  type SpecFontStyle,
} from '../state/uiPrefs';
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
        <div className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-hairline bg-canvas px-3 py-2">
          <Search className="h-4 w-4 shrink-0 text-muted" />
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            className="min-w-0 flex-1 bg-transparent text-[13.5px] text-ink focus:outline-none"
          />
        </div>
        <button
          type="submit"
          className="crate-press shrink-0 rounded-xl bg-accent px-3.5 py-2 text-[11.5px] font-medium text-accent-ink"
        >
          Search
        </button>
      </form>

      {isFetching ? (
        <div className="flex items-center justify-center gap-2 py-8 text-[12px] text-ink-2">
          <Loader2 className="h-4 w-4 animate-spin text-accent" /> Searching Soulseek peers…
        </div>
      ) : candidates.length === 0 ? (
        <p className="py-6 text-center text-[13px] text-ink-2">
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
              className="crate-press flex w-full items-center justify-between gap-3 rounded-2xl border border-hairline bg-desk p-3 text-left"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13.5px] font-medium text-ink">
                  {c.filename.split(/[/\\]/).pop()}
                </p>
                <p className="truncate font-mono-spec text-[11px] text-ink-2">
                  {c.username} · {c.codec.toUpperCase()}
                  {c.bit_depth ? ` ${c.bit_depth}B` : ''}
                  {c.sample_rate ? `/${Math.round(c.sample_rate / 1000)}K` : ''} ·{' '}
                  {c.has_free_slot ? 'OPEN' : `Q${c.queue_length}`} ·{' '}
                  {c.upload_speed_bps >= 1048576
                    ? `${(c.upload_speed_bps / 1048576).toFixed(1)} MB/S`
                    : `${Math.round(c.upload_speed_bps / 1024)} KB/S`}
                </p>
              </div>
              <span className="shrink-0 rounded-xl bg-accent px-3 py-1.5 font-mono-spec text-[11px] font-medium uppercase text-accent-ink">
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
        <div className="flex items-center justify-between gap-2 rounded-2xl border border-hairline bg-desk p-3.5">
          <div>
            <p className="text-[14px] font-medium text-ink">
              {cert.artist ?? '—'} {cert.album ? `· ${cert.album}` : ''}
            </p>
            <p className="text-[11.5px] uppercase text-ink-2 font-medium">
              {report.codec.toUpperCase()}
              {report.bit_depth ? ` · ${report.bit_depth}-BIT` : ''}
              {report.sample_rate ? ` / ${(report.sample_rate / 1000).toFixed(1)} KHZ` : ''}
            </p>
          </div>
          <span
            className={`inline-flex items-center gap-1 rounded-xl px-2.5 py-1 font-mono-spec text-[11px] font-medium uppercase ${
              report.verdict === 'Pass'
                ? 'bg-sage/15 text-sage'
                : report.verdict === 'Suspect'
                  ? 'bg-amber/15 text-amber'
                  : 'bg-accent/15 text-accent'
            }`}
          >
            <MasterStampIcon className="h-3.5 w-3.5" />
            {report.verdict}
          </span>
        </div>

        <div className="rounded-2xl border border-hairline bg-canvas p-2.5">
          <svg viewBox={`0 0 ${w} ${h}`} className="w-full">
            <polyline fill="none" stroke="var(--crate-brass)" strokeWidth="1.8" points={pts} />
            {cutoffX !== null && (
              <line
                x1={cutoffX}
                x2={cutoffX}
                y1={padT}
                y2={h - padB}
                stroke="var(--crate-accent)"
                strokeDasharray="3 3"
                strokeWidth="1.3"
              />
            )}
          </svg>
        </div>

        <div className="grid grid-cols-2 gap-2.5 font-mono-spec text-[11.5px]">
          <div className="rounded-xl border border-hairline bg-desk p-3">
            <p className="text-muted">CUTOFF FREQ</p>
            <p className="mt-0.5 text-ink">
              {report.detected_cutoff_hz ? `${(report.detected_cutoff_hz / 1000).toFixed(1)} kHz` : 'Full Band'}
            </p>
          </div>
          <div className="rounded-xl border border-hairline bg-desk p-3">
            <p className="text-muted">FLAC MD5 / LSB</p>
            <p className="mt-0.5 text-ink">
              {report.md5_valid === false ? 'MISMATCH' : report.md5_valid ? 'VERIFIED OK' : 'CHECKED'}
            </p>
          </div>
        </div>

        {cert.peerSource && (
          <p className="font-mono-spec text-[11.5px] text-muted">
            Peer Source: <span className="text-ink-2">{cert.peerSource}</span>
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
  const {
    theme,
    setTheme,
    accentColor,
    setAccentColor,
    specFontStyle,
    setSpecFontStyle,
    ambientGlow,
    setAmbientGlow,
    autoCheckUpdates,
    setAutoCheckUpdates,
    grain,
    setGrain,
    reduceMotion,
    setReduceMotion,
    startTour,
    openWhatsNew,
  } = useUiPrefsStore();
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
          <div className="rounded-2xl border border-hairline bg-desk p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <HardwareLed tone={isOnline ? 'online' : 'offline'} />
                <span className="text-[12px] uppercase text-ink font-medium">
                  {isOnline ? 'PC Connected' : 'PC Offline'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  hapticTap();
                  void checkHealth();
                }}
                className="crate-press rounded-lg border border-hairline bg-rail px-2.5 py-1 text-[11px] text-ink-2"
              >
                Ping
              </button>
            </div>
            <p className="truncate font-mono-spec text-[11.5px] text-ink-2">
              {serverBaseUrl || 'No Caddy URL saved'}
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  hapticTap();
                  setRepairing(true);
                }}
                className="crate-press flex items-center justify-center gap-1.5 rounded-xl bg-accent py-2.5 text-[11.5px] text-accent-ink"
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
                className="crate-press flex items-center justify-center gap-1.5 rounded-xl border border-hairline bg-rail py-2.5 text-[11.5px] text-ink-2"
              >
                <Unplug className="h-3.5 w-3.5" /> Disconnect
              </button>
            </div>
          </div>

          {isOnline && (
            <div className="rounded-2xl border border-hairline bg-desk p-3.5 space-y-2.5">
              <p className="text-[11.5px] uppercase text-ink-2 font-medium">
                Desktop Controls
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    hapticTap();
                    pauseMut.mutate();
                  }}
                  className="crate-press flex items-center justify-center gap-1.5 rounded-xl border border-hairline bg-rail py-2.5 text-[11px] text-ink"
                >
                  {slskd?.paused_by_user ? (
                    <>
                      <Play className="h-3.5 w-3.5 text-sage" /> Resume slskd
                    </>
                  ) : (
                    <>
                      <Pause className="h-3.5 w-3.5 text-amber" /> Pause slskd
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    hapticTap();
                    scanMut.mutate();
                  }}
                  className="crate-press flex items-center justify-center gap-1.5 rounded-xl border border-hairline bg-rail py-2.5 text-[11px] text-ink"
                >
                  <RefreshCw className="h-3.5 w-3.5" /> Scan Disk
                </button>
              </div>
            </div>
          )}

          <div className="rounded-2xl border border-hairline bg-desk p-3.5 space-y-3.5">
            <div>
              <span className="text-[13px] font-semibold text-ink">Surface Theme</span>
              <div className="mt-2 grid grid-cols-2 gap-2">
                {SURFACE_THEMES.map((t) => {
                  const active = theme === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        hapticTap();
                        setTheme(t.id);
                      }}
                      className={`crate-press flex items-center gap-2 rounded-xl border px-2.5 py-2 text-left text-[12px] font-medium ${
                        active
                          ? 'border-accent bg-accent/12 text-ink'
                          : 'border-hairline bg-rail text-ink-2'
                      }`}
                    >
                      <span
                        className="h-4 w-4 shrink-0 rounded-md border border-black/20"
                        style={{ backgroundColor: t.canvas }}
                      />
                      <span className="truncate">{t.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <span className="text-[13px] font-semibold text-ink">Accent Swatch</span>
              <div className="mt-2 flex flex-wrap gap-2">
                {ACCENT_PRESETS.map((sw) => {
                  const active = accentColor.toLowerCase() === sw.hex;
                  return (
                    <button
                      key={sw.id}
                      type="button"
                      onClick={() => {
                        hapticTap();
                        setAccentColor(sw.hex);
                      }}
                      className={`crate-press inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-[11.5px] font-medium ${
                        active
                          ? 'border-accent bg-accent/15 text-ink'
                          : 'border-hairline bg-rail text-ink-2'
                      }`}
                    >
                      <span
                        className="h-3 w-3 rounded-full"
                        style={{ backgroundColor: sw.hex }}
                      />
                      {sw.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <span className="text-[13px] font-semibold text-ink">Spec Font Style</span>
              <div className="mt-2 grid grid-cols-3 gap-1.5">
                {SPEC_FONT_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setSpecFontStyle(opt.id as SpecFontStyle)}
                    className={`rounded-xl px-2 py-1.5 text-[11.5px] font-medium ${
                      specFontStyle === opt.id
                        ? 'bg-accent text-accent-ink'
                        : 'bg-rail text-ink-2'
                    }`}
                  >
                    {opt.id === 'soft_tech'
                      ? 'Soft Tech'
                      : opt.id === 'clean_sans'
                        ? 'Clean Sans'
                        : 'Classic Mono'}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between border-t border-hairline pt-2.5">
              <span className="text-[13px] font-medium text-ink">Surface Grain</span>
              <div className="flex gap-1">
                {(['off', 'subtle', 'tactile'] as const).map((g) => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setGrain(g)}
                    className={`rounded-lg px-2.5 py-1 text-[11.5px] font-medium capitalize ${
                      grain === g ? 'bg-accent text-accent-ink' : 'bg-rail text-ink-2'
                    }`}
                  >
                    {g}
                  </button>
                ))}
              </div>
            </div>

            <label className="flex items-center justify-between text-[13px] font-medium text-ink">
              Ambient Cover Glow
              <input
                type="checkbox"
                checked={ambientGlow}
                onChange={(e) => setAmbientGlow(e.target.checked)}
                className="h-4 w-4 accent-[var(--crate-accent)]"
              />
            </label>
            <label className="flex items-center justify-between text-[13px] font-medium text-ink">
              Reduce Motion
              <input
                type="checkbox"
                checked={reduceMotion}
                onChange={(e) => setReduceMotion(e.target.checked)}
                className="h-4 w-4 accent-[var(--crate-accent)]"
              />
            </label>
            <div className="flex items-center justify-between border-t border-hairline pt-2.5 font-mono-spec text-[11.5px] text-muted">
              <span>OFFLINE QUEUE</span>
              <span className="inline-flex items-center gap-1 text-ink">
                <Check className="h-3.5 w-3.5 text-sage" /> {offlineCount} waiting
              </span>
            </div>
          </div>

          <div className="rounded-2xl border border-hairline bg-desk p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-[13px] font-semibold text-ink">
                  Crate Android <span className="font-mono-spec text-brass">v{APP_VERSION}</span>
                </p>
                <p className="text-[12px] text-muted">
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
                className="crate-press inline-flex items-center gap-1.5 rounded-xl border border-hairline bg-rail px-3 py-1.5 text-[12px] font-medium text-ink"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${androidChecking ? 'animate-spin text-accent' : ''}`} />
                Check
              </button>
            </div>
            <label className="flex items-center justify-between border-t border-hairline pt-2.5 text-[13px] font-medium text-ink">
              Auto-check updates on launch
              <input
                type="checkbox"
                checked={autoCheckUpdates}
                onChange={(e) => setAutoCheckUpdates(e.target.checked)}
                className="h-4 w-4 accent-[var(--crate-accent)]"
              />
            </label>
            {androidUpdate && (
              <a
                href={androidUpdate.apkUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => hapticMedium()}
                className="crate-press flex w-full items-center justify-center gap-1.5 rounded-xl bg-accent py-2.5 text-[12.5px] font-medium text-accent-ink"
              >
                <ArrowDownToLine className="h-3.5 w-3.5" /> Download &amp; Install v{androidUpdate.version}
              </a>
            )}
            <div className="grid grid-cols-2 gap-2 border-t border-hairline pt-2.5">
              <button
                type="button"
                onClick={() => {
                  hapticTap();
                  onClose();
                  startTour(0);
                }}
                className="crate-press rounded-xl border border-hairline bg-rail py-2 text-[12px] font-medium text-ink"
              >
                Quick Tour
              </button>
              <button
                type="button"
                onClick={() => {
                  hapticTap();
                  onClose();
                  openWhatsNew();
                }}
                className="crate-press rounded-xl border border-hairline bg-rail py-2 text-[12px] font-medium text-ink"
              >
                What&apos;s New
              </button>
            </div>
          </div>
        </div>
      )}
    </MobileSheet>
  );
}
