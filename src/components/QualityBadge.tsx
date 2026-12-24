import { Badge, type BadgeTone } from '../ui';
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
  let tone: BadgeTone = 'neutral';
  let icon: string | undefined;

  if (tier === 'hires_verified') {
    const b = bitDepth && bitDepth >= 24 ? bitDepth : 24;
    const khz = formatKhz(sampleRate) || '96';
    label = `${normalizedCodec} ${b}/${khz}`;
    tone = 'hires';
    icon = 'verified';
  } else if (tier === 'cd_verified') {
    const b = bitDepth ?? 16;
    const khz = formatKhz(sampleRate) || '44.1';
    label = `${normalizedCodec} ${b}/${khz}`;
    tone = 'ok';
    icon = 'verified';
  } else if (tier === 'lossy_upgradeable') {
    label = bitrateKbps
      ? `${(codec ?? 'MP3').toUpperCase()} ${bitrateKbps}k`
      : `${(codec ?? 'MP3').toUpperCase()}`;
    tone = 'warn';
  } else if (tier === 'suspect') {
    label = `Suspect · ${label}`;
    tone = 'err';
    icon = 'warning';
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
        aria-label={`Inspect mastering details for ${label}`}
        data-pd-tooltip="Inspect Mastering Certificate"
        className="pd-press inline-flex shrink-0 cursor-pointer items-center rounded-full hover:brightness-110"
      >
        <Badge tone={tone} icon={icon}>
          {label}
        </Badge>
      </button>
    );
  }

  return (
    <Badge tone={tone} icon={icon}>
      {label}
    </Badge>
  );
}
