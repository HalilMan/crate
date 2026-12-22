import { SealCheck, Warning } from '@phosphor-icons/react';
import type { QualityTier } from '../api/types';
import { useCertificateModalStore } from './MasteringCertificateModal';

function formatKhz(sampleRate?: number | null): string {
  if (!sampleRate) return '';
  return sampleRate % 1000 === 0
    ? `${sampleRate / 1000}`
    : `${(sampleRate / 1000).toFixed(1)}`;
}

export function formatAudioSpec(
  codec?: string | null,
  bitDepth?: number | null,
  sampleRate?: number | null,
  bitrateKbps?: number | null,
): string {
  const c = (codec ?? '').toUpperCase();
  if (c === 'FLAC' || c === 'WAV' || c === 'ALAC' || c === 'AIFF') {
    const khz = formatKhz(sampleRate);
    if (bitDepth && khz) return `${c} ${bitDepth}/${khz}`;
    if (bitDepth) return `${c} ${bitDepth}b`;
    if (khz) return `${c} ${khz}k`;
    return c;
  }
  if (bitrateKbps) {
    return `${c || 'MP3'} ${bitrateKbps}k`;
  }
  return c || 'Audio';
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

  const normalizedCodec = (codec ?? '').toUpperCase() || 'FLAC';
  let label = formatAudioSpec(codec, bitDepth, sampleRate, bitrateKbps);
  let pillCls = 'border-hairline bg-desk text-ink-2';
  let icon: 'verified' | 'suspect' | null = null;

  if (tier === 'hires_verified') {
    const b = bitDepth && bitDepth >= 24 ? bitDepth : 24;
    const khz = formatKhz(sampleRate) || '96';
    label = `${normalizedCodec} ${b}/${khz}`;
    pillCls = 'border-status-hires/28 bg-status-hires/8 text-status-hires';
    icon = 'verified';
  } else if (tier === 'cd_verified') {
    const b = bitDepth ?? 16;
    const khz = formatKhz(sampleRate) || '44.1';
    label = `${normalizedCodec} ${b}/${khz}`;
    pillCls = 'border-status-verified/28 bg-status-verified/8 text-status-verified';
    icon = 'verified';
  } else if (tier === 'lossy_upgradeable') {
    label = bitrateKbps ? `${(codec ?? 'MP3').toUpperCase()} ${bitrateKbps}k` : `${(codec ?? 'MP3').toUpperCase()}`;
    pillCls = 'border-status-lossy/28 bg-status-lossy/8 text-status-lossy';
  } else if (tier === 'suspect') {
    label = `Suspect · ${label}`;
    pillCls = 'border-status-warn/32 bg-status-warn/10 text-status-warn';
    icon = 'suspect';
  }

  const clickable = !!(onClick || certTrack);
  const handleClick = onClick
    ? onClick
    : certTrack
      ? () => openForLocalTrack(certTrack)
      : undefined;

  const baseCls = `inline-flex h-[24px] shrink-0 items-center gap-1 rounded-[6px] border px-2 font-mono-spec text-[11px] font-medium leading-none tracking-tight whitespace-nowrap ${pillCls}`;

  const iconEl =
    icon === 'verified' ? (
      <SealCheck size={12} weight="fill" className="shrink-0" />
    ) : icon === 'suspect' ? (
      <Warning size={12} weight="fill" className="shrink-0" />
    ) : null;

  if (clickable) {
    return (
      <button
        type="button"
        onClick={handleClick}
        className={`crate-press hover:brightness-125 ${baseCls}`}
        title="Inspect Mastering Certificate & FFT spectrogram"
      >
        {iconEl}
        <span>{label}</span>
      </button>
    );
  }

  return (
    <span className={baseCls}>
      {iconEl}
      <span>{label}</span>
    </span>
  );
}
