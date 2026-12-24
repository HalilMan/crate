import { CONTROL_SIZE_MAP, type ControlSize } from './Button';
import { Icon } from './Icon';

export interface SegmentedOption<T extends string> {
  value: T;
  label?: string;
  icon?: string;
  badge?: number | string;
  tooltip?: string;
  ariaLabel?: string;
}

export interface SegmentedProps<T extends string> {
  value: T;
  options: SegmentedOption<T>[];
  onChange: (value: T) => void;
  size?: ControlSize;
  fullWidth?: boolean;
  className?: string;
  'aria-label'?: string;
}

/**
 * PD1 True Concentric Pill-in-Pill Segmented Control:
 * - Outer track: `--r-pill`, uniform `4px` padding
 * - Active thumb: `--r-pill`, full inner height (`100%`)
 */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  size = 'md',
  fullWidth = false,
  className = '',
  'aria-label': ariaLabel,
}: SegmentedProps<T>) {
  const spec = CONTROL_SIZE_MAP[size];

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      style={{
        height: spec.height,
        borderRadius: 'var(--r-pill)',
        backgroundColor: 'var(--pd-surface-2)',
        border: '1px solid var(--pd-hairline)',
        padding: '4px',
      }}
      className={`inline-flex shrink-0 items-center gap-0.5 ${fullWidth ? 'w-full' : ''} ${className}`}
    >
      {options.map((opt) => {
        const active = opt.value === value;
        const iconOnly = !opt.label && Boolean(opt.icon);
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            aria-label={opt.ariaLabel ?? opt.tooltip ?? opt.label}
            data-pd-tooltip={opt.tooltip}
            onClick={() => onChange(opt.value)}
            style={{
              height: '100%',
              width: iconOnly && !fullWidth ? `calc(${spec.height} - 8px)` : undefined,
              borderRadius: 'var(--r-pill)',
              fontSize: spec.fontSize,
              backgroundColor: active ? 'var(--pd-surface-3)' : 'transparent',
              color: active ? 'var(--pd-ink-1)' : 'var(--pd-ink-2)',
              boxShadow: active ? '0 1px 3px rgba(0, 0, 0, 0.18)' : 'none',
            }}
            className={`pd-press inline-flex items-center justify-center gap-1.5 font-medium whitespace-nowrap cursor-pointer transition-[background-color,color,box-shadow] ${
              iconOnly ? 'px-0' : 'px-3'
            } ${fullWidth ? 'flex-1' : ''} ${!active ? 'hover:text-[var(--pd-ink-1)]' : ''}`}
          >
            {opt.icon && <Icon name={opt.icon} size={spec.iconSize - 2} filled={active} />}
            {opt.label && <span>{opt.label}</span>}
            {opt.badge !== undefined && (
              <span
                style={{
                  borderRadius: 'var(--r-pill)',
                  backgroundColor: active ? 'var(--pd-accent-soft)' : 'var(--pd-surface-3)',
                  color: active ? 'var(--pd-accent)' : 'var(--pd-ink-3)',
                }}
                className="pd-micro pd-tabular inline-flex h-[18px] min-w-[18px] items-center justify-center px-1.5"
              >
                {opt.badge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
