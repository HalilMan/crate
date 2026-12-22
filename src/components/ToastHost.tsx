import { X } from '@phosphor-icons/react';
import { useDownloadsUiStore } from '../state/downloadsUi';

export function ToastHost() {
  const { toasts, dismissToast } = useDownloadsUiStore();

  if (toasts.length === 0) return null;

  return (
    <div className="pointer-events-none fixed bottom-20 right-4 z-50 flex flex-col items-end gap-2 md:bottom-5 md:right-5">
      {toasts.map((t) => {
        const dotClass =
          t.tone === 'success'
            ? 'bg-sage'
            : t.tone === 'error'
              ? 'bg-accent'
              : 'bg-brass';

        return (
          <div
            key={t.id}
            className="pointer-events-auto flex w-80 max-w-[calc(100vw-2rem)] items-start gap-2.5 rounded-xl border border-hairline-strong bg-rail/95 px-3.5 py-2.5 shadow-2xl backdrop-blur-md transition-all duration-150"
          >
            <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${dotClass}`} />
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-medium text-ink">{t.title}</p>
              {t.subtitle && (
                <p className="truncate text-[11.5px] text-ink-2">{t.subtitle}</p>
              )}
            </div>
            {t.actionLabel && t.onAction && (
              <button
                onClick={() => {
                  t.onAction?.();
                  dismissToast(t.id);
                }}
                className="shrink-0 rounded-md px-2 py-1 text-[12px] font-medium text-accent transition-colors duration-150 hover:bg-hover hover:text-ink"
              >
                {t.actionLabel}
              </button>
            )}
            <button
              onClick={() => dismissToast(t.id)}
              className="shrink-0 rounded-md p-1 text-muted transition-colors duration-150 hover:bg-hover hover:text-ink"
              aria-label="Dismiss"
            >
              <X size={14} weight="regular" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
