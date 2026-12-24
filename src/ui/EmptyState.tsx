import type { ReactNode } from 'react';
import { Icon } from './Icon';

export interface EmptyStateProps {
  icon?: string;
  title: string;
  description?: string;
  action?: ReactNode;
  className?: string;
}

export function EmptyState({
  icon = 'album',
  title,
  description,
  action,
  className = '',
}: EmptyStateProps) {
  return (
    <div
      style={{
        borderRadius: 'var(--r-xl)',
        backgroundColor: 'var(--pd-surface-1)',
      }}
      className={`flex flex-col items-center justify-center px-6 py-12 text-center ${className}`}
    >
      <div
        style={{
          borderRadius: 'var(--r-pill)',
          backgroundColor: 'var(--pd-surface-2)',
        }}
        className="mb-4 flex h-14 w-14 items-center justify-center text-[var(--pd-ink-2)]"
      >
        <Icon name={icon} size={28} />
      </div>
      <h3 className="pd-heading-sm text-[var(--pd-ink-1)]">{title}</h3>
      {description && (
        <p className="pd-body-sm mt-1.5 max-w-md text-[var(--pd-ink-2)]">{description}</p>
      )}
      {action && <div className="mt-5 flex items-center gap-2">{action}</div>}
    </div>
  );
}
