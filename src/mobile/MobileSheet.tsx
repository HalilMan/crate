import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { IconButton, usePresence } from '../ui';

export function MobileSheet({
  open,
  onClose,
  title,
  subtitle,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: ReactNode;
}) {
  const { mounted, closing } = usePresence(open, 180);
  const [dragY, setDragY] = useState(0);
  const [dragging, setDragging] = useState(false);
  const bodyScrollRef = useRef<HTMLDivElement | null>(null);
  const touchRef = useRef<{
    startY: number;
    startTime: number;
    fromHeader: boolean;
    active: boolean;
  } | null>(null);

  useEffect(() => {
    if (!open) {
      setDragY(0);
      setDragging(false);
      touchRef.current = null;
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!mounted) return null;

  const beginTouch = (e: React.TouchEvent, fromHeader: boolean) => {
    const y = e.touches[0]?.clientY ?? 0;
    const atTop = (bodyScrollRef.current?.scrollTop ?? 0) <= 0;
    if (!fromHeader && !atTop) {
      touchRef.current = null;
      return;
    }
    touchRef.current = {
      startY: y,
      startTime: performance.now(),
      fromHeader,
      active: fromHeader,
    };
    if (fromHeader) setDragging(true);
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    const cur = touchRef.current;
    if (!cur) return;
    const rawDy = (e.touches[0]?.clientY ?? 0) - cur.startY;

    if (!cur.active) {
      const atTop = (bodyScrollRef.current?.scrollTop ?? 0) <= 0;
      if (atTop && rawDy > 6) {
        cur.active = true;
        cur.startY = e.touches[0]?.clientY ?? cur.startY;
        cur.startTime = performance.now();
        setDragging(true);
      } else if (rawDy < -6) {
        // User is scrolling down inside the sheet body — release gesture tracking
        touchRef.current = null;
        return;
      } else {
        return;
      }
    }

    const activeDy = (e.touches[0]?.clientY ?? 0) - cur.startY;
    const nextY = activeDy < 0 ? activeDy * 0.2 : activeDy;
    setDragY(nextY);
  };

  const handleTouchEnd = () => {
    const cur = touchRef.current;
    if (!cur) return;
    const wasActive = cur.active;
    const elapsed = Math.max(1, performance.now() - cur.startTime);
    const velocity = dragY / elapsed;
    const shouldDismiss = wasActive && (dragY > 110 || (dragY > 36 && velocity > 0.55));
    touchRef.current = null;
    setDragging(false);
    setDragY(0);
    if (shouldDismiss) {
      onClose();
    }
  };

  const backdropAlpha = Math.max(0.14, 0.62 * (1 - Math.max(0, dragY) / 420));

  const sheet = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
      style={{ backgroundColor: `rgba(0, 0, 0, ${backdropAlpha.toFixed(2)})` }}
      className={`fixed inset-0 z-[95] flex items-end justify-center backdrop-blur-[2px] ${
        closing ? 'pd-backdrop-out pointer-events-none' : 'pd-backdrop-in'
      }`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        onTouchStart={(e) => beginTouch(e, false)}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={handleTouchEnd}
        style={{
          backgroundColor: 'var(--pd-surface-2)',
          borderTopLeftRadius: '28px',
          borderTopRightRadius: '28px',
          borderTop: '1px solid var(--pd-hairline-strong)',
          boxShadow: '0 -12px 36px rgba(0, 0, 0, 0.42)',
          transform: dragY !== 0 ? `translateY(${dragY.toFixed(1)}px)` : undefined,
          transition: dragging ? 'none' : 'transform 220ms var(--pd-ease-decel)',
        }}
        className={`${
          closing ? 'pd-sheet-out-bottom' : dragY === 0 && !dragging ? 'pd-sheet-in-bottom' : ''
        } flex max-h-[88dvh] w-full max-w-lg flex-col overflow-hidden`}
      >
        <div
          onTouchStart={(e) => {
            e.stopPropagation();
            beginTouch(e, true);
          }}
          className="shrink-0 touch-none select-none"
        >
          <div className="flex justify-center pt-2.5 pb-1">
            <span className="h-1 w-9 rounded-full bg-[var(--pd-ink-3)]/40" />
          </div>
          <div
            style={{ borderBottom: '1px solid var(--pd-hairline)' }}
            className="flex items-center justify-between gap-3 px-4 py-2.5"
          >
            <div className="min-w-0 pl-1">
              <h3
                style={{
                  fontFamily: 'var(--pd-font-display)',
                  fontSize: '18px',
                  lineHeight: 1.25,
                  fontWeight: 600,
                  letterSpacing: '-0.015em',
                }}
                className="truncate text-[var(--pd-ink-1)]"
              >
                {title}
              </h3>
              {subtitle && (
                <p className="pd-caption truncate text-[var(--pd-ink-2)]">{subtitle}</p>
              )}
            </div>
            <IconButton
              icon="close"
              size="lg"
              variant="ghost"
              pill
              onClick={onClose}
              label="Close"
            />
          </div>
        </div>
        <div
          ref={bodyScrollRef}
          style={{ paddingBottom: 'calc(var(--p1a-safe-bottom, 0px) + 20px)' }}
          className="pd-scrollbar-none min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain px-4 pt-4"
        >
          {children}
        </div>
      </div>
    </div>
  );

  if (typeof document === 'undefined') return sheet;
  return createPortal(sheet, document.body);
}
