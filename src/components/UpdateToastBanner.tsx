import { useEffect, useState } from 'react';
import { Button, Icon, IconButton } from '../ui';
import { useUiPrefsStore } from '../state/uiPrefs';
import { useUpdaterStore } from '../state/updater';

export function UpdateToastBanner({
  onViewUpdate,
  mobile = false,
}: {
  onViewUpdate: () => void;
  mobile?: boolean;
}) {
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
    <div
      style={{
        borderRadius: 'var(--r-xl)',
        ...(mobile
          ? {
              bottom:
                'calc(var(--p1a-nav-h, 68px) + var(--p1a-safe-bottom, 0px) + var(--p1a-mini-offset, 0px) + 12px)',
              left: 'var(--p1a-gutter, 16px)',
              right: 'var(--p1a-gutter, 16px)',
            }
          : {}),
      }}
      className={
        mobile
          ? 'pd-glass pd-pop-in fixed z-[85] mx-auto max-w-lg p-4'
          : 'pd-glass pd-pop-in fixed bottom-20 left-4 right-4 z-[85] mx-auto max-w-sm p-4 md:bottom-5 md:left-auto md:right-5 md:mx-0 md:w-[340px]'
      }
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-3">
          <div
            style={{
              borderRadius: 'var(--r-sm)',
              backgroundColor: 'color-mix(in srgb, var(--pd-hires) 14%, transparent)',
              color: 'var(--pd-hires)',
            }}
            className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center"
          >
            <Icon name="upgrade" size={18} filled />
          </div>
          <div className="min-w-0">
            <p className="pd-body-sm font-semibold text-[var(--pd-ink-1)]">
              Crate{' '}
              <span className="pd-tabular" style={{ color: 'var(--pd-hires)' }}>
                v{availableVersion}
              </span>{' '}
              available
            </p>
            <p className="pd-caption mt-0.5 text-[var(--pd-ink-2)]">
              Install when ready — restarts cleanly without losing your queue.
            </p>
          </div>
        </div>
        <IconButton
          size="sm"
          variant="ghost"
          icon="close"
          label="Close update notice"
          pill
          onClick={() => setDismissedForSession(true)}
        />
      </div>

      <div className="mt-3.5 flex flex-wrap items-center justify-end gap-2">
        <Button
          size="sm"
          variant="ghost"
          onClick={() => setSkippedUpdateVersion(availableVersion)}
        >
          Skip v{availableVersion}
        </Button>
        <Button size="sm" variant="secondary" onClick={() => setDismissedForSession(true)}>
          Later
        </Button>
        <Button
          size="sm"
          variant="primary"
          onClick={() => {
            setDismissedForSession(true);
            onViewUpdate();
          }}
        >
          View &amp; Install
        </Button>
      </div>
    </div>
  );
}
