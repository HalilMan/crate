import { X } from 'lucide-react';
import { useDownloadsUiStore } from '../state/downloadsUi';

export function ToastHost() {
  const { toasts, dismissToast } = useDownloadsUiStore();

  if (toasts.length === 0) return null;

  return (
    <div className="pointer-events-none fixed bottom-20 right-4 z-50 flex flex-col items-end gap-2 md:bottom-5 md:right-5">
      {toasts.map((t) => {
        const dotClass =
          t.tone === 'success'
            ? 'bg-[#5ea87a]'
            : t.tone === 'error'
              ? 'bg-[#e8482c]'
              : 'bg-[#d4a853]';

        return (
          <div
            key={t.id}
            className="pointer-events-auto flex w-80 max-w-[calc(100vw-2rem)] items-start gap-2.5 rounded-xl border border-[#f3efe6]/[0.10] bg-[#151412]/95 px-3.5 py-2.5 shadow-2xl backdrop-blur-md transition-all duration-150"
          >
            <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${dotClass}`} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-medium text-[#f3efe6]">{t.title}</p>
              {t.subtitle && (
                <p className="truncate text-[11.5px] text-[#a8a095]">{t.subtitle}</p>
              )}
            </div>
            {t.actionLabel && t.onAction && (
              <button
                onClick={() => {
                  t.onAction?.();
                  dismissToast(t.id);
                }}
                className="shrink-0 rounded-md px-2 py-1 font-mono-spec text-[11px] uppercase text-[#e8482c] transition-colors duration-150 hover:bg-[#24211e] hover:text-[#f3efe6]"
              >
                {t.actionLabel}
              </button>
            )}
            <button
              onClick={() => dismissToast(t.id)}
              className="shrink-0 rounded-md p-1 text-[#6e675e] transition-colors duration-150 hover:bg-[#24211e] hover:text-[#f3efe6]"
              aria-label="Dismiss"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
