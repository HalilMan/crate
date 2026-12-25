import { useRef, useState, type CSSProperties, type TouchEvent } from 'react';

function isReducedMotion(): boolean {
  if (typeof window === 'undefined') return false;
  if (document.documentElement.dataset.pdReduceMotion === 'true') return true;
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

/**
 * Lightweight horizontal carousel overscroll resistance for P1A mobile rails.
 * Adds subtle asymptotic rubber-band pull past the start or end edge and
 * snaps smoothly back on release without interfering with vertical scroll or taps.
 */
export function useElasticRail(options?: { maxPull?: number }) {
  const maxPull = options?.maxPull ?? 36;
  const railRef = useRef<HTMLDivElement | null>(null);
  const [offsetX, setOffsetX] = useState(0);
  const [pulling, setPulling] = useState(false);

  const gestureRef = useRef<{
    startX: number;
    startY: number;
    axis: 'none' | 'x' | 'y';
    edgeAnchorX: number | null;
    edgeDir: -1 | 0 | 1;
  } | null>(null);

  const onTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    if (isReducedMotion()) return;
    const t = e.touches[0];
    if (!t) return;
    gestureRef.current = {
      startX: t.clientX,
      startY: t.clientY,
      axis: 'none',
      edgeAnchorX: null,
      edgeDir: 0,
    };
  };

  const onTouchMove = (e: TouchEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    const el = railRef.current;
    const t = e.touches[0];
    if (!g || !el || !t) return;

    const totalDx = t.clientX - g.startX;
    const totalDy = t.clientY - g.startY;

    if (g.axis === 'none') {
      if (Math.abs(totalDx) < 6 && Math.abs(totalDy) < 6) return;
      g.axis = Math.abs(totalDx) >= Math.abs(totalDy) ? 'x' : 'y';
    }
    if (g.axis !== 'x') return;

    const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
    const atStart = el.scrollLeft <= 1;
    const atEnd = el.scrollLeft >= maxScroll - 1;

    if (atStart && totalDx > 0) {
      if (g.edgeDir !== 1 || g.edgeAnchorX === null) {
        g.edgeDir = 1;
        g.edgeAnchorX = t.clientX;
      }
      const over = Math.max(0, t.clientX - g.edgeAnchorX);
      if (over > 0) {
        const damped = maxPull * (1 - Math.exp(-over / 110));
        setPulling(true);
        setOffsetX(damped);
      }
    } else if (atEnd && totalDx < 0) {
      if (g.edgeDir !== -1 || g.edgeAnchorX === null) {
        g.edgeDir = -1;
        g.edgeAnchorX = t.clientX;
      }
      const over = Math.max(0, g.edgeAnchorX - t.clientX);
      if (over > 0) {
        const damped = -maxPull * (1 - Math.exp(-over / 110));
        setPulling(true);
        setOffsetX(damped);
      }
    } else if (g.edgeDir !== 0) {
      g.edgeDir = 0;
      g.edgeAnchorX = null;
      setPulling(false);
      setOffsetX(0);
    }
  };

  const reset = () => {
    gestureRef.current = null;
    setPulling(false);
    setOffsetX(0);
  };

  const railStyle: CSSProperties = {
    transform: offsetX !== 0 ? `translate3d(${offsetX.toFixed(1)}px, 0, 0)` : undefined,
    transition: pulling ? 'none' : 'transform 320ms cubic-bezier(0.22, 1.15, 0.36, 1)',
    willChange: pulling || offsetX !== 0 ? 'transform' : undefined,
  };

  return {
    railRef,
    railStyle,
    railHandlers: {
      onTouchStart,
      onTouchMove,
      onTouchEnd: reset,
      onTouchCancel: reset,
    },
  };
}
