import { useEffect, type ReactNode } from 'react';
import { X } from 'lucide-react';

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
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      onClick={onClose}
      className="crate-backdrop-in fixed inset-0 z-[80] flex items-end justify-center bg-black/75 backdrop-blur-sm"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="crate-sheet-in flex max-h-[88dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-3xl border-t border-x border-[#f3efe6]/[0.12] bg-[#151412] shadow-2xl safe-bottom"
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
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
      </div>
    </div>
  );
}
