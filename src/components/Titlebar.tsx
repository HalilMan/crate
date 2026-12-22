import { useCallback, useEffect } from 'react';
import { Copy, Minus, Square, X } from 'lucide-react';
import { api } from '../api/client';
import { useRealtimeStore } from '../api/ws';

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

export function Titlebar() {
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

  const handleDragMouseDown = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0 || e.detail !== 1) return;
    if (hasTauriInternals()) return;
    void api.windowAction('start_dragging').catch(() => {});
  }, []);

  const handleDragDoubleClick = useCallback(() => {
    if (hasTauriInternals()) return;
    handleToggleMaximize();
  }, [handleToggleMaximize]);

  if (!isTauriDesktop()) return null;

  return (
    <div
      data-tauri-drag-region
      onMouseDown={handleDragMouseDown}
      onDoubleClick={handleDragDoubleClick}
      className="sticky top-0 z-40 flex h-8 w-full shrink-0 select-none items-center justify-between border-b border-line-1 bg-surface-0"
    >
      {/* Left: 16x16 app mark + subtle 12px Crate wordmark */}
      <div
        data-tauri-drag-region
        className="flex h-full min-w-0 flex-1 items-center gap-2 pl-3"
      >
        <img
          src="/favicon.png"
          alt=""
          draggable={false}
          className="pointer-events-none h-4 w-4 shrink-0 rounded-[2px]"
        />
        <span className="pointer-events-none truncate text-[12px] font-medium leading-none tracking-[-0.01em] text-ink-2">
          Crate
        </span>
      </div>

      {/* Right: Native-proportioned 46x32 window controls */}
      <div className="flex h-full shrink-0 items-center">
        <button
          type="button"
          onClick={handleMinimize}
          aria-label="Minimize"
          title="Minimize"
          className="flex h-8 w-[46px] items-center justify-center text-ink-2 transition-colors duration-100 hover:bg-surface-3 hover:text-ink"
        >
          <Minus strokeWidth={1.5} className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={handleToggleMaximize}
          aria-label={maximized ? 'Restore' : 'Maximize'}
          title={maximized ? 'Restore' : 'Maximize'}
          className="flex h-8 w-[46px] items-center justify-center text-ink-2 transition-colors duration-100 hover:bg-surface-3 hover:text-ink"
        >
          {maximized ? (
            <Copy strokeWidth={1.5} className="h-3 w-3 -scale-x-100" />
          ) : (
            <Square strokeWidth={1.5} className="h-3 w-3" />
          )}
        </button>
        <button
          type="button"
          onClick={handleClose}
          aria-label="Close"
          title="Close"
          className="flex h-8 w-[46px] items-center justify-center text-ink-2 transition-colors duration-100 hover:bg-err hover:text-white"
        >
          <X strokeWidth={1.5} className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
