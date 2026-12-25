import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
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
  const containerRef = useRef<HTMLDivElement | null>(null);
  const btnRefs = useRef<Map<T, HTMLButtonElement | null>>(new Map());
  const hasMeasuredRef = useRef(false);
  const [thumb, setThumb] = useState<{ left: number; width: number; ready: boolean; animate: boolean }>({
    left: 0,
    width: 0,
    ready: false,
    animate: false,
  });

  const measure = useCallback(
    (allowAnimate: boolean) => {
      const btn = btnRefs.current.get(value);
      if (!btn) {
        setThumb((prev) => (prev.ready ? { ...prev, ready: false } : prev));
        return;
      }
      const left = btn.offsetLeft;
      const width = btn.offsetWidth;
      if (width <= 0) return;
      const shouldAnimate = allowAnimate && hasMeasuredRef.current;
      hasMeasuredRef.current = true;
      setThumb((prev) =>
        prev.ready && prev.left === left && prev.width === width && prev.animate === shouldAnimate
          ? prev
          : { left, width, ready: true, animate: shouldAnimate },
      );
    },
    [value],
  );

  useLayoutEffect(() => {
    measure(true);
  }, [measure, options, size, fullWidth]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => measure(false));
    ro.observe(container);
    return () => ro.disconnect();
  }, [measure]);

  return (
    <div
      ref={containerRef}
      role="tablist"
      aria-label={ariaLabel}
      style={{
        height: spec.height,
        borderRadius: 'var(--r-pill)',
        backgroundColor: 'var(--pd-surface-2)',
        border: '1px solid var(--pd-hairline)',
        padding: '4px',
      }}
      className={`pd-scrollbar-none relative inline-flex max-w-full shrink-0 items-center gap-0.5 overflow-x-auto overflow-y-hidden ${fullWidth ? 'w-full' : ''} ${className}`}
    >
      {thumb.ready && (
        <span
          aria-hidden="true"
          style={{
            position: 'absolute',
            top: '4px',
            bottom: '4px',
            left: '0px',
            width: `${thumb.width}px`,
            transform: `translateX(${thumb.left}px)`,
            borderRadius: 'var(--r-pill)',
            backgroundColor: 'var(--pd-surface-3)',
            boxShadow: '0 1px 3px rgba(0, 0, 0, 0.18)',
            transition: thumb.animate
              ? 'transform var(--pd-dur-spring) var(--pd-ease-spring), width var(--pd-dur-spring) var(--pd-ease-spring)'
              : 'none',
          }}
          className="pointer-events-none z-0"
        />
      )}
      {options.map((opt) => {
        const active = opt.value === value;
        const iconOnly = !opt.label && Boolean(opt.icon);
        return (
          <button
            key={opt.value}
            ref={(el) => {
              if (el) btnRefs.current.set(opt.value, el);
              else btnRefs.current.delete(opt.value);
            }}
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
              fontSize: fullWidth && options.length >= 4 && size === 'lg' ? '13px' : spec.fontSize,
              backgroundColor: 'transparent',
              color: active ? 'var(--pd-ink-1)' : 'var(--pd-ink-2)',
            }}
            className={`pd-press relative z-[1] inline-flex shrink-0 items-center justify-center font-medium whitespace-nowrap cursor-pointer transition-colors ${
              iconOnly
                ? 'px-0'
                : fullWidth
                  ? options.length >= 4
                    ? 'gap-1 px-2'
                    : 'gap-1 px-2.5'
                  : 'gap-1.5 px-3'
            } ${fullWidth ? 'flex-auto' : ''} ${!active ? 'hover:text-[var(--pd-ink-1)]' : ''}`}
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
                className="pd-micro pd-tabular inline-flex h-[18px] min-w-[18px] shrink-0 items-center justify-center px-1"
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
