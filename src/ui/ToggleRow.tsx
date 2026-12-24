import type { ReactNode } from 'react';
import { Icon } from './Icon';
import { Toggle } from './Toggle';

export interface ToggleRowProps {
  title: string;
  description?: ReactNode;
  icon?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  className?: string;
}

export function ToggleRow({
  title,
  description,
  icon,
  checked,
  onChange,
  disabled = false,
  className = '',
}: ToggleRowProps) {
  return (
    <div
      onClick={() => {
        if (!disabled) onChange(!checked);
      }}
      style={{ borderRadius: 'var(--r-md)' }}
      className={`flex items-center justify-between gap-4 px-3.5 py-3 transition-colors ${
        disabled
          ? 'cursor-not-allowed opacity-50'
          : 'cursor-pointer hover:bg-[var(--pd-surface-3)]/55'
      } ${className}`}
    >
      <div className="flex min-w-0 items-start gap-3">
        {icon && (
          <Icon
            name={icon}
            size={20}
            filled={checked}
            className="mt-0.5 text-[var(--pd-ink-2)]"
          />
        )}
        <div className="min-w-0">
          <div className="pd-body-md font-medium text-[var(--pd-ink-1)]">{title}</div>
          {description && (
            <div className="pd-caption mt-0.5 text-[var(--pd-ink-2)]">{description}</div>
          )}
        </div>
      </div>

      <div onClick={(e) => e.stopPropagation()} className="shrink-0">
        <Toggle checked={checked} onChange={onChange} disabled={disabled} aria-label={title} />
      </div>
    </div>
  );
}
