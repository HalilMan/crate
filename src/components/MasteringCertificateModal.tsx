import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Loader2, X, ZoomIn } from 'lucide-react';
import { api } from '../api/client';
import type { ForensicsReport } from '../api/types';
import { useDownloadsUiStore } from '../state/downloadsUi';
import { MasterStampIcon, MasteringOscIcon } from './icons/CrateIcons';

export interface CertificateTarget {
  title: string;
  artist?: string;
  album?: string;
  peerSource?: string | null;
  approveJobId?: string | null;
  report: ForensicsReport;
}

interface CertModalState {
  target: CertificateTarget | null;
  loading: boolean;
  error: string | null;
  openFromReport: (target: CertificateTarget) => void;
  openForLocalTrack: (opts: {
    localTrackId: number;
    title: string;
    artist?: string;
    album?: string;
    existingAuditJson?: string | null;
    peerSource?: string | null;
  }) => Promise<void>;
  close: () => void;
}

export const useCertificateModalStore = create<CertModalState>((set) => ({
  target: null,
  loading: false,
  error: null,
  openFromReport: (target) => set({ target, loading: false, error: null }),
  openForLocalTrack: async ({
    localTrackId,
    title,
    artist,
    album,
    existingAuditJson,
    peerSource,
  }) => {
    if (existingAuditJson) {
      try {
        const parsed = JSON.parse(existingAuditJson) as ForensicsReport;
        set({ target: { title, artist, album, peerSource, report: parsed }, loading: false, error: null });
        return;
      } catch {
        // re-audit if cached JSON malformed
      }
    }
    set({
      target: {
        title,
        artist,
        album,
        peerSource,
        report: {
          verdict: 'Pass',
          reason: null,
          codec: 'flac',
          bit_depth: null,
          sample_rate: null,
          md5_valid: null,
          zero_padded_ratio: null,
          detected_cutoff_hz: null,
          cliff_drop_db: null,
          upper_floor_db: null,
          spectrum_bins_db: [],
          max_freq_hz: 22050,
        },
      },
      loading: true,
      error: null,
    });
    try {
      const res = await api.auditLocalTrack(localTrackId);
      set({
        target: { title, artist, album, peerSource, report: res.report },
        loading: false,
        error: null,
      });
    } catch (err) {
      set({ loading: false, error: (err as Error).message });
    }
  },
  close: () => set({ target: null, loading: false, error: null }),
}));

