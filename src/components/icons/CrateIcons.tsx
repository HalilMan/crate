import type { SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement>;

export function CrateMarkIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} {...props}>
      <circle cx="15" cy="9.5" r="5.5" strokeOpacity={0.55} />
      <circle cx="15" cy="9.5" r="1.8" fill="var(--crate-accent)" stroke="none" />
      <rect x="4" y="6.5" width="10.5" height="10.5" rx="1.5" fill="var(--crate-desk)" />
      <path d="M3.5 13h17v6a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-6Z" fill="var(--crate-rail)" />
      <line x1="9.5" y1="16.5" x2="14.5" y2="16.5" stroke="var(--crate-accent)" strokeLinecap="round" />
    </svg>
  );
}

export function DeskIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.5} {...props}>
      <rect x="2.75" y="3.25" width="14.5" height="10.5" rx="1.75" />
      <path d="M2.75 10h14.5" strokeOpacity={0.45} />
      <circle cx="6.25" cy="6.6" r="1.1" fill="currentColor" stroke="none" />
      <line x1="9.5" y1="6.6" x2="14.5" y2="6.6" strokeLinecap="round" />
      <path d="M5.5 16.75h9" strokeLinecap="round" />
    </svg>
  );
}

export function DigIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.5} {...props}>
      <circle cx="8.75" cy="8.75" r="5.25" />
      <circle cx="8.75" cy="8.75" r="1.4" />
      <path d="m12.75 12.75 4.25 4.25" strokeLinecap="round" />
    </svg>
  );
}

export function ShelfIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.5} {...props}>
      <rect x="3" y="3" width="3.5" height="14" rx="0.75" />
      <rect x="8.25" y="3" width="3.5" height="14" rx="0.75" />
      <path d="M13.5 3.4 16.75 16.6" strokeLinecap="round" />
      <line x1="2.25" y1="17" x2="17.75" y2="17" strokeLinecap="round" />
    </svg>
  );
}

export function MasteringOscIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.5} {...props}>
      <rect x="2.5" y="3.5" width="15" height="13" rx="2" />
      <path
        d="M4.5 11.5h2l1.6-4.5 2.2 6.5 2-4 1.4 2h1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function MasterStampIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.5} {...props}>
      <circle cx="10" cy="10" r="7.25" />
      <circle cx="10" cy="10" r="4.5" strokeOpacity={0.55} />
      <circle cx="10" cy="10" r="1.4" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function TransferTapeIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.5} {...props}>
      <rect x="2.5" y="4.5" width="15" height="11" rx="2" />
      <circle cx="6.75" cy="10" r="2" />
      <circle cx="13.25" cy="10" r="2" />
      <line x1="6.75" y1="12" x2="13.25" y2="12" />
    </svg>
  );
}

export function RotaryDialIcon(props: IconProps) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.5} {...props}>
      <circle cx="10" cy="10" r="6" />
      <path d="M10 10l3-3" strokeLinecap="round" />
      <circle cx="10" cy="2.25" r="0.6" fill="currentColor" stroke="none" />
      <circle cx="15.5" cy="4.5" r="0.6" fill="currentColor" stroke="none" />
      <circle cx="17.75" cy="10" r="0.6" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function HardwareLed({
  tone = 'offline',
}: {
  tone?: 'online' | 'paused' | 'offline' | 'active' | 'error';
}) {
  const cls =
    tone === 'online'
      ? 'bg-ok ring-ok/30'
      : tone === 'active'
        ? 'bg-accent ring-accent/35'
        : tone === 'paused'
          ? 'bg-warn ring-warn/30'
          : tone === 'error'
            ? 'bg-err ring-err/30'
            : 'bg-muted ring-line-2';
  return <span className={`inline-block h-1.5 w-1.5 shrink-0 rounded-full ring-1 ${cls}`} />;
}
