import { useEffect, type ReactNode } from 'react';
import { IconButton } from './IconButton';

export interface SheetProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  side?: 'right' | 'bottom';
  widthClass?: string;
  children: ReactNode;
  footer?: ReactNode;
}

export function Sheet({
  open,
  onClose,
  title,
  subtitle,
  side = 'right',
  widthClass = 'w-[min(460px,calc(100vw-24px))]',
  children,
  footer,
}: SheetProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, onClose]);

  if (!open) return null;

  const isBottom = side === 'bottom';

  return (
    <div
      onClick={onClose}
      className={`fixed inset-0 z-[80] flex bg-black/50 backdrop-blur-xs ${
        isBottom ? 'items-end justify-center p-3' : 'items-stretch justify-end p-3'
      }`}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        style={{ borderRadius: 'var(--r-xl)' }}
        className={`pd-glass pd-pop-in flex flex-col overflow-hidden ${
          isBottom ? 'max-h-[84vh] w-full max-w-2xl' : `h-full ${widthClass}`
        }`}
      >
        {(title || subtitle) && (
          <div
            style={{ borderBottom: '1px solid var(--pd-hairline)' }}
            className="flex shrink-0 items-center justify-between gap-3 px-5 py-4"
          >
            <div className="min-w-0">
              {title && <h2 className="pd-heading-sm truncate text-[var(--pd-ink-1)]">{title}</h2>}
              {subtitle && (
                <p className="pd-caption mt-0.5 truncate text-[var(--pd-ink-2)]">{subtitle}</p>
              )}
            </div>
            <IconButton icon="close" label="Close" size="sm" variant="ghost" pill onClick={onClose} />
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>

        {footer && (
          <div
            style={{ borderTop: '1px solid var(--pd-hairline)' }}
            className="flex shrink-0 items-center justify-end gap-2 px-5 py-3.5"
          >
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
