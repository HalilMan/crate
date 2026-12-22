import type { QualityTier } from '../api/types';
import { MasterStampIcon } from './icons/CrateIcons';
import { useCertificateModalStore } from './MasteringCertificateModal';

export function formatAudioSpec(
  codec?: string | null,
  bitDepth?: number | null,
  sampleRate?: number | null,
  bitrateKbps?: number | null,
): string {
  const c = (codec ?? '').toUpperCase();
  if (c === 'FLAC' || c === 'WAV' || c === 'ALAC' || c === 'AIFF') {
    const bits = bitDepth ? `${bitDepth}B` : 'LOSSLESS';
    const khz = sampleRate ? `${(sampleRate / 1000).toFixed(sampleRate % 1000 === 0 ? 0 : 1)}K` : '';
    return [c, bits, khz].filter(Boolean).join('/');
  }
  if (bitrateKbps) {
    return `${c || 'LOSSY'} ${bitrateKbps}K`;
  }
  return c || 'UNKNOWN';
}

export interface CertTrackInfo {
  localTrackId: number;
  title: string;
  artist?: string;
  album?: string;
  existingAuditJson?: string | null;
  peerSource?: string | null;
}

export function QualityBadge({
  tier,
  codec,
  bitDepth,
  sampleRate,
  bitrateKbps,
  certTrack,
  onClick,
}: {
  tier?: QualityTier | null;
  codec?: string | null;
  bitDepth?: number | null;
  sampleRate?: number | null;
  bitrateKbps?: number | null;
  certTrack?: CertTrackInfo;
  onClick?: () => void;
}) {
  const openForLocalTrack = useCertificateModalStore((s) => s.openForLocalTrack);

  let label = formatAudioSpec(codec, bitDepth, sampleRate, bitrateKbps);
  let pillCls =
    'border-hairline bg-desk text-ink-2';

  if (tier === 'hires_verified') {
    const b = bitDepth && bitDepth >= 24 ? bitDepth : 24;
    const k = sampleRate ? Math.round(sampleRate / 1000) : 96;
    label = `${b}·${k} MASTER`;
    pillCls = 'border-status-hires/28 bg-status-hires/8 text-status-hires';
  } else if (tier === 'cd_verified') {
    const b = bitDepth ?? 16;
    const k = sampleRate ? Math.round(sampleRate / 1000) : 44;
    label = `${b}·${k} CD`;
    pillCls = 'border-status-verified/28 bg-status-verified/8 text-status-verified';
  } else if (tier === 'lossy_upgradeable') {
    label = bitrateKbps ? `MP3 ${bitrateKbps}K` : `${(codec ?? 'MP3').toUpperCase()} LOSSY`;
    pillCls = 'border-status-lossy/28 bg-status-lossy/8 text-status-lossy';
  } else if (tier === 'suspect') {
    label = `SUSPECT · ${label}`;
    pillCls = 'border-status-warn/32 bg-status-warn/10 text-status-warn';
  }

  const clickable = !!(onClick || certTrack);
  const handleClick = onClick
    ? onClick
    : certTrack
      ? () => openForLocalTrack(certTrack)
      : undefined;

  if (clickable) {
    return (
      <button
        type="button"
        onClick={handleClick}
        className={`crate-press inline-flex items-center gap-1.5 rounded-md border px-2.5 py-0.5 font-mono-spec text-[12px] font-medium uppercase tracking-tight hover:brightness-125 ${pillCls}`}
        title="Inspect Mastering Certificate & FFT spectrogram"
      >
        <MasterStampIcon className="h-3.5 w-3.5 shrink-0" />
        {label}
      </button>
    );
  }

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-0.5 font-mono-spec text-[12px] font-medium uppercase tracking-tight ${pillCls}`}
    >
      <MasterStampIcon className="h-3.5 w-3.5 shrink-0" />
      {label}
    </span>
  );
}