export function MasteringCertificateModal() {
  const qc = useQueryClient();
  const { target, loading, error, close } = useCertificateModalStore();
  const pushToast = useDownloadsUiStore((s) => s.pushToast);
  const [closingNonce, setClosingNonce] = useState(0);
  const [cutoffZoom, setCutoffZoom] = useState(false);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  useEffect(() => {
    setHoverIdx(null);
    setCutoffZoom(false);
  }, [target]);

  const approveMut = useMutation({
    mutationFn: (jobId: string) => api.approveSuspectJob(jobId),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['downloads'] });
      qc.invalidateQueries({ queryKey: ['library'] });
      qc.invalidateQueries({ queryKey: ['catalog'] });
      qc.invalidateQueries({ queryKey: ['missing'] });
      qc.invalidateQueries({ queryKey: ['audit'] });
      pushToast({
        title: 'Suspect track approved & imported',
        subtitle: target ? `${target.artist ? `${target.artist} — ` : ''}${target.title}` : undefined,
      });
      close();
    },
  });

  if (!target) return null;

  const { report } = target;
  const bins = report.spectrum_bins_db.length ? report.spectrum_bins_db : [-110];
  const width = 640;
  const height = 228;
  const padL = 42;
  const padB = 26;
  const padT = 16;
  const padR = 14;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const maxFreqHz = Math.max(1000, report.max_freq_hz || 22050);
  const isHiResBand = maxFreqHz > 25000;
  const viewMinHz = cutoffZoom ? (isHiResBand ? 16000 : 12000) : 0;
  const viewMaxHz = cutoffZoom
    ? Math.min(maxFreqHz, isHiResBand ? 48000 : 24000)
    : maxFreqHz;
  const spanHz = Math.max(1000, viewMaxHz - viewMinHz);

  const startBin = Math.max(0, Math.floor((viewMinHz / maxFreqHz) * Math.max(0, bins.length - 1)));
  const endBin = Math.min(
    bins.length - 1,
    Math.max(startBin + 1, Math.ceil((viewMaxHz / maxFreqHz) * Math.max(0, bins.length - 1))),
  );
  const viewBins = bins.slice(startBin, endBin + 1);

  const dbToY = (db: number) => {
    const clamped = Math.max(-110, Math.min(0, db));
    return padT + ((-clamped) / 110) * plotH;
  };
  const freqToX = (hz: number) => padL + ((hz - viewMinHz) / spanHz) * plotW;

  const points = viewBins
    .map((db, i) => {
      const freqHz = ((startBin + i) / Math.max(1, bins.length - 1)) * maxFreqHz;
      const x = freqToX(Math.max(viewMinHz, Math.min(viewMaxHz, freqHz)));
      const y = dbToY(db);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const areaPoints =
    viewBins.length > 0
      ? `${padL},${padT + plotH} ${points} ${padL + plotW},${padT + plotH}`
      : '';

  const cutoffX =
    report.detected_cutoff_hz &&
    report.detected_cutoff_hz >= viewMinHz &&
    report.detected_cutoff_hz <= viewMaxHz
      ? freqToX(report.detected_cutoff_hz)
      : null;

  const refMarkers = [16000, 20000, 22050, ...(isHiResBand ? [24000, 44100] : [])].filter(
    (hz) => hz > viewMinHz + 300 && hz < viewMaxHz - 300,
  );

  const hoverPoint =
    hoverIdx !== null && hoverIdx >= 0 && hoverIdx < viewBins.length
      ? (() => {
          const freqHz = ((startBin + hoverIdx) / Math.max(1, bins.length - 1)) * maxFreqHz;
          const db = viewBins[hoverIdx];
          return {
            freqHz,
            db,
            x: freqToX(Math.max(viewMinHz, Math.min(viewMaxHz, freqHz))),
            y: dbToY(db),
          };
        })()
      : null;

  const isHiRes =
    report.verdict === 'Pass' &&
    ((report.bit_depth ?? 16) >= 24 || (report.sample_rate ?? 44100) > 48000);

  const verdictAccent =
    report.verdict === 'Fail'
      ? 'text-[#e8482c] border-[#e8482c]/30 bg-[#e8482c]/10'
      : report.verdict === 'Suspect'
        ? 'text-[#d98a36] border-[#d98a36]/30 bg-[#d98a36]/10'
        : isHiRes
          ? 'text-[#d4a853] border-[#d4a853]/30 bg-[#d4a853]/10'
          : 'text-[#5ea87a] border-[#5ea87a]/30 bg-[#5ea87a]/10';

  const handleClose = () => {
    setClosingNonce((n) => n + 1);
    void closingNonce;
    qc.invalidateQueries({ queryKey: ['audit'] });
    qc.invalidateQueries({ queryKey: ['library'] });
    close();
  };

  return (
    <div
      onClick={handleClose}
      className="crate-backdrop-in fixed inset-0 z-[70] flex items-center justify-center overflow-hidden bg-black/80 p-4 sm:p-6 backdrop-blur-sm"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="crate-modal-in flex max-h-full min-h-0 w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#f3efe6]/[0.10] bg-[#151412] p-5 shadow-2xl"
      >
        <div className="flex shrink-0 items-start justify-between gap-4 border-b border-[#f3efe6]/[0.08] pb-4">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 font-mono-spec text-[12px] uppercase tracking-[0.08em] text-[#a8a095]">
              <MasteringOscIcon className="h-3.5 w-3.5 text-[#d4a853]" />
              CRATE // MASTERING CERTIFICATE
            </div>
            <h3 className="mt-1 truncate text-[18px] font-semibold tracking-[-0.02em] text-[#f3efe6]">
              {target.title}
            </h3>
            {(target.artist || target.album) && (
              <p className="mt-0.5 truncate text-[12px] text-[#a8a095]">
                {[target.artist, target.album].filter(Boolean).join(' — ')}
              </p>
            )}
          </div>

          <div className="flex items-center gap-2">
            {target.approveJobId && !loading && (
              <button
                type="button"
                onClick={() => approveMut.mutate(target.approveJobId!)}
                disabled={approveMut.isPending}
                className="crate-press inline-flex items-center gap-1.5 rounded-lg bg-[#5ea87a] px-3 py-1 font-mono-spec text-[11px] font-medium uppercase text-[#0e0d0c] hover:bg-[#6ebb8b] disabled:opacity-50"
              >
                {approveMut.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5" />
                )}
                Approve &amp; Import
              </button>
            )}
            <span
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-mono-spec text-[11px] font-medium uppercase ${verdictAccent}`}
            >
              <MasterStampIcon className="h-3.5 w-3.5" />
              {loading
                ? 'MEASURING'
                : report.verdict === 'Pass'
                  ? isHiRes
                    ? '24·96 MASTER'
                    : '16·44 VERIFIED'
                  : report.verdict.toUpperCase()}
            </span>
            <button
              onClick={handleClose}
              className="rounded-lg p-1.5 text-[#a8a095] transition-colors duration-150 hover:bg-[#24211e] hover:text-[#f3efe6]"
              aria-label="Close certificate"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {loading ? (
          <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 overflow-y-auto py-16 text-[12.5px] text-[#a8a095]">
            <Loader2 className="h-5 w-5 animate-spin text-[#e8482c]" />
            Running FFT spectral cutoff &amp; 24-bit LSB integrity audit…
          </div>
        ) : error ? (
          <div className="my-4 rounded-xl border border-[#e8482c]/30 bg-[#e8482c]/10 p-3.5 text-[12.5px] text-[#e8482c]">
            DSP audit error: {error}
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto">
            <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <div className="rounded-xl border border-[#f3efe6]/[0.08] bg-[#1b1917] p-3">
                <p className="font-mono-spec text-[12px] uppercase tracking-wider text-[#6e675e]">
                  Format
                </p>
                <p className="mt-1 font-mono-spec text-[13.5px] font-medium text-[#f3efe6]">
                  {report.codec.toUpperCase()} {report.bit_depth ?? '?'}B /{' '}
                  {report.sample_rate ? `${(report.sample_rate / 1000).toFixed(1)}K` : '?'}
                </p>
              </div>
              <div className="rounded-xl border border-[#f3efe6]/[0.08] bg-[#1b1917] p-3">
                <p className="font-mono-spec text-[12px] uppercase tracking-wider text-[#6e675e]">
                  Spectral Cutoff
                </p>
                <p className="mt-1 font-mono-spec text-[13.5px] font-medium text-[#f3efe6]">
                  {report.detected_cutoff_hz
                    ? `${(report.detected_cutoff_hz / 1000).toFixed(1)}kHz (${report.cliff_drop_db?.toFixed(0) ?? '?'}dB)`
                    : 'FULL BAND'}
                </p>
              </div>
              <div className="rounded-xl border border-[#f3efe6]/[0.08] bg-[#1b1917] p-3">
                <p className="font-mono-spec text-[12px] uppercase tracking-wider text-[#6e675e]">
                  MD5 / 24b LSB
                </p>
                <p className="mt-1 font-mono-spec text-[13.5px] font-medium text-[#f3efe6]">
                  {report.md5_valid === null ? 'N/A' : report.md5_valid ? 'MD5 OK' : 'MD5 FAIL'}
                  {report.zero_padded_ratio !== null
                    ? ` · ${(report.zero_padded_ratio * 100).toFixed(1)}% Z`
                    : ''}
                </p>
              </div>
              <div className="rounded-xl border border-[#f3efe6]/[0.08] bg-[#1b1917] p-3">
                <p className="font-mono-spec text-[12px] uppercase tracking-wider text-[#6e675e]">
                  Source
                </p>
                <p className="mt-1 truncate font-mono-spec text-[13.5px] font-medium text-[#f3efe6]">
                  {target.peerSource || 'Local Archive'}
                </p>
              </div>
            </div>

            {report.reason && (
              <div className="mt-3 rounded-xl border border-[#d98a36]/30 bg-[#d98a36]/10 px-3 py-2 text-[12px] text-[#f3efe6]">
                <span className="font-mono-spec text-[11px] uppercase text-[#d98a36]">
                  Bench Note:{' '}
                </span>
                {report.reason}
              </div>
            )}

            <div className="mt-4 overflow-hidden rounded-xl border border-[#f3efe6]/[0.08] bg-[#0e0d0c] p-2.5">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-1">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setCutoffZoom(false);
                      setHoverIdx(null);
                    }}
                    className={`rounded-md px-2 py-0.5 font-mono-spec text-[11px] uppercase ${
                      !cutoffZoom
                        ? 'bg-[#24211e] text-[#f3efe6]'
                        : 'text-[#6e675e] hover:text-[#a8a095]'
                    }`}
                  >
                    Full Band
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCutoffZoom(true);
                      setHoverIdx(null);
                    }}
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-mono-spec text-[11px] uppercase ${
                      cutoffZoom
                        ? 'bg-[#e8482c]/20 text-[#e8482c]'
                        : 'text-[#6e675e] hover:text-[#a8a095]'
                    }`}
                  >
                    <ZoomIn className="h-3 w-3" />
                    {isHiResBand ? '16–48 kHz Band' : '12–24 kHz Band'}
                  </button>
                </div>
                <span className="font-mono-spec text-[11px] tabular-nums text-[#a8a095]">
                  {hoverPoint
                    ? `${(hoverPoint.freqHz / 1000).toFixed(2)} kHz · ${hoverPoint.db.toFixed(1)} dBFS`
                    : 'Hover curve to inspect frequency & floor'}
                </span>
              </div>
              <svg
                viewBox={`0 0 ${width} ${height}`}
                className="w-full cursor-crosshair select-none"
                onMouseMove={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  if (!rect.width || viewBins.length < 2) return;
                  const svgX = ((e.clientX - rect.left) / rect.width) * width;
                  const rel = Math.max(0, Math.min(1, (svgX - padL) / plotW));
                  setHoverIdx(Math.round(rel * (viewBins.length - 1)));
                }}
                onMouseLeave={() => setHoverIdx(null)}
              >
                {[-20, -40, -60, -80, -100].map((db) => {
                  const y = dbToY(db);
                  return (
                    <g key={db}>
                      <line
                        x1={padL}
                        y1={y}
                        x2={padL + plotW}
                        y2={y}
                        stroke="rgba(243,239,230,0.07)"
                      />
                      <text x={4} y={y + 3} fill="#6e675e" fontSize="10" fontFamily="JetBrains Mono">
                        {db}dB
                      </text>
                    </g>
                  );
                })}
                {refMarkers.map((hz) => {
                  const rx = freqToX(hz);
                  const label = hz === 22050 ? '22.05k' : `${(hz / 1000).toFixed(0)}k`;
                  return (
                    <g key={hz}>
                      <line
                        x1={rx}
                        y1={padT}
                        x2={rx}
                        y2={padT + plotH}
                        stroke="rgba(212,168,83,0.22)"
                        strokeDasharray="2 3"
                        strokeWidth="1"
                      />
                      <text
                        x={rx + 3}
                        y={padT + plotH - 6}
                        fill="rgba(212,168,83,0.65)"
                        fontSize="9"
                        fontFamily="JetBrains Mono"
                      >
                        {label}
                      </text>
                    </g>
                  );
                })}
                <polygon
                  points={areaPoints}
                  fill={isHiRes ? 'rgba(212,168,83,0.16)' : 'rgba(243,239,230,0.10)'}
                />
                <polyline
                  fill="none"
                  stroke={isHiRes ? '#d4a853' : '#f3efe6'}
                  strokeWidth="1.75"
                  points={points}
                />
                {cutoffX !== null && (
                  <g>
                    <line
                      x1={cutoffX}
                      y1={padT}
                      x2={cutoffX}
                      y2={padT + plotH}
                      stroke="#e8482c"
                      strokeDasharray="4 4"
                      strokeWidth="1.5"
                    />
                    <text
                      x={Math.min(cutoffX + 4, width - 108)}
                      y={padT + 12}
                      fill="#e8482c"
                      fontSize="10"
                      fontFamily="JetBrains Mono"
                    >
                      CUTOFF {((report.detected_cutoff_hz ?? 0) / 1000).toFixed(1)}kHz
                    </text>
                  </g>
                )}
                {hoverPoint && (
                  <g>
                    <line
                      x1={hoverPoint.x}
                      y1={padT}
                      x2={hoverPoint.x}
                      y2={padT + plotH}
                      stroke="rgba(243,239,230,0.45)"
                      strokeWidth="1"
                    />
                    <circle
                      cx={hoverPoint.x}
                      cy={hoverPoint.y}
                      r="4"
                      fill="#e8482c"
                      stroke="#f3efe6"
                      strokeWidth="1.5"
                    />
                  </g>
                )}
                {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
                  const x = padL + frac * plotW;
                  const khz = ((viewMinHz + spanHz * frac) / 1000).toFixed(1);
                  return (
                    <text
                      key={frac}
                      x={x - 10}
                      y={height - 6}
                      fill="#6e675e"
                      fontSize="10"
                      fontFamily="JetBrains Mono"
                    >
                      {khz}k
                    </text>
                  );
                })}
              </svg>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
