import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/client';
import type { DownloadJob, ForensicsReport, SoulseekCandidate } from '../api/types';
import { sanitizeSoulseekQuery } from '../components/CandidatePickerModal';
import { useConnectionStore } from '../state/connection';
import { useOfflineQueueStore } from '../state/offlineQueue';
import { SURFACE_THEMES, useUiPrefsStore } from '../state/uiPrefs';
import { APP_VERSION, useUpdaterStore } from '../state/updater';
import { Badge, Button, Card, Icon, SearchInput, ToggleRow } from '../ui';
import { hapticMedium } from './mobileNative';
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
            setActiveQuery(cleaned);
            setRefreshNonce((n) => n + 1);
          }
        }}
        className="flex items-center gap-2"
      >
        <SearchInput
          size="md"
          value={input}
          onValueChange={setInput}
          className="min-w-0 flex-1"
        />
        <Button type="submit" variant="primary" size="md">
          Search
        </Button>
      </form>

      {isFetching ? (
        <div className="flex items-center justify-center gap-2 py-8 text-[var(--pd-ink-2)]">
          <Icon name="progress_activity" size={20} className="animate-spin text-[var(--pd-accent)]" />
          <span className="pd-body-sm">Searching Soulseek peers…</span>
        </div>
      ) : candidates.length === 0 ? (
        <p className="pd-body-sm py-6 text-center text-[var(--pd-ink-2)]">
          No candidates yet — try editing the query above (strip punctuation or artist).
        </p>
      ) : (
        <div className="space-y-2">
          {candidates.map((c, idx) => (
            <Card
              key={`${c.username}-${c.filename}-${idx}`}
              padding="sm"
              interactive
              onClick={() => {
                if (selectMut.isPending) return;
                hapticMedium();
                selectMut.mutate(c);
              }}
              className="flex w-full items-center justify-between gap-3 text-left"
            >
              <div className="min-w-0 flex-1">
                <p className="pd-body-sm truncate font-medium text-[var(--pd-ink-1)]">
                  {c.filename.split(/[/\\]/).pop()}
                </p>
                <p className="pd-caption pd-tabular truncate text-[var(--pd-ink-2)]">
                  {c.username} · {c.codec.toUpperCase()}
                  {c.bit_depth ? ` ${c.bit_depth}b` : ''}
                  {c.sample_rate ? `/${Math.round(c.sample_rate / 1000)}k` : ''} ·{' '}
                  {c.has_free_slot ? 'Open' : `Q${c.queue_length}`} ·{' '}
                  {c.upload_speed_bps >= 1048576
                    ? `${(c.upload_speed_bps / 1048576).toFixed(1)} MB/s`
                    : `${Math.round(c.upload_speed_bps / 1024)} KB/s`}
                </p>
              </div>
              <Badge tone="accent">Pick</Badge>
            </Card>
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
    .map(
      (db, i) =>
        `${(padL + (i / Math.max(1, bins.length - 1)) * plotW).toFixed(1)},${dbToY(db).toFixed(1)}`,
    )
    .join(' ');
  const cutoffX =
    report.detected_cutoff_hz && report.max_freq_hz > 0
      ? padL + Math.min(1, report.detected_cutoff_hz / report.max_freq_hz) * plotW
      : null;

  return (
    <MobileSheet open={true} onClose={onClose} title={cert.title} subtitle="Mastering Certificate">
      <div className="space-y-4">
        <Card padding="sm" className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="pd-body-md truncate font-medium text-[var(--pd-ink-1)]">
              {cert.artist ?? '—'} {cert.album ? `· ${cert.album}` : ''}
            </p>
            <p className="pd-caption pd-tabular text-[var(--pd-ink-2)]">
              {report.codec.toUpperCase()}
              {report.bit_depth ? ` · ${report.bit_depth}-bit` : ''}
              {report.sample_rate ? ` / ${(report.sample_rate / 1000).toFixed(1)} kHz` : ''}
            </p>
          </div>
          <Badge
            tone={
              report.verdict === 'Pass' ? 'ok' : report.verdict === 'Suspect' ? 'warn' : 'err'
            }
            icon="verified"
          >
            {report.verdict}
          </Badge>
        </Card>

        <div
          style={{
            borderRadius: 'var(--r-lg)',
            border: '1px solid var(--pd-hairline)',
            backgroundColor: 'var(--pd-surface-0)',
          }}
          className="p-2.5"
        >
          <svg viewBox={`0 0 ${w} ${h}`} className="w-full">
            <polyline fill="none" stroke="var(--pd-warn)" strokeWidth="1.8" points={pts} />
            {cutoffX !== null && (
              <line
                x1={cutoffX}
                x2={cutoffX}
                y1={padT}
                y2={h - padB}
                stroke="var(--pd-accent)"
                strokeDasharray="3 3"
                strokeWidth="1.3"
              />
            )}
          </svg>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <Card padding="sm">
            <p className="pd-caption text-[var(--pd-ink-3)]">Cutoff Frequency</p>
            <p className="pd-body-md pd-tabular mt-0.5 font-medium text-[var(--pd-ink-1)]">
              {report.detected_cutoff_hz
                ? `${(report.detected_cutoff_hz / 1000).toFixed(1)} kHz`
                : 'Full Band'}
            </p>
          </Card>
          <Card padding="sm">
            <p className="pd-caption text-[var(--pd-ink-3)]">FLAC MD5 / LSB</p>
            <p className="pd-body-md mt-0.5 font-medium text-[var(--pd-ink-1)]">
              {report.md5_valid === false
                ? 'Mismatch'
                : report.md5_valid
                  ? 'Verified OK'
                  : 'Checked'}
            </p>
          </Card>
        </div>

        {cert.peerSource && (
          <p className="pd-caption text-[var(--pd-ink-3)]">
            Peer Source: <span className="selectable text-[var(--pd-ink-2)]">{cert.peerSource}</span>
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
    dynamicColorMode,
    setDynamicColorMode,
    studioTelemetry,
    setStudioTelemetry,
    autoCheckUpdates,
    setAutoCheckUpdates,
    reduceMotion,
    setReduceMotion,
    startTour,
    openWhatsNew,
  } = useUiPrefsStore();
  const offlineCount = useOfflineQueueStore((s) => s.items.length);
  const { androidChecking, androidUpdate, androidError, checkAndroid } = useUpdaterStore();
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

  const headerSubtitle = repairing
    ? 'Scan QR or enter Caddy URL'
    : serverBaseUrl || (isOnline ? 'Local connection' : 'Not paired');

  return (
    <MobileSheet
      open={open}
      onClose={() => {
        setRepairing(false);
        onClose();
      }}
      title={repairing ? 'Update Pairing' : 'Companion Settings'}
      subtitle={headerSubtitle}
    >
      {repairing ? (
        <PairingScreen isModal onCancel={() => setRepairing(false)} />
      ) : (
        <div className="space-y-4">
          <Card padding="md" className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <Badge tone={isOnline ? 'ok' : 'neutral'} icon={isOnline ? 'wifi' : 'cloud_off'}>
                {isOnline ? 'PC Connected' : 'PC Offline'}
              </Badge>
              <Button variant="secondary" size="sm" onClick={() => void checkHealth()}>
                Ping
              </Button>
            </div>
            <p className="pd-caption selectable truncate text-[var(--pd-ink-2)]">
              {serverBaseUrl || (isOnline ? 'Connected via local origin' : 'No Caddy URL saved')}
            </p>
            <div className="grid grid-cols-2 gap-2">
              <Button
                variant="primary"
                size="sm"
                icon="qr_code_scanner"
                fullWidth
                onClick={() => setRepairing(true)}
              >
                Re-Pair / QR
              </Button>
              <Button
                variant="danger"
                size="sm"
                icon="link_off"
                fullWidth
                onClick={() => {
                  hapticMedium();
                  void clearConnection();
                  onClose();
                }}
              >
                Disconnect
              </Button>
            </div>
          </Card>

          {isOnline && (
            <Card padding="md" className="space-y-2.5">
              <p className="pd-caption font-semibold text-[var(--pd-ink-2)]">Desktop Controls</p>
              <div className="grid grid-cols-2 gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  icon={slskd?.paused_by_user ? 'play_arrow' : 'pause'}
                  fullWidth
                  onClick={() => pauseMut.mutate()}
                >
                  {slskd?.paused_by_user ? 'Resume Soulseek' : 'Pause Soulseek'}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  icon="refresh"
                  fullWidth
                  onClick={() => scanMut.mutate()}
                >
                  Scan Disk
                </Button>
              </div>
            </Card>
          )}

          <Card padding="md" className="space-y-3">
            <div>
              <span className="pd-body-sm font-semibold text-[var(--pd-ink-1)]">Surface Theme</span>
              <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                {SURFACE_THEMES.map((t) => {
                  const active = theme === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setTheme(t.id)}
                      style={{
                        borderRadius: 'var(--r-md)',
                        border: active
                          ? '1px solid var(--pd-accent)'
                          : '1px solid var(--pd-hairline)',
                        backgroundColor: active ? 'var(--pd-accent-soft)' : 'var(--pd-surface-3)',
                      }}
                      className="pd-press flex items-center justify-between gap-2 px-3 py-2 text-left"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <span
                          className="h-4 w-4 shrink-0 rounded-[4px] border border-black/20"
                          style={{ backgroundColor: t.canvas }}
                        />
                        <span className="pd-caption truncate font-medium text-[var(--pd-ink-1)]">
                          {t.label}
                        </span>
                      </span>
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: t.accent }}
                      />
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="-mx-2 divide-y divide-[var(--pd-hairline)]">
              <ToggleRow
                title="Dynamic Color"
                description="Adapt accent colors from active album artwork"
                icon="palette"
                checked={dynamicColorMode !== 'off'}
                onChange={(v) => setDynamicColorMode(v ? 'accent' : 'off')}
              />
              <ToggleRow
                title="Studio Telemetry"
                description="Show inline bit depth, kHz, and codec specs"
                icon="monitoring"
                checked={studioTelemetry}
                onChange={setStudioTelemetry}
              />
              <ToggleRow
                title="Reduce Motion"
                description="Collapse spring animations to quick fades"
                icon="animation"
                checked={reduceMotion}
                onChange={setReduceMotion}
              />
            </div>

            <div
              style={{ borderTop: '1px solid var(--pd-hairline)' }}
              className="pd-caption pd-tabular flex items-center justify-between pt-2.5 text-[var(--pd-ink-2)]"
            >
              <span>Offline Queue</span>
              <span className="inline-flex items-center gap-1 text-[var(--pd-ink-1)]">
                <Icon name="check" size={16} className="text-[var(--pd-ok)]" />
                {offlineCount} waiting
              </span>
            </div>
          </Card>

          <Card padding="md" className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="pd-body-sm font-semibold text-[var(--pd-ink-1)]">
                  Crate Android{' '}
                  <span className="pd-tabular text-[var(--pd-accent)]">v{APP_VERSION}</span>
                </p>
                <p className="pd-caption text-[var(--pd-ink-2)]">
                  {androidUpdate
                    ? `v${androidUpdate.version} available on GitHub`
                    : androidError
                      ? androidError
                      : 'Up to date'}
                </p>
              </div>
              <Button
                variant="secondary"
                size="sm"
                icon="refresh"
                loading={androidChecking}
                onClick={() => void checkAndroid(true)}
              >
                Check
              </Button>
            </div>

            <div style={{ borderTop: '1px solid var(--pd-hairline)' }} className="-mx-2 pt-1">
              <ToggleRow
                title="Auto-check updates on launch"
                icon="system_update"
                checked={autoCheckUpdates}
                onChange={setAutoCheckUpdates}
              />
            </div>

            {androidUpdate && (
              <a
                href={androidUpdate.apkUrl}
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  height: 'var(--pd-h-md)',
                  borderRadius: 'var(--r-pill)',
                  backgroundColor: 'var(--pd-accent)',
                  color: 'var(--pd-accent-ink)',
                }}
                className="pd-press pd-body-sm flex w-full items-center justify-center gap-1.5 font-medium"
              >
                <Icon name="download" size={18} /> Download &amp; Install v{androidUpdate.version}
              </a>
            )}

            <div
              style={{ borderTop: '1px solid var(--pd-hairline)' }}
              className="grid grid-cols-2 gap-2 pt-2.5"
            >
              <Button
                variant="secondary"
                size="sm"
                fullWidth
                onClick={() => {
                  onClose();
                  startTour(0);
                }}
              >
                Quick Tour
              </Button>
              <Button
                variant="secondary"
                size="sm"
                fullWidth
                onClick={() => {
                  onClose();
                  openWhatsNew();
                }}
              >
                What&apos;s New
              </Button>
            </div>
          </Card>
        </div>
      )}
    </MobileSheet>
  );
}
