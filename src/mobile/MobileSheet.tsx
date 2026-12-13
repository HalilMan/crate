import { useEffect, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { hapticTap } from './mobileNative';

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

  if (!open) return null;

  const handleTouchStart = (e: React.TouchEvent) => {
    const y = e.touches[0]?.clientY ?? 0;
    touchRef.current = { startY: y, startTime: performance.now() };
    setDragging(true);
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (!touchRef.current) return;
    const rawDy = (e.touches[0]?.clientY ?? 0) - touchRef.current.startY;
    // Rubber-band resistance when pulling upward; 1:1 follow downward
    const nextY = rawDy < 0 ? rawDy * 0.2 : rawDy;
    setDragY(nextY);
  };

  const handleTouchEnd = () => {
    if (!touchRef.current) return;
    const elapsed = Math.max(1, performance.now() - touchRef.current.startTime);
    const velocity = dragY / elapsed; // px per ms
    const shouldDismiss = dragY > 110 || (dragY > 36 && velocity > 0.55);
    touchRef.current = null;
    setDragging(false);
    if (shouldDismiss) {
      hapticTap();
      setDragY(0);
      onClose();
    } else {
      setDragY(0);
    }
  };

  const backdropAlpha = Math.max(0.15, 0.75 * (1 - Math.max(0, dragY) / 420));

  return (
    <div
      onClick={onClose}
      style={{ backgroundColor: `rgba(0, 0, 0, ${backdropAlpha.toFixed(2)})` }}
      className="crate-backdrop-in fixed inset-0 z-[80] flex items-end justify-center backdrop-blur-sm"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          transform: dragY !== 0 ? `translateY(${dragY.toFixed(1)}px)` : undefined,
          transition: dragging ? 'none' : 'transform 200ms cubic-bezier(0.22, 1, 0.36, 1)',
        }}
        className="crate-sheet-in flex max-h-[88dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl border-t border-x border-[#f3efe6]/[0.12] bg-[#151412] shadow-2xl safe-bottom"
      >
        <div
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onTouchCancel={handleTouchEnd}
          className="touch-none select-none"
        >
          <div className="flex justify-center pt-2.5 pb-1">
            <span className="h-1 w-10 rounded-full bg-[#f3efe6]/20" />
          </div>
          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[#f3efe6]/[0.08] px-5 py-3">
            <div className="min-w-0">
              <h3 className="truncate text-[16px] font-semibold tracking-[-0.02em] text-[#f3efe6]">
                {title}
              </h3>
              {subtitle && (
                <p className="truncate font-mono-spec text-[11.5px] text-[#6e675e]">{subtitle}</p>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="crate-press flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#1b1917] text-[#a8a095]"
              aria-label="Close"
            >
              <X className="h-4.5 w-4.5" />
            </button>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
      </div>
    </div>
  );
}
