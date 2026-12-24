import type { ReactNode } from 'react';
import { Icon } from './Icon';

export type BadgeTone = 'ok' | 'warn' | 'err' | 'hires' | 'accent' | 'neutral';

export interface BadgeProps {
  tone?: BadgeTone;
  icon?: string;
  children: ReactNode;
  className?: string;
}

const TONE_COLOR: Record<BadgeTone, string> = {
  ok: 'var(--pd-ok)',
  warn: 'var(--pd-warn)',
  err: 'var(--pd-err)',
  hires: 'var(--pd-hires)',
  accent: 'var(--pd-accent)',
  neutral: 'var(--pd-ink-2)',
};

export function Badge({ tone = 'neutral', icon, children, className = '' }: BadgeProps) {
  const colorVar = TONE_COLOR[tone];
  return (
    <span
      style={{
        borderRadius: 'var(--r-pill)',
        backgroundColor:
          tone === 'neutral'
            ? 'var(--pd-surface-3)'
            : `color-mix(in srgb, ${colorVar} 12%, transparent)`,
        color: colorVar,
      }}
      className={`pd-micro pd-tabular inline-flex h-6 shrink-0 items-center gap-1 px-2.5 whitespace-nowrap ${className}`}
    >
      {icon && <Icon name={icon} size={14} filled />}
      <span>{children}</span>
    </span>
  );
}
