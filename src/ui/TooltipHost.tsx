import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { isNativeMobile } from '../state/connection';

interface ActiveTooltip {
  text: string;
  anchor: HTMLElement;
  anchorMode: 'cursor' | 'element';
}

const SHOW_DELAY_MS = 500;
const SKIP_DELAY_WINDOW_MS = 400;
const EXIT_DURATION_MS = 100;
const VIEWPORT_PAD = 8;
const CURSOR_OFFSET_PX = 12;
const ELEMENT_OFFSET_PX = 8;

function computeCursorPosition(
  pointerX: number,
  pointerY: number,
  tipWidth: number,
  tipHeight: number,
): { left: number; top: number } {
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  let left = pointerX + CURSOR_OFFSET_PX;
  if (left + tipWidth + VIEWPORT_PAD > vw) {
    left = pointerX - tipWidth - CURSOR_OFFSET_PX;
  }
  left = Math.max(VIEWPORT_PAD, Math.min(left, vw - tipWidth - VIEWPORT_PAD));

  let top = pointerY + CURSOR_OFFSET_PX;
  if (top + tipHeight + VIEWPORT_PAD > vh) {
    top = pointerY - tipHeight - CURSOR_OFFSET_PX;
  }
  top = Math.max(VIEWPORT_PAD, Math.min(top, vh - tipHeight - VIEWPORT_PAD));

  return { left: Math.round(left), top: Math.round(top) };
}

function computeElementPosition(
  anchorRect: DOMRect,
  tipWidth: number,
  tipHeight: number,
): { left: number; top: number } {
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  let left = anchorRect.left + anchorRect.width / 2 - tipWidth / 2;
  left = Math.max(VIEWPORT_PAD, Math.min(left, vw - tipWidth - VIEWPORT_PAD));

  let top = anchorRect.top - tipHeight - ELEMENT_OFFSET_PX;
  if (top < VIEWPORT_PAD) {
    top = anchorRect.bottom + ELEMENT_OFFSET_PX;
  }
  top = Math.max(VIEWPORT_PAD, Math.min(top, vh - tipHeight - VIEWPORT_PAD));

  return { left: Math.round(left), top: Math.round(top) };
}

/**
 * Global PD1 Frosted Tooltip Host
 * - Single `.pd-glass` tooltip (`Rethink Sans`, `12px`, rounded, viewport-clamped)
 * - Intercepts native `title` attributes on pointerover (migrating them to `data-pd-tooltip`)
 *   so Chromium's boxy OS tooltip never appears, and supports `data-pd-tooltip` directly
 * - Positions directly near the mouse cursor (+12px offset with viewport clamping) by default
 *   so tall elements like the sidebar resize bar show the tooltip right where the cursor is
 * - Supports optional `data-pd-tooltip-anchor="element"` override for tiny edge buttons
 * - 500ms warm-up hover delay with 400ms skip-delay cooldown (instant 0ms open when switching
 *   between tooltips back-to-back); hides immediately on click, scroll, keydown, or blur
 */
