import { Button, IconButton } from '../ui';
import { useDownloadsUiStore } from '../state/downloadsUi';

export function ToastHost() {
  const { toasts, dismissToast } = useDownloadsUiStore();

  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed bottom-20 right-4 z-[90] flex flex-col items-end gap-2 md:bottom-5 md:right-5"
    >
      {toasts.map((t) => {
        const dotColor =
          t.tone === 'success'
            ? 'var(--pd-ok)'
            : t.tone === 'error'
              ? 'var(--pd-err)'
              : 'var(--pd-accent)';

        return (
          <div
            key={t.id}
            style={{ borderRadius: 'var(--r-lg)' }}
            className="pd-glass pd-pop-in pointer-events-auto flex w-80 max-w-[calc(100vw-2rem)] items-center gap-2.5 px-3.5 py-2.5"
          >
            <span
              style={{ backgroundColor: dotColor }}
              className="h-2 w-2 shrink-0 rounded-full"
            />
            <div className="min-w-0 flex-1">
              <p className="pd-body-sm truncate font-medium text-[var(--pd-ink-1)]">{t.title}</p>
              {t.subtitle && (
                <p className="pd-caption truncate text-[var(--pd-ink-2)]">{t.subtitle}</p>
              )}
            </div>
            {t.actionLabel && t.onAction && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  t.onAction?.();
                  dismissToast(t.id);
                }}
                style={{ color: 'var(--pd-accent)' }}
              >
                {t.actionLabel}
              </Button>
            )}
            <IconButton
              size="sm"
              variant="ghost"
              icon="close"
              label="Dismiss notification"
              pill
              onClick={() => dismissToast(t.id)}
            />
          </div>
        );
      })}
    </div>
  );
}
