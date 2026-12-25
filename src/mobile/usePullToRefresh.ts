import { useRef, useState, type RefObject, type TouchEventHandler } from 'react';
import { hapticTap } from './mobileNative';

const PULL_THRESHOLD = 64;
const PULL_MAX = 108;

export interface PullToRefreshState {
  pullDist: number;
  ready: boolean;
  handlers: {
    onTouchStart: TouchEventHandler<HTMLElement>;
    onTouchMove: TouchEventHandler<HTMLElement>;
    onTouchEnd: TouchEventHandler<HTMLElement>;
    onTouchCancel: TouchEventHandler<HTMLElement>;
  };
}

/**
 * P1A Pull-to-Refresh bound to the locked `<main>` scroll container (`scrollTop <= 2`),
 * never `window.scrollY`. Fires a single light haptic when crossing the threshold.
 */
export function usePullToRefresh(
  scrollRef: RefObject<HTMLElement | null> | undefined,
  onRefresh: () => unknown,
): PullToRefreshState {
  const [pullDist, setPullDist] = useState(0);
  const startYRef = useRef<number | null>(null);
  const crossedRef = useRef(false);

  const reset = () => {
    startYRef.current = null;
    crossedRef.current = false;
    setPullDist(0);
  };

  const onTouchStart: TouchEventHandler<HTMLElement> = (e) => {
    const top = scrollRef?.current ? scrollRef.current.scrollTop : 0;
    if (top <= 2) {
      startYRef.current = e.touches[0]?.clientY ?? null;
      crossedRef.current = false;
    } else {
      startYRef.current = null;
    }
  };

  const onTouchMove: TouchEventHandler<HTMLElement> = (e) => {
    if (startYRef.current === null) return;
    const top = scrollRef?.current ? scrollRef.current.scrollTop : 0;
    if (top > 2) {
      reset();
      return;
    }
    const rawDy = (e.touches[0]?.clientY ?? 0) - startYRef.current;
    if (rawDy <= 0) {
      if (pullDist !== 0) setPullDist(0);
      return;
    }
    // Gentle resistance curve
    const damped = Math.min(PULL_MAX, rawDy * 0.55);
    setPullDist(damped);
    if (damped >= PULL_THRESHOLD && !crossedRef.current) {
      crossedRef.current = true;
      hapticTap();
    } else if (damped < PULL_THRESHOLD && crossedRef.current) {
      crossedRef.current = false;
    }
  };

  const onTouchEnd: TouchEventHandler<HTMLElement> = () => {
    const shouldRefresh = pullDist >= PULL_THRESHOLD;
    reset();
    if (shouldRefresh) {
      void onRefresh();
    }
  };

  return {
    pullDist,
    ready: pullDist >= PULL_THRESHOLD,
    handlers: {
      onTouchStart,
      onTouchMove,
      onTouchEnd,
      onTouchCancel: reset,
    },
  };
}
