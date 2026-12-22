import { useEffect, useState } from 'react';
import { DownloadSimple, X } from '@phosphor-icons/react';
import { useUiPrefsStore } from '../state/uiPrefs';
import { useUpdaterStore } from '../state/updater';

export function UpdateToastBanner({ onViewUpdate }: { onViewUpdate: () => void }) {
  const [dismissedForSession, setDismissedForSession] = useState(false);
  const skippedVersion = useUiPrefsStore((s) => s.skippedUpdateVersion);
  const setSkippedUpdateVersion = useUiPrefsStore((s) => s.setSkippedUpdateVersion);
  const desktopCheck = useUpdaterStore((s) => s.info);
  const androidUpdate = useUpdaterStore((s) => s.androidUpdate);

  const availableVersion =
    (desktopCheck?.available ? desktopCheck.version : null) ||
    androidUpdate?.version ||
    null;

  useEffect(() => {
    if (
      !availableVersion ||
      dismissedForSession ||
      (skippedVersion && skippedVersion === availableVersion)
    ) {
      return;
    }
    const timer = window.setTimeout(() => setDismissedForSession(true), 5000);
    return () => window.clearTimeout(timer);
  }, [availableVersion, dismissedForSession, skippedVersion]);

  if (
    !availableVersion ||
    dismissedForSession ||
    (skippedVersion && skippedVersion === availableVersion)
  ) {
    return null;
  }

  return (
    <div className="crate-modal-in fixed bottom-20 left-4 right-4 z-40 mx-auto max-w-sm rounded-2xl border border-brass/35 bg-rail/95 p-3.5 shadow-2xl backdrop-blur-xl md:bottom-5 md:left-auto md:right-5 md:mx-0 md:w-80">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-start gap-2.5 min-w-0">
          <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-brass/15 text-brass">
            <DownloadSimple size={14} weight="regular" />
          </div>
          <div className="min-w-0">
            <p className="text-[13px] font-semibold text-ink">
              Crate <span className="font-mono-spec text-brass">v{availableVersion}</span> available
            </p>
            <p className="mt-0.5 text-[12px] text-ink-2">
              Install when ready — restarts cleanly without losing your queue.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setDismissedForSession(true)}
          className="rounded-lg p-1 text-muted hover:bg-hover hover:text-ink"
          aria-label="Close update notice"
        >
          <X size={14} weight="regular" />
        </button>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-end gap-1.5">
        <button
          type="button"
          onClick={() => setSkippedUpdateVersion(availableVersion)}
          className="crate-press inline-flex h-[28px] items-center rounded-[6px] px-2.5 text-[12px] font-medium text-muted hover:bg-hover hover:text-ink-2"
        >
          Skip v{availableVersion}
        </button>
        <button
          type="button"
          onClick={() => setDismissedForSession(true)}
          className="crate-press inline-flex h-[28px] items-center rounded-[6px] border border-hairline bg-desk px-2.5 text-[12px] font-medium text-ink-2 hover:bg-hover hover:text-ink"
        >
          Later
        </button>
        <button
          type="button"
          onClick={() => {
            setDismissedForSession(true);
            onViewUpdate();
          }}
          className="crate-press inline-flex h-[28px] items-center rounded-[6px] bg-accent px-3 text-[12px] font-medium text-accent-ink hover:bg-accent/90"
        >
          View &amp; Install
        </button>
      </div>
    </div>
  );
}
