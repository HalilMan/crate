import { useState } from 'react';
import { create } from 'zustand';
import { useQueryClient } from '@tanstack/react-query';
import { Loader2, X } from 'lucide-react';
import { api } from '../api/client';
import type { ForensicsReport } from '../api/types';
import { MasterStampIcon, MasteringOscIcon } from './icons/CrateIcons';

export interface CertificateTarget {
  title: string;
  artist?: string;
  album?: string;
  peerSource?: string | null;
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
  const [closingNonce, setClosingNonce] = useState(0);

  if (!target) return null;

  const { report } = target;
  const bins = report.spectrum_bins_db.length ? report.spectrum_bins_db : [-110];
  const width = 640;
  const height = 220;
  const padL = 42;
  const padB = 26;
  const padT = 14;
  const padR = 12;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const dbToY = (db: number) => {
    const clamped = Math.max(-110, Math.min(0, db));
    return padT + ((-clamped) / 110) * plotH;
  };

  const points = bins
    .map((db, i) => {
      const x = padL + (i / Math.max(1, bins.length - 1)) * plotW;
      const y = dbToY(db);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const areaPoints = `${padL},${padT + plotH} ${points} ${padL + plotW},${padT + plotH}`;
  const cutoffX =
    report.detected_cutoff_hz && report.max_freq_hz > 0
      ? padL + Math.min(1, report.detected_cutoff_hz / report.max_freq_hz) * plotW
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
              <svg viewBox={`0 0 ${width} ${height}`} className="w-full">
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
                      x={Math.min(cutoffX + 4, width - 100)}
                      y={padT + 12}
                      fill="#e8482c"
                      fontSize="10"
                      fontFamily="JetBrains Mono"
                    >
                      CUTOFF {((report.detected_cutoff_hz ?? 0) / 1000).toFixed(1)}kHz
                    </text>
                  </g>
                )}
                {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
                  const x = padL + frac * plotW;
                  const khz = ((report.max_freq_hz * frac) / 1000).toFixed(1);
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
