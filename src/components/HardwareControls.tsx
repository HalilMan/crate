import { useEffect, useRef, useState } from 'react';
import { CaretDown, Check } from '@phosphor-icons/react';

export function Toggle({
  checked,
  onChange,
  disabled,
  ariaLabel,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  ariaLabel?: string;
}) {
  return (
    <span className="relative inline-flex shrink-0 items-center">
      <input
        type="checkbox"
        role="switch"
        aria-checked={checked}
        aria-label={ariaLabel}
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="peer sr-only"
      />
      <span
        aria-hidden="true"
        className={`relative inline-flex h-[22px] w-10 items-center rounded-full border transition-colors duration-150 peer-focus-visible:ring-2 peer-focus-visible:ring-accent/50 peer-focus-visible:ring-offset-1 peer-focus-visible:ring-offset-desk ${
          checked
            ? 'border-accent/60 bg-accent'
            : 'border-hairline-strong bg-canvas'
        }`}
      >
        <span
          className={`pointer-events-none inline-block h-4 w-4 rounded-full shadow-sm transition-transform duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            checked
              ? 'translate-x-[20px] bg-accent-ink'
              : 'translate-x-[2px] bg-ink-2'
          }`}
        />
      </span>
    </span>
  );
}

export function ToggleRow({
  label,
  description,
  checked,
  onChange,
  disabled,
}: {
  label: string;
  description: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label
      className={`flex cursor-pointer items-center justify-between gap-4 rounded-[8px] border border-hairline bg-desk px-3.5 py-3 transition-colors hover:border-hairline-strong ${
        disabled ? 'pointer-events-none opacity-60' : ''
      }`}
    >
      <div className="min-w-0">
        <p className="text-[13px] font-medium text-ink">{label}</p>
        <p className="mt-0.5 text-[12px] leading-snug text-ink-2">{description}</p>
      </div>
      <Toggle checked={checked} onChange={onChange} disabled={disabled} ariaLabel={label} />
    </label>
  );
}

export interface SelectOption<T extends string | number> {
  value: T;
  label: string;
}

export function SelectDropdown<T extends string | number>({
  value,
  onChange,
  options,
  ariaLabel,
  surface = 'canvas',
  className = '',
}: {
  value: T;
  onChange: (next: T) => void;
  options: ReadonlyArray<SelectOption<T>>;
  ariaLabel?: string;
  surface?: 'canvas' | 'rail';
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const selected = options.find((o) => o.value === value) ?? options[0];

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open]);

  const surfaceCls = surface === 'rail' ? 'bg-rail' : 'bg-canvas';

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => setOpen((v) => !v)}
        className={`crate-press flex h-[34px] w-full items-center justify-between gap-1.5 rounded-[6px] border ${surfaceCls} px-3 text-left text-[13px] font-medium text-ink transition-colors focus:outline-none ${
          open
            ? 'border-accent/60 ring-1 ring-accent/25'
            : 'border-hairline hover:border-hairline-strong focus:border-accent/60'
        }`}
      >
        <span className="truncate">{selected?.label ?? ''}</span>
        <CaretDown
          size={14}
          weight="regular"
          className={`shrink-0 text-muted transition-transform duration-150 ${
            open ? 'rotate-180 text-ink' : ''
          }`}
        />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label={ariaLabel}
          className="absolute left-0 top-full z-30 mt-1 min-w-full w-max overflow-hidden rounded-[8px] border border-hairline-strong bg-rail p-1 shadow-lg"
        >
          {options.map((opt) => {
            const active = opt.value === value;
            return (
              <button
                key={String(opt.value)}
                type="button"
                role="option"
                aria-selected={active}
                onClick={() => {
                  onChange(opt.value);
                  setOpen(false);
                }}
                className={`flex h-7 w-full items-center justify-between gap-3 rounded-[4px] px-2.5 text-left text-[12.5px] whitespace-nowrap transition-colors ${
                  active
                    ? 'bg-hover font-medium text-ink'
                    : 'text-ink-2 hover:bg-hover/70 hover:text-ink'
                }`}
              >
                <span className="truncate">{opt.label}</span>
                {active && <Check size={14} weight="regular" className="shrink-0 text-accent" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