export function TooltipHost() {
  const [tip, setTip] = useState<ActiveTooltip | null>(null);
  const [visible, setVisible] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number }>({
    left: -9999,
    top: -9999,
  });
  const tipRef = useRef<HTMLDivElement | null>(null);
  const activeAnchorRef = useRef<HTMLElement | null>(null);
  const activeAnchorModeRef = useRef<'cursor' | 'element'>('cursor');
  const pointerRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const showTimerRef = useRef<number | null>(null);
  const hideTimerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const isTooltipOpenRef = useRef(false);
  const lastClosedAtRef = useRef(0);

  useEffect(() => {
    if (isNativeMobile()) return;

    const clearTimers = () => {
      if (showTimerRef.current !== null) {
        window.clearTimeout(showTimerRef.current);
        showTimerRef.current = null;
      }
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };

    const markClosedIfOpen = () => {
      if (isTooltipOpenRef.current) {
        isTooltipOpenRef.current = false;
        lastClosedAtRef.current = performance.now();
      }
    };

    const hideSmooth = () => {
      if (showTimerRef.current !== null) {
        window.clearTimeout(showTimerRef.current);
        showTimerRef.current = null;
      }
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      markClosedIfOpen();
      activeAnchorRef.current = null;
      setVisible(false);
      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
      }
      hideTimerRef.current = window.setTimeout(() => {
        hideTimerRef.current = null;
        setTip(null);
      }, EXIT_DURATION_MS);
    };

    const hideImmediate = () => {
      clearTimers();
      markClosedIfOpen();
      activeAnchorRef.current = null;
      setVisible(false);
      setTip(null);
    };

    const resolveTooltipAnchor = (
      start: EventTarget | null,
    ): { el: HTMLElement; text: string } | null => {
      let node = start instanceof HTMLElement ? start : null;
      while (node) {
        const nativeTitle = node.getAttribute('title');
        if (nativeTitle && nativeTitle.trim().length > 0) {
          const clean = nativeTitle.trim();
          node.setAttribute('data-pd-tooltip', clean);
          node.removeAttribute('title');
          return { el: node, text: clean };
        }
        const customTip = node.getAttribute('data-pd-tooltip');
        if (customTip && customTip.trim().length > 0) {
          return { el: node, text: customTip.trim() };
        }
        node = node.parentElement;
      }
      return null;
    };

    const scheduleShow = (match: { el: HTMLElement; text: string }, anchorMode: 'cursor' | 'element') => {
      const isWarm =
        isTooltipOpenRef.current ||
        (lastClosedAtRef.current > 0 &&
          performance.now() - lastClosedAtRef.current <= SKIP_DELAY_WINDOW_MS);

      clearTimers();
      activeAnchorRef.current = match.el;
      activeAnchorModeRef.current = anchorMode;
      setVisible(false);

      const reveal = () => {
        if (activeAnchorRef.current === match.el && match.el.isConnected) {
          const latest =
            match.el.getAttribute('title')?.trim() ||
            match.el.getAttribute('data-pd-tooltip')?.trim() ||
            '';
          if (match.el.hasAttribute('title')) {
            if (latest) match.el.setAttribute('data-pd-tooltip', latest);
            match.el.removeAttribute('title');
          }
          if (latest) {
            isTooltipOpenRef.current = true;
            setVisible(false);
            setTip({ text: latest, anchor: match.el, anchorMode });
          }
        }
      };

      if (isWarm) {
        reveal();
        return;
      }

      showTimerRef.current = window.setTimeout(() => {
        showTimerRef.current = null;
        reveal();
      }, SHOW_DELAY_MS);
    };

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      pointerRef.current = { x: e.clientX, y: e.clientY };

      const tipEl = tipRef.current;
      if (tipEl && activeAnchorRef.current && activeAnchorModeRef.current === 'cursor') {
        const rect = tipEl.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          const next = computeCursorPosition(e.clientX, e.clientY, rect.width, rect.height);
          tipEl.style.left = `${next.left}px`;
          tipEl.style.top = `${next.top}px`;
        }
      }
    };

    const onPointerOver = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      pointerRef.current = { x: e.clientX, y: e.clientY };

      const match = resolveTooltipAnchor(e.target);
      if (!match) {
        if (activeAnchorRef.current) {
          hideSmooth();
        }
        return;
      }

      if (activeAnchorRef.current === match.el) {
        return;
      }

      const anchorMode: 'cursor' | 'element' =
        match.el.getAttribute('data-pd-tooltip-anchor') === 'element' ? 'element' : 'cursor';
      scheduleShow(match, anchorMode);
    };

    const onPointerOut = (e: PointerEvent) => {
      const current = activeAnchorRef.current;
      if (!current) return;
      const related = e.relatedTarget as Node | null;
      if (related && current.contains(related)) return;
      hideSmooth();
    };

    const onFocusIn = (e: FocusEvent) => {
      const target = e.target instanceof HTMLElement ? e.target : null;
      if (!target || !target.matches(':focus-visible')) return;
      const match = resolveTooltipAnchor(target);
      if (!match) return;
      scheduleShow(match, 'element');
    };

    const onFocusOut = (e: FocusEvent) => {
      const current = activeAnchorRef.current;
      if (!current) return;
      const related = e.relatedTarget as Node | null;
      if (related && current.contains(related)) return;
      hideSmooth();
    };

    const onMouseLeaveDoc = () => hideSmooth();

    document.addEventListener('pointerover', onPointerOver, true);
    document.addEventListener('pointermove', onPointerMove, { capture: true, passive: true });
    document.addEventListener('pointerout', onPointerOut, true);
    document.addEventListener('focusin', onFocusIn, true);
    document.addEventListener('focusout', onFocusOut, true);
    document.addEventListener('pointerdown', hideImmediate, true);
    document.addEventListener('click', hideImmediate, true);
    document.addEventListener('contextmenu', hideImmediate, true);
    document.addEventListener('keydown', hideImmediate, true);
    document.addEventListener('scroll', hideImmediate, true);
    document.addEventListener('wheel', hideImmediate, { capture: true, passive: true });
    document.documentElement.addEventListener('mouseleave', onMouseLeaveDoc);
    window.addEventListener('blur', hideImmediate);
    window.addEventListener('resize', hideImmediate);

    return () => {
      clearTimers();
      document.removeEventListener('pointerover', onPointerOver, true);
      document.removeEventListener('pointermove', onPointerMove, true);
      document.removeEventListener('pointerout', onPointerOut, true);
      document.removeEventListener('focusin', onFocusIn, true);
      document.removeEventListener('focusout', onFocusOut, true);
      document.removeEventListener('pointerdown', hideImmediate, true);
      document.removeEventListener('click', hideImmediate, true);
      document.removeEventListener('contextmenu', hideImmediate, true);
      document.removeEventListener('keydown', hideImmediate, true);
      document.removeEventListener('scroll', hideImmediate, true);
      document.removeEventListener('wheel', hideImmediate, true);
      document.documentElement.removeEventListener('mouseleave', onMouseLeaveDoc);
      window.removeEventListener('blur', hideImmediate);
      window.removeEventListener('resize', hideImmediate);
    };
  }, []);

  useLayoutEffect(() => {
    if (!tip || !tipRef.current) return;
    if (!tip.anchor.isConnected) {
      isTooltipOpenRef.current = false;
      setVisible(false);
      setTip(null);
      return;
    }

    const tipRect = tipRef.current.getBoundingClientRect();
    const next =
      tip.anchorMode === 'element'
        ? computeElementPosition(
            tip.anchor.getBoundingClientRect(),
            tipRect.width,
            tipRect.height,
          )
        : computeCursorPosition(
            pointerRef.current.x,
            pointerRef.current.y,
            tipRect.width,
            tipRect.height,
          );

    setPos({ left: next.left, top: next.top });
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
    }
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      setVisible(true);
    });
  }, [tip]);

  if (!tip) return null;

  return (
    <div
      ref={tipRef}
      role="tooltip"
      style={{
        left: `${pos.left}px`,
        top: `${pos.top}px`,
        borderRadius: 'var(--r-sm)',
        color: 'var(--pd-ink-1)',
        opacity: visible ? 1 : 0,
        transform: visible ? 'translateY(0) scale(1)' : 'translateY(3px) scale(0.97)',
        transition: visible
          ? 'opacity 160ms var(--pd-ease-decel), transform 160ms var(--pd-ease-spring)'
          : `opacity ${EXIT_DURATION_MS}ms var(--pd-ease-decel), transform ${EXIT_DURATION_MS}ms var(--pd-ease-decel)`,
      }}
      className="pd-glass pd-caption pointer-events-none fixed z-[120] max-w-[260px] px-2.5 py-1.5 leading-snug select-none"
    >
      {tip.text}
    </div>
  );
}
