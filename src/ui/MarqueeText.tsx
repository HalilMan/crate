import {
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';

export interface MarqueeTextProps {
  as?: 'span' | 'p' | 'h1' | 'h2' | 'h3' | 'div';
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  title?: string;
}

/**
 * PD1 / P1A Auto-Scroll Marquee Text:
 * - Renders plain single-line text when it fits cleanly.
 * - When text overflows its container, applies a smooth right-edge fade mask
 *   and gently glides back and forth after a calm reading pause.
 * - Automatically disables motion under OS `prefers-reduced-motion` or PD1
 *   `data-pd-reduce-motion="true"` while keeping the clean fade mask.
 */
export function MarqueeText({
  as: Tag = 'span',
  children,
  className = '',
  style,
  title,
}: MarqueeTextProps) {
  const hostRef = useRef<HTMLElement | null>(null);
  const trackRef = useRef<HTMLSpanElement | null>(null);
  const [overflowPx, setOverflowPx] = useState(0);

  useLayoutEffect(() => {
    const host = hostRef.current;
    const track = trackRef.current;
    if (!host || !track) return;

    const measure = () => {
      const hostW = host.clientWidth;
      const trackW = track.scrollWidth;
      const diff = Math.ceil(trackW - hostW);
      const next = diff > 2 ? diff : 0;
      setOverflowPx((prev) => (prev === next ? prev : next));
    };

    measure();

    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(host);
    ro.observe(track);
    return () => ro.disconnect();
  }, [children]);

  const hasOverflow = overflowPx > 0;
  const shiftPx = hasOverflow ? overflowPx + 16 : 0;
  const durationSec = hasOverflow ? Math.max(8, Math.min(20, 5 + shiftPx / 24)) : 0;

  const mergedStyle: CSSProperties = hasOverflow
    ? {
        ...style,
        ['--pd-marquee-shift' as string]: `${shiftPx}px`,
        ['--pd-marquee-dur' as string]: `${durationSec.toFixed(2)}s`,
      }
    : { ...style };

  return (
    <Tag
      ref={hostRef as never}
      data-overflow={hasOverflow ? 'true' : 'false'}
      title={title}
      style={mergedStyle}
      className={`pd-marquee-host ${className}`}
    >
      <span ref={trackRef} className="pd-marquee-track">
        {children}
      </span>
    </Tag>
  );
}
