import { useEffect, useRef, useState, type ReactNode } from 'react';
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
  const touchRef = useRef<{ startY: number; startTime: number } | null>(null);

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

  const handleTouchStart = (e: React.TouchEvent) => {
    const y = e.touches[0]?.clientY ?? 0;
    touchRef.current = { startY: y, startTime: performance.now() };
    setDragging(true);
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (!touchRef.current) return;
    const rawDy = (e.touches[0]?.clientY ?? 0) - touchRef.current.startY;
    const nextY = rawDy < 0 ? rawDy * 0.2 : rawDy;
    setDragY(nextY);
  };

  const handleTouchEnd = () => {
    if (!touchRef.current) return;
    const elapsed = Math.max(1, performance.now() - touchRef.current.startTime);
    const velocity = dragY / elapsed;
    const shouldDismiss = dragY > 110 || (dragY > 36 && velocity > 0.55);
    touchRef.current = null;
    setDragging(false);
    if (shouldDismiss) {
      setDragY(0);
      onClose();
    } else {
      setDragY(0);
    }
  };

  const backdropAlpha = Math.max(0.15, 0.68 * (1 - Math.max(0, dragY) / 420));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
      style={{ backgroundColor: `rgba(0, 0, 0, ${backdropAlpha.toFixed(2)})` }}
      className={`fixed inset-0 z-[80] flex items-end justify-center backdrop-blur-sm ${
        closing ? 'pd-backdrop-out pointer-events-none' : 'pd-backdrop-in'
      }`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          borderTopLeftRadius: 'var(--r-xl)',
          borderTopRightRadius: 'var(--r-xl)',
          transform: dragY !== 0 ? `translateY(${dragY.toFixed(1)}px)` : undefined,
          transition: dragging ? 'none' : 'transform 220ms cubic-bezier(0.2, 0.9, 0.2, 1)',
        }}
        className={`pd-glass ${
          closing ? 'pd-sheet-out-bottom' : dragY === 0 && !dragging ? 'pd-sheet-in-bottom' : ''
        } flex max-h-[88dvh] w-full max-w-lg flex-col overflow-hidden safe-bottom`}
      >
        <div
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onTouchCancel={handleTouchEnd}
          className="touch-none select-none"
        >
          <div className="flex justify-center pt-2.5 pb-1">
            <span className="h-1 w-10 rounded-full bg-[var(--pd-ink-3)]/45" />
          </div>
          <div
            style={{ borderBottom: '1px solid var(--pd-hairline)' }}
            className="flex shrink-0 items-center justify-between gap-3 px-5 py-3"
          >
            <div className="min-w-0">
              <h3 className="pd-heading-sm truncate text-[var(--pd-ink-1)]">{title}</h3>
              {subtitle && (
                <p className="pd-caption truncate text-[var(--pd-ink-2)]">{subtitle}</p>
              )}
            </div>
            <IconButton
              icon="close"
              size="sm"
              variant="secondary"
              onClick={onClose}
              label="Close"
            />
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
      </div>
    </div>
  );
}
