import { useEffect, useRef, useState } from 'react';
import { CONTROL_SIZE_MAP, type ControlSize } from './Button';
import { Icon } from './Icon';
import { usePresence } from './usePresence';

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  icon?: string;
  description?: string;
  disabled?: boolean;
}

export interface SelectProps<T extends string = string> {
  value: T;
  options: SelectOption<T>[];
  onChange: (value: T) => void;
  size?: ControlSize;
  placeholder?: string;
  disabled?: boolean;
  align?: 'left' | 'right';
  className?: string;
  'aria-label'?: string;
}

export function Select<T extends string = string>({
  value,
  options,
  onChange,
  size = 'md',
  placeholder = 'Select…',
  disabled = false,
  align = 'left',
  className = '',
  'aria-label': ariaLabel,
}: SelectProps<T>) {
  const [open, setOpen] = useState(false);
  const { mounted, closing } = usePresence(open, 150);
  const [activeIdx, setActiveIdx] = useState(-1);
  const activeIdxRef = useRef(-1);
  activeIdxRef.current = activeIdx;
  const containerRef = useRef<HTMLDivElement>(null);
  const spec = CONTROL_SIZE_MAP[size];

  const current = options.find((o) => o.value === value);

  useEffect(() => {
    if (!open) return;
    const selectedIdx = options.findIndex((o) => o.value === value && !o.disabled);
    setActiveIdx(selectedIdx);

    const onDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      const enabledIndices = options
        .map((o, idx) => (!o.disabled ? idx : -1))
        .filter((idx) => idx >= 0);

      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
        return;
      }
      if (enabledIndices.length === 0) return;

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIdx((prev) => {
          const pos = enabledIndices.indexOf(prev);
          return enabledIndices[(pos + 1) % enabledIndices.length];
        });
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIdx((prev) => {
          const pos = enabledIndices.indexOf(prev);
          return enabledIndices[(pos - 1 + enabledIndices.length) % enabledIndices.length];
        });
      } else if (e.key === 'Home') {
        e.preventDefault();
        setActiveIdx(enabledIndices[0]);
      } else if (e.key === 'End') {
        e.preventDefault();
        setActiveIdx(enabledIndices[enabledIndices.length - 1]);
      } else if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        const opt = options[activeIdxRef.current];
        if (opt && !opt.disabled) {
          onChange(opt.value);
          setOpen(false);
        }
      }
    };

    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, options, value, onChange]);

  return (
    <div ref={containerRef} className={`relative inline-block ${className}`}>
      <button
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => {
          if (!disabled) setOpen((o) => !o);
        }}
        style={{
          height: spec.height,
          paddingLeft: '12px',
          paddingRight: '10px',
          fontSize: spec.fontSize,
          borderRadius: spec.radius,
          backgroundColor: 'var(--pd-surface-2)',
          border: '1px solid var(--pd-hairline-strong)',
          color: current ? 'var(--pd-ink-1)' : 'var(--pd-ink-3)',
        }}
        className={`pd-press inline-flex min-w-[144px] w-full items-center justify-between gap-2 font-medium ${
          disabled ? 'cursor-not-allowed opacity-45' : 'cursor-pointer hover:border-[var(--pd-ink-3)]'
        }`}
      >
        <span className="inline-flex min-w-0 items-center gap-2">
          {current?.icon && <Icon name={current.icon} size={spec.iconSize - 2} />}
          <span className="truncate">{current?.label ?? placeholder}</span>
        </span>
        <Icon
          name="expand_more"
          size={spec.iconSize - 2}
          className={`text-[var(--pd-ink-2)] transition-transform duration-150 ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {mounted && (
        <div
          role="listbox"
          onMouseLeave={() => setActiveIdx(-1)}
          style={{
            borderRadius: 'var(--r-lg)',
            padding: '8px',
          }}
          className={`pd-glass ${
            closing ? 'pd-pop-out pointer-events-none' : 'pd-pop-in'
          } absolute top-[calc(100%+6px)] z-50 flex max-h-72 min-w-full w-max max-w-[280px] flex-col gap-0.5 overflow-y-auto ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          {options.map((opt, idx) => {
            const selected = opt.value === value;
            const highlighted = idx === activeIdx;
            return (
              <button
                key={opt.value}
                type="button"
                role="option"
                aria-selected={selected}
                disabled={opt.disabled}
                onMouseEnter={() => {
                  if (!opt.disabled) setActiveIdx(idx);
                }}
                onClick={() => {
                  if (opt.disabled) return;
                  onChange(opt.value);
                  setOpen(false);
                }}
                style={{
                  borderRadius: 'var(--r-sm)',
                  backgroundColor: selected
                    ? 'var(--pd-accent-soft)'
                    : highlighted
                      ? 'var(--pd-glass-hover)'
                      : 'transparent',
                  color: opt.disabled
                    ? 'var(--pd-ink-3)'
                    : selected
                      ? 'var(--pd-accent)'
                      : 'var(--pd-ink-1)',
                }}
                className={`flex min-h-8 items-center justify-between gap-2.5 px-2.5 py-1.5 text-left text-[13px] font-medium transition-colors ${
                  opt.disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'
                }`}
              >
                <span className="inline-flex min-w-0 items-center gap-2">
                  {opt.icon && <Icon name={opt.icon} size={18} filled={selected} />}
                  <span className="min-w-0">
                    <span className="block truncate">{opt.label}</span>
                    {opt.description && (
                      <span className="pd-micro block truncate text-[var(--pd-ink-3)] font-normal">
                        {opt.description}
                      </span>
                    )}
                  </span>
                </span>
                {selected && <Icon name="check" size={16} filled />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
