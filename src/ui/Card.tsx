import type { HTMLAttributes, ReactNode } from 'react';

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  surface?: 'surface-1' | 'surface-2';
  radius?: 'lg' | 'xl';
  padding?: 'none' | 'sm' | 'md' | 'lg';
  interactive?: boolean;
  children: ReactNode;
}

const PAD_MAP = {
  none: '0px',
  sm: '12px',
  md: '16px',
  lg: '20px',
} as const;

export function Card({
  surface = 'surface-2',
  radius = 'lg',
  padding = 'md',
  interactive = false,
  className = '',
  style,
  children,
  ...rest
}: CardProps) {
  const surfaceClass =
    surface === 'surface-1' ? 'bg-[var(--pd-surface-1)]' : 'bg-[var(--pd-surface-2)]';

  return (
    <div
      style={{
        borderRadius: radius === 'xl' ? 'var(--r-xl)' : 'var(--r-lg)',
        padding: PAD_MAP[padding],
        ...style,
      }}
      className={`${surfaceClass} transition-colors duration-150 ${
        interactive ? 'cursor-pointer hover:bg-[var(--pd-surface-3)]' : ''
      } ${className}`}
      {...rest}
    >
      {children}
    </div>
  );
}

export interface HighlightCardProps extends HTMLAttributes<HTMLDivElement> {
  eyebrow: string;
  title: string;
  subtitle?: string;
  gradient: string;
  accentDot?: string;
  artwork?: ReactNode;
  action?: ReactNode;
}

/**
 * PD1 Home Highlights Hero Card (`--r-xl: 20px`, uniform `16px` padding, `.pd-highlight-card`)
 */
export function HighlightCard({
  eyebrow,
  title,
  subtitle,
  gradient,
  accentDot,
  artwork,
  action,
  className = '',
  style,
  ...rest
}: HighlightCardProps) {
  return (
    <div
      style={{
        borderRadius: 'var(--r-xl)',
        padding: '16px',
        background: gradient,
        ...style,
      }}
      className={`pd-highlight-card relative flex min-h-[212px] flex-col justify-between overflow-hidden text-white ${className}`}
      {...rest}
    >
      {artwork && (
        <div className="pointer-events-none absolute right-3 top-3 z-0">{artwork}</div>
      )}

      <div className="relative z-10 flex items-center gap-1.5">
        {accentDot && (
          <span
            className="h-2 w-2 rounded-full shrink-0"
            style={{ backgroundColor: accentDot }}
          />
        )}
        <span className="pd-micro text-white/85">{eyebrow}</span>
      </div>

      <div className="relative z-10 mt-auto pt-8">
        <h3 className="pd-display-md text-white truncate">{title}</h3>
        {subtitle && <p className="pd-caption mt-1 text-white/80 truncate">{subtitle}</p>}
        {action && <div className="mt-3">{action}</div>}
      </div>
    </div>
  );
}
