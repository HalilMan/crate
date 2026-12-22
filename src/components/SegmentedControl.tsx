import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
  icon?: ReactNode;
  badge?: number | string | null;
  tourId?: string;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  size = 'md',
  className = '',
}: {
  options: ReadonlyArray<SegmentOption<T>>;
  value: T;
  onChange: (value: T) => void;
  size?: 'sm' | 'md';
  className?: string;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const btnRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [indicator, setIndicator] = useState<{ left: number; width: number; ready: boolean }>({
    left: 0,
    width: 0,
    ready: false,
  });

  const measure = useCallback(() => {
    const btn = btnRefs.current[value];
    if (!btn) return;
    setIndicator({
      left: btn.offsetLeft,
      width: btn.offsetWidth,
      ready: true,
    });
  }, [value]);

  useLayoutEffect(() => {
    measure();
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(container);
    return () => ro.disconnect();
  }, [measure, options.length]);

  const containerCls = size === 'sm' ? 'h-7 p-0.5' : 'h-[34px] p-0.5';
  const padCls = size === 'sm' ? 'h-6 px-2.5 text-[12px]' : 'h-[28px] px-3 text-[13px]';

  return (
    <div
      ref={containerRef}
      className={`relative inline-flex items-center rounded-[6px] border border-hairline bg-canvas ${containerCls} ${className}`}
    >
      {indicator.ready && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-0.5 bottom-0.5 left-0 rounded-[4px] bg-desk ring-1 ring-hairline-strong transition-[transform,width] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]"
          style={{
            width: `${indicator.width}px`,
            transform: `translateX(${indicator.left}px)`,
          }}
        />
      )}
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            data-tour-id={opt.tourId}
            ref={(el) => {
              btnRefs.current[opt.value] = el;
            }}
            type="button"
            onClick={() => onChange(opt.value)}
            className={`crate-press relative z-10 inline-flex items-center gap-1.5 rounded-[4px] font-medium whitespace-nowrap transition-colors duration-140 ${padCls} ${
              active ? 'text-ink' : 'text-ink-2 hover:text-ink'
            }`}
          >
            {opt.icon}
            <span>{opt.label}</span>
            {opt.badge !== undefined && opt.badge !== null && (
              <span
                className={`rounded-[4px] px-1.5 py-0.5 font-mono-spec text-[10.5px] leading-none ${
                  active ? 'bg-hover text-ink' : 'bg-rail text-ink-2'
                }`}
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
