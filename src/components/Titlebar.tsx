import { useCallback, useEffect } from 'react';
import { api } from '../api/client';
import { useRealtimeStore } from '../api/ws';
import { Icon } from '../ui';

export function isTauriDesktop(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean((window as unknown as { __CRATE_TAURI__?: boolean }).__CRATE_TAURI__)
  );
}

export function getInitialCustomTitlebar(): boolean {
  if (!isTauriDesktop()) return false;
  const raw = (window as unknown as { __CRATE_CUSTOM_TITLEBAR__?: boolean })
    .__CRATE_CUSTOM_TITLEBAR__;
  return typeof raw === 'boolean' ? raw : true;
}

function hasTauriInternals(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean((window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__)
  );
}

export function useWindowDragRegion(enabled: boolean) {
  const setWindowMaximized = useRealtimeStore((s) => s.setWindowMaximized);

  const onMouseDown = useCallback(
    (e: React.MouseEvent<HTMLElement>) => {
      if (!enabled || e.button !== 0 || e.detail !== 1) return;
      if (hasTauriInternals()) return;
      if (!(e.target instanceof HTMLElement) || !e.target.hasAttribute('data-tauri-drag-region')) {
        return;
      }
      void api.windowAction('start_dragging').catch(() => {});
    },
    [enabled],
  );

  const onDoubleClick = useCallback(
    (e: React.MouseEvent<HTMLElement>) => {
      if (!enabled) return;
      if (hasTauriInternals()) return;
      if (!(e.target instanceof HTMLElement) || !e.target.hasAttribute('data-tauri-drag-region')) {
        return;
      }
      void api
        .windowAction('toggle_maximize')
        .then((res) => setWindowMaximized(res.maximized))
        .catch(() => {});
    },
    [enabled, setWindowMaximized],
  );

  return { onMouseDown, onDoubleClick };
}

export function WindowControls() {
  const maximized = useRealtimeStore((s) => s.windowMaximized);
  const setWindowMaximized = useRealtimeStore((s) => s.setWindowMaximized);

  useEffect(() => {
    if (!isTauriDesktop()) return;
    let alive = true;
    void api
      .getWindowState()
      .then((res) => {
        if (alive) setWindowMaximized(res.maximized);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [setWindowMaximized]);

  const handleMinimize = useCallback(() => {
    void api.windowAction('minimize').catch(() => {});
  }, []);

  const handleToggleMaximize = useCallback(() => {
    void api
      .windowAction('toggle_maximize')
      .then((res) => setWindowMaximized(res.maximized))
      .catch(() => {});
  }, [setWindowMaximized]);

  const handleClose = useCallback(() => {
    void api.windowAction('close').catch(() => {});
  }, []);

  if (!isTauriDesktop()) return null;

  return (
    <div className="flex h-12 shrink-0 items-center">
      <button
        type="button"
        onClick={handleMinimize}
        aria-label="Minimize"
        title="Minimize"
        className="flex h-12 w-[46px] items-center justify-center text-[var(--pd-ink-2)] transition-colors duration-100 hover:bg-[var(--pd-surface-3)] hover:text-[var(--pd-ink-1)] cursor-pointer"
      >
        <Icon name="remove" size={18} />
      </button>
      <button
        type="button"
        onClick={handleToggleMaximize}
        aria-label={maximized ? 'Restore' : 'Maximize'}
        title={maximized ? 'Restore' : 'Maximize'}
        className="flex h-12 w-[46px] items-center justify-center text-[var(--pd-ink-2)] transition-colors duration-100 hover:bg-[var(--pd-surface-3)] hover:text-[var(--pd-ink-1)] cursor-pointer"
      >
        <Icon name={maximized ? 'filter_none' : 'crop_square'} size={15} />
      </button>
      <button
        type="button"
        onClick={handleClose}
        aria-label="Close"
        title="Close"
        className="flex h-12 w-[46px] items-center justify-center text-[var(--pd-ink-2)] transition-colors duration-100 hover:bg-[var(--pd-err)] hover:text-white cursor-pointer"
      >
        <Icon name="close" size={18} />
      </button>
    </div>
  );
}
