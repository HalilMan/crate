import { useCallback, useEffect, useRef, useState, type MouseEvent, type PointerEvent } from 'react';
import { hapticTap } from './mobileNative';

const LONG_PRESS_HINT_KEY = 'crate.p1a.longpress.hint.seen.v1';

export function hasSeenLongPressHint(): boolean {
  try {
    return localStorage.getItem(LONG_PRESS_HINT_KEY) === '1';
  } catch {
    return false;
  }
}

export function markLongPressHintSeen(): void {
  try {
    localStorage.setItem(LONG_PRESS_HINT_KEY, '1');
  } catch {
    // ignore storage errors
  }
}

export interface UseLongPressOptions {
  delayMs?: number;
  moveThresholdPx?: number;
  disabled?: boolean;
  onLongPress: () => void;
}

export interface LongPressHandlers {
  onPointerDown: (e: PointerEvent) => void;
  onPointerMove: (e: PointerEvent) => void;
  onPointerUp: () => void;
  onPointerCancel: () => void;
  onPointerLeave: () => void;
  onContextMenu: (e: MouseEvent) => void;
}

/**
 * P1A 450ms Long-Press Gesture Hook
 * - Cancels cleanly when the finger drifts/scrolls (> moveThresholdPx)
 * - Fires subtle light haptic pulse + callback on hold
 * - Includes desktop `onContextMenu` fallback for browser testing
 * - Exposes `consumeLongPress()` so a row's tap `onClick` ignores the release after hold
 */
export function useLongPress({
  delayMs = 450,
  moveThresholdPx = 10,
  disabled = false,
  onLongPress,
}: UseLongPressOptions): {
  pressing: boolean;
  handlers: LongPressHandlers;
  consumeLongPress: () => boolean;
} {
  const [pressing, setPressing] = useState(false);
  const timerRef = useRef<number | null>(null);
  const startRef = useRef<{ x: number; y: number } | null>(null);
  const firedRef = useRef(false);
  const callbackRef = useRef(onLongPress);
  callbackRef.current = onLongPress;

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    startRef.current = null;
    setPressing(false);
  }, []);

  useEffect(() => clearTimer, [clearTimer]);

  const onPointerDown = useCallback(
    (e: PointerEvent) => {
      if (disabled) return;
      // Ignore secondary/right mouse buttons (handled by onContextMenu)
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      // Do not hijack presses starting on nested interactive buttons
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-longpress-ignore="true"]')) return;

      firedRef.current = false;
      startRef.current = { x: e.clientX, y: e.clientY };
      setPressing(true);

      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        startRef.current = null;
        firedRef.current = true;
        setPressing(false);
        hapticTap();
        markLongPressHintSeen();
        callbackRef.current();
      }, delayMs);
    },
    [disabled, delayMs],
  );

  const onPointerMove = useCallback(
    (e: PointerEvent) => {
      const start = startRef.current;
      if (!start) return;
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      if (Math.hypot(dx, dy) > moveThresholdPx) {
        clearTimer();
      }
    },
    [moveThresholdPx, clearTimer],
  );

  const onContextMenu = useCallback(
    (e: MouseEvent) => {
      if (disabled) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-longpress-ignore="true"]')) return;
      e.preventDefault();
      clearTimer();
      firedRef.current = true;
      markLongPressHintSeen();
      callbackRef.current();
    },
    [disabled, clearTimer],
  );

  const consumeLongPress = useCallback(() => {
    if (firedRef.current) {
      firedRef.current = false;
      return true;
    }
    return false;
  }, []);

  return {
    pressing,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp: clearTimer,
      onPointerCancel: clearTimer,
      onPointerLeave: clearTimer,
      onContextMenu,
    },
    consumeLongPress,
  };
}
