import { useCallback, useEffect, useRef, useState } from 'react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { api } from './api/client';
import { useBackendWebSocket } from './api/ws';
import { CandidatePickerModal, useCandidatePickerStore } from './components/CandidatePickerModal';
import { CommandPalette } from './components/CommandPalette';
import {
  DeskIcon,
  DigIcon,
  HardwareLed,
  RotaryDialIcon,
  ShelfIcon,
  TransferTapeIcon,
} from './components/icons/CrateIcons';
import { FirstRunWizardModal } from './components/FirstRunWizardModal';
import { MasteringCertificateModal, useCertificateModalStore } from './components/MasteringCertificateModal';
import { MiniPlayerBar, usePlayerStore } from './components/MiniPlayerBar';
import { QuickTourOverlay } from './components/QuickTourOverlay';
import { SegmentedControl } from './components/SegmentedControl';
import { SettingsModal } from './components/SettingsModal';
import {
  WindowControls,
  getInitialCustomTitlebar,
  isTauriDesktop,
  useWindowDragRegion,
} from './components/Titlebar';
import { ToastHost } from './components/ToastHost';
import { TransferDrawer } from './components/TransferDrawer';
import { LAST_SEEN_VERSION_KEY, WhatsNewModal } from './components/WhatsNewModal';
import { AlbumDetailPage } from './pages/AlbumDetailPage';
import { ArtistDetailPage } from './pages/ArtistDetailPage';
import { DeskPage } from './pages/DeskPage';
import { DigPage } from './pages/DigPage';
import { ShelfPage } from './pages/ShelfPage';
import { MobileShell } from './mobile/MobileShell';
import { isNativeMobile } from './state/connection';
import { formatSpeed, useDownloadsUiStore, useLiveDownloadJobs } from './state/downloadsUi';
import { useUiPrefsStore } from './state/uiPrefs';
import { APP_VERSION, useUpdaterStore } from './state/updater';

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 15_000, retry: 1 } },
});

type ShelfSubTab = 'collection' | 'wanted' | 'lab';
type RootTab = 'desk' | 'dig' | 'shelf';

type ViewState =
  | { tab: 'desk' }
  | { tab: 'dig' }
  | { tab: 'shelf'; sub: ShelfSubTab }
  | { tab: 'artist_local'; id: number }
  | { tab: 'artist_catalog'; provider: string; id: string }
  | { tab: 'album_local'; id: number }
  | { tab: 'album_catalog'; provider: string; id: string; localAlbumId?: number | null };

interface CrateHistoryState {
  __crate: true;
  idx: number;
  view: ViewState;
}

export interface DigPreset {
  query: string;
  mode: 'catalog' | 'peers';
  nonce: number;
}

function hashForView(view: ViewState): string {
  switch (view.tab) {
    case 'desk':
      return '#/desk';
    case 'dig':
      return '#/dig';
    case 'shelf':
      return `#/shelf/${view.sub}`;
    case 'artist_local':
      return `#/artist/local/${view.id}`;
    case 'artist_catalog':
      return `#/artist/${encodeURIComponent(view.provider)}/${encodeURIComponent(view.id)}`;
    case 'album_local':
      return `#/album/local/${view.id}`;
    case 'album_catalog': {
      const base = `#/album/${encodeURIComponent(view.provider)}/${encodeURIComponent(view.id)}`;
      return view.localAlbumId != null ? `${base}?local=${view.localAlbumId}` : base;
    }
  }
}

function parseHashToView(rawHash: string): ViewState {
  const withoutHash = rawHash.startsWith('#') ? rawHash.slice(1) : rawHash;
  const [pathPart, queryPart] = withoutHash.split('?');
  const segments = pathPart
    .replace(/^\/+|\/+$/g, '')
    .split('/')
    .filter(Boolean);

  if (segments.length === 0 || segments[0] === 'desk' || segments[0] === 'settings') {
    return { tab: 'desk' };
  }
  if (segments[0] === 'dig') {
    return { tab: 'dig' };
  }
  if (segments[0] === 'shelf') {
    const sub = segments[1];
    if (sub === 'wanted' || sub === 'lab' || sub === 'collection') {
      return { tab: 'shelf', sub };
    }
    return { tab: 'shelf', sub: 'collection' };
  }
  if (segments[0] === 'artist' && segments.length >= 3) {
    if (segments[1] === 'local') {
      const id = Number(segments[2]);
      if (Number.isFinite(id) && id > 0) {
        return { tab: 'artist_local', id };
      }
      return { tab: 'desk' };
    }
    try {
      const provider = decodeURIComponent(segments[1]);
      const id = decodeURIComponent(segments.slice(2).join('/'));
      if (provider && id) {
        return { tab: 'artist_catalog', provider, id };
      }
    } catch {
      return { tab: 'desk' };
    }
  }
  if (segments[0] === 'album' && segments.length >= 3) {
    if (segments[1] === 'local') {
      const id = Number(segments[2]);
      if (Number.isFinite(id) && id > 0) {
        return { tab: 'album_local', id };
      }
      return { tab: 'desk' };
    }
    try {
      const provider = decodeURIComponent(segments[1]);
      const id = decodeURIComponent(segments.slice(2).join('/'));
      if (provider && id) {
        let localAlbumId: number | null = null;
        if (queryPart) {
          const params = new URLSearchParams(queryPart);
          const rawLocal = params.get('local');
          if (rawLocal !== null) {
            const parsedLocal = Number(rawLocal);
            if (Number.isFinite(parsedLocal) && parsedLocal > 0) {
              localAlbumId = parsedLocal;
            }
          }
        }
        return localAlbumId != null
          ? { tab: 'album_catalog', provider, id, localAlbumId }
          : { tab: 'album_catalog', provider, id };
      }
    } catch {
      return { tab: 'desk' };
    }
  }
  return { tab: 'desk' };
}

function viewsEqual(a: ViewState, b: ViewState): boolean {
  if (a.tab !== b.tab) return false;
  switch (a.tab) {
    case 'desk':
    case 'dig':
      return true;
    case 'shelf':
      return a.sub === (b as Extract<ViewState, { tab: 'shelf' }>).sub;
    case 'artist_local':
      return a.id === (b as Extract<ViewState, { tab: 'artist_local' }>).id;
    case 'album_local':
      return a.id === (b as Extract<ViewState, { tab: 'album_local' }>).id;
    case 'artist_catalog': {
      const rhs = b as Extract<ViewState, { tab: 'artist_catalog' }>;
      return a.provider === rhs.provider && a.id === rhs.id;
    }
    case 'album_catalog': {
      const rhs = b as Extract<ViewState, { tab: 'album_catalog' }>;
      return (
        a.provider === rhs.provider &&
        a.id === rhs.id &&
        (a.localAlbumId ?? null) === (rhs.localAlbumId ?? null)
      );
    }
  }
}

function isCrateHistoryState(s: unknown): s is CrateHistoryState {
  if (typeof s !== 'object' || s === null) return false;
  const rec = s as Record<string, unknown>;
  if (rec.__crate !== true || typeof rec.idx !== 'number' || !Number.isFinite(rec.idx)) {
    return false;
  }
  const view = rec.view as Record<string, unknown> | undefined;
  return typeof view === 'object' && view !== null && typeof view.tab === 'string';
}

function getInitialNavState(): { idx: number; maxIdx: number; view: ViewState } {
  const parsed = parseHashToView(window.location.hash);
  const currentState = window.history.state;
  if (
    isCrateHistoryState(currentState) &&
    hashForView(currentState.view) === hashForView(parsed)
  ) {
    const idx = Math.max(0, currentState.idx);
    return { idx, maxIdx: idx, view: currentState.view };
  }
  return { idx: 0, maxIdx: 0, view: parsed };
}

function Shell() {
  useBackendWebSocket();
  const initialNavRef = useRef<{ idx: number; maxIdx: number; view: ViewState } | null>(null);
  if (initialNavRef.current === null) {
    initialNavRef.current = getInitialNavState();
  }
  const navRef = useRef<{ idx: number; maxIdx: number; view: ViewState }>(initialNavRef.current);

  const [view, setView] = useState<ViewState>(initialNavRef.current.view);
  const [historyIdx, setHistoryIdx] = useState<number>(initialNavRef.current.idx);
  const [maxHistoryIdx, setMaxHistoryIdx] = useState<number>(initialNavRef.current.maxIdx);
  const [digFocusNonce, setDigFocusNonce] = useState(0);
  const [digPreset, setDigPreset] = useState<DigPreset | null>(null);

  const { drawerOpen, setDrawerOpen } = useDownloadsUiStore();
  const {
    openSettings,
    openWhatsNew,
    toggleCommandPalette,
    openCommandPalette,
    zoomIn,
    zoomOut,
    resetZoom,
    tapeDeckPinned,
    autoCheckUpdates,
    skippedUpdateVersion,
  } = useUiPrefsStore();

  const { data: settingsData } = useQuery({
    queryKey: ['settings'],
    queryFn: api.getSettings,
  });
  const { data: jobs = [] } = useLiveDownloadJobs();
  const { data: slskd } = useQuery({
    queryKey: ['slskd'],
    queryFn: api.getSlskdStatus,
    refetchInterval: 5000,
  });
  const updaterInfo = useUpdaterStore((s) => s.info);
  const checkDesktopUpdate = useUpdaterStore((s) => s.checkDesktop);

  useEffect(() => {
    if (!autoCheckUpdates) return;
    const t = window.setTimeout(() => {
      void checkDesktopUpdate();
    }, 3200);
    return () => window.clearTimeout(t);
  }, [autoCheckUpdates, checkDesktopUpdate]);

  // Show "What's New" once per version upgrade when First-Run Wizard won't block it
  useEffect(() => {
    if (!settingsData) return;
    const wizardMayOpen =
      settingsData.soulseek_username.trim().length === 0 &&
      (() => {
        try {
          return localStorage.getItem('crate.wizard.dismissed.v1') !== '1';
        } catch {
          return false;
        }
      })();
    if (wizardMayOpen) return;
    try {
      const seen = localStorage.getItem(LAST_SEEN_VERSION_KEY);
      if (seen !== APP_VERSION) {
        const t = window.setTimeout(() => openWhatsNew(), 600);
        return () => window.clearTimeout(t);
      }
    } catch {
      // ignore
    }
  }, [settingsData, openWhatsNew]);

  const pushView = useCallback((next: ViewState) => {
    if (viewsEqual(navRef.current.view, next)) return;
    const nextIdx = navRef.current.idx + 1;
    const state: CrateHistoryState = { __crate: true, idx: nextIdx, view: next };
    window.history.pushState(state, '', hashForView(next));
    navRef.current = { idx: nextIdx, maxIdx: nextIdx, view: next };
    setView(next);
    setHistoryIdx(nextIdx);
    setMaxHistoryIdx(nextIdx);
    window.scrollTo(0, 0);
  }, []);

  const goBack = useCallback(() => {
    if (navRef.current.idx > 0) {
      window.history.back();
      return;
    }
    const cur = navRef.current.view;
    pushView(
      cur.tab === 'artist_catalog' || cur.tab === 'album_catalog'
        ? { tab: 'dig' }
        : { tab: 'shelf', sub: 'collection' },
    );
  }, [pushView]);

  const goForward = useCallback(() => {
    if (navRef.current.idx < navRef.current.maxIdx) {
      window.history.forward();
    }
  }, []);

  // Normalize initial history entry & wire popstate + WebView2 Back/Forward guards + global hotkeys
  useEffect(() => {
    if (window.location.hash.startsWith('#/settings')) {
      openSettings('appearance');
    }
    const initialState: CrateHistoryState = {
      __crate: true,
      idx: navRef.current.idx,
      view: navRef.current.view,
    };
    window.history.replaceState(initialState, '', hashForView(navRef.current.view));

    const onPopState = (e: PopStateEvent) => {
      if (isCrateHistoryState(e.state)) {
        const idx = Math.max(0, e.state.idx);
        const maxIdx = Math.max(navRef.current.maxIdx, idx);
        navRef.current = { idx, maxIdx, view: e.state.view };
        setView(e.state.view);
        setHistoryIdx(idx);
        setMaxHistoryIdx(maxIdx);
        window.scrollTo(0, 0);
        return;
      }
      const parsed = parseHashToView(window.location.hash);
      const fallbackState: CrateHistoryState = { __crate: true, idx: 0, view: parsed };
      window.history.replaceState(fallbackState, '', hashForView(parsed));
      navRef.current = { idx: 0, maxIdx: 0, view: parsed };
      setView(parsed);
      setHistoryIdx(0);
      setMaxHistoryIdx(0);
      window.scrollTo(0, 0);
    };

    const guardSideButtons = (e: MouseEvent) => {
      if (e.button === 3 && navRef.current.idx <= 0) {
        e.preventDefault();
        e.stopPropagation();
      } else if (e.button === 4 && navRef.current.idx >= navRef.current.maxIdx) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        toggleCommandPalette();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === ',') {
        e.preventDefault();
        openSettings('appearance');
        return;
      }
      if ((e.ctrlKey || e.metaKey) && (e.key === '=' || e.key === '+')) {
        e.preventDefault();
        zoomIn();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === '-') {
        e.preventDefault();
        zoomOut();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === '0') {
        e.preventDefault();
        resetZoom();
        return;
      }
      if (e.altKey && e.key === 'ArrowLeft' && navRef.current.idx <= 0) {
        e.preventDefault();
      } else if (e.altKey && e.key === 'ArrowRight' && navRef.current.idx >= navRef.current.maxIdx) {
        e.preventDefault();
      }

      if (e.key === 'Escape') {
        const ui = useUiPrefsStore.getState();
        if (ui.commandPaletteOpen) {
          e.preventDefault();
          ui.closeCommandPalette();
          return;
        }
        const picker = useCandidatePickerStore.getState();
        if (picker.job) {
          e.preventDefault();
          picker.closePicker();
          return;
        }
        const cert = useCertificateModalStore.getState();
        if (cert.target) {
          e.preventDefault();
          cert.close();
          return;
        }
        if (ui.settingsOpen) {
          e.preventDefault();
          ui.closeSettings();
          return;
        }
        const dl = useDownloadsUiStore.getState();
        if (dl.drawerOpen) {
          e.preventDefault();
          dl.setDrawerOpen(false);
          return;
        }
      }

      const targetEl = e.target as HTMLElement | null;
      const tag = targetEl?.tagName?.toLowerCase() ?? '';
      const isTyping =
        tag === 'input' || tag === 'textarea' || tag === 'select' || !!targetEl?.isContentEditable;
      if (isTyping || e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.key === '/') {
        e.preventDefault();
        const searchEl = document.querySelector<HTMLInputElement>('[data-crate-search="true"]');
        if (searchEl) {
          searchEl.focus();
          searchEl.select?.();
        } else {
          openCommandPalette();
        }
        return;
      }
      if (e.key === ' ') {
        const player = usePlayerStore.getState();
        if (player.current) {
          e.preventDefault();
          player.togglePlay();
        }
        return;
      }
      if (e.key.toLowerCase() === 't') {
        e.preventDefault();
        const dl = useDownloadsUiStore.getState();
        dl.setDrawerOpen(!dl.drawerOpen);
      }
    };

    window.addEventListener('popstate', onPopState);
    window.addEventListener('mousedown', guardSideButtons, { capture: true });
    window.addEventListener('mouseup', guardSideButtons, { capture: true });
    window.addEventListener('auxclick', guardSideButtons, { capture: true });
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('popstate', onPopState);
      window.removeEventListener('mousedown', guardSideButtons, { capture: true });
      window.removeEventListener('mouseup', guardSideButtons, { capture: true });
      window.removeEventListener('auxclick', guardSideButtons, { capture: true });
      window.removeEventListener('keydown', onKey);
    };
  }, [openSettings, toggleCommandPalette, zoomIn, zoomOut, resetZoom]);

  const activeJobsList = jobs.filter(
    (j) =>
      j.status === 'queued' ||
      j.status === 'awaiting_selection' ||
      j.status === 'searching' ||
      j.status === 'downloading' ||
      j.status === 'verifying' ||
      j.status === 'importing',
  );
  const activeJobs = activeJobsList.length;
  const totalLiveSpeed = activeJobsList.reduce((acc, j) => acc + (j.speed_bps || 0), 0);

  const canGoBack = historyIdx > 0;
  const canGoForward = historyIdx < maxHistoryIdx;

  const activeRoot: RootTab =
    view.tab === 'artist_local' || view.tab === 'album_local'
      ? 'shelf'
      : view.tab === 'artist_catalog' || view.tab === 'album_catalog'
        ? 'dig'
        : view.tab;

  const ledTone =
    activeJobs > 0
      ? 'active'
      : slskd?.logged_in
        ? 'online'
        : slskd?.paused_by_user
          ? 'paused'
          : 'offline';

  const viewKey = hashForView(view);
  const showCustomTitlebar =
    isTauriDesktop() && (settingsData?.custom_titlebar ?? getInitialCustomTitlebar());
  const dragHandlers = useWindowDragRegion(showCustomTitlebar);
  const dragProps = showCustomTitlebar ? { 'data-tauri-drag-region': '' } : {};

  return (
    <div className="min-h-screen bg-canvas text-ink">
      {/* Unified Sticky 44px Top Console & Window Bar */}
      <header
        {...dragProps}
        onMouseDown={dragHandlers.onMouseDown}
        onDoubleClick={dragHandlers.onDoubleClick}
        className="sticky top-0 z-30 flex h-11 w-full select-none items-center border-b border-line-1 bg-surface-1"
      >
        <div
          {...dragProps}
          className={`flex h-full w-full items-center justify-between gap-2 ${
            showCustomTitlebar ? 'pl-4 lg:pl-6' : 'mx-auto max-w-[1440px] px-4 lg:px-8'
          }`}
        >
          {/* Left: Compact Back/Forward Navigation Pair + flexible drag spacer */}
          <div {...dragProps} className="flex h-full min-w-0 flex-1 items-center">
            <div className="inline-flex h-7 shrink-0 items-center rounded-[6px] border border-hairline bg-desk">
              <button
                type="button"
                onClick={goBack}
                disabled={!canGoBack}
                title="Back (Mouse 4 / Alt+Left)"
                aria-label="Back"
                className={`crate-press flex h-full w-7 items-center justify-center rounded-l-[5px] ${
                  canGoBack
                    ? 'text-ink hover:bg-hover'
                    : 'cursor-not-allowed text-muted/40'
                }`}
              >
                <ChevronLeft strokeWidth={1.5} className="h-3.5 w-3.5" />
              </button>
              <span className="h-3.5 w-px bg-hairline" />
              <button
                type="button"
                onClick={goForward}
                disabled={!canGoForward}
                title="Forward (Mouse 5 / Alt+Right)"
                aria-label="Forward"
                className={`crate-press flex h-full w-7 items-center justify-center rounded-r-[5px] ${
                  canGoForward
                    ? 'text-ink hover:bg-hover'
                    : 'cursor-not-allowed text-muted/40'
                }`}
              >
                <ChevronRight strokeWidth={1.5} className="h-3.5 w-3.5" />
              </button>
            </div>
            <div {...dragProps} className="h-full flex-1" />
          </div>

          {/* Center: Sliding Primary Segmented Control + Compact Command Search Trigger */}
          <div className="hidden shrink-0 items-center gap-2 sm:flex">
            <SegmentedControl<RootTab>
              size="sm"
              value={activeRoot}
              onChange={(next) => {
                if (next === 'shelf') pushView({ tab: 'shelf', sub: 'collection' });
                else pushView({ tab: next });
              }}
              options={[
                { value: 'desk', label: 'Desk', icon: <DeskIcon className="h-3.5 w-3.5" />, tourId: 'desk' },
                { value: 'dig', label: 'Dig', icon: <DigIcon className="h-3.5 w-3.5" />, tourId: 'dig' },
                { value: 'shelf', label: 'Shelf', icon: <ShelfIcon className="h-3.5 w-3.5" />, tourId: 'shelf' },
              ]}
            />

            <button
              type="button"
              onClick={openCommandPalette}
              title="Open Quick Search & Commands (Ctrl+K)"
              className="crate-press inline-flex h-7 items-center gap-2 rounded-[6px] border border-hairline bg-desk px-2.5 text-[12px] text-ink-2 hover:border-hairline-strong hover:text-ink"
            >
              <Search strokeWidth={1.5} className="h-3.5 w-3.5 text-muted" />
              <span className="hidden md:inline">Search</span>
              <kbd className="rounded-[4px] border border-hairline bg-canvas px-1.5 py-0.5 font-mono-spec text-[10.5px] leading-none text-ink-2">
                Ctrl K
              </kbd>
            </button>
          </div>

          {/* Right: flexible drag spacer + Live Transfers + Soulseek Status + Settings + Window Controls */}
          <div {...dragProps} className="flex h-full min-w-0 flex-1 items-center justify-end">
            <div {...dragProps} className="h-full flex-1" />

            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                data-tour-id="deck"
                onClick={() => setDrawerOpen(true)}
                title="Open Tape Deck transfers drawer (T)"
                className="crate-press inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-hairline bg-desk px-2.5 text-[12px] font-medium text-ink hover:border-hairline-strong hover:bg-hover"
              >
                <TransferTapeIcon className="h-3.5 w-3.5 text-accent" />
                <span className="hidden lg:inline">Tape Deck</span>
                <span
                  className={`rounded-[4px] px-1.5 py-0.5 font-mono-spec text-[11px] leading-none ${
                    activeJobs > 0
                      ? 'bg-accent/20 font-medium text-accent'
                      : 'bg-canvas text-ink-2'
                  }`}
                >
                  {activeJobs}
                </span>
                {totalLiveSpeed > 0 && (
                  <span className="hidden font-mono-spec text-[11px] text-ok md:inline">
                    {formatSpeed(totalLiveSpeed)}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => openSettings('soulseek')}
                title={
                  slskd?.error
                    ? `Soulseek daemon: ${slskd.error}`
                    : 'Soulseek daemon status & Nicotine+ pause'
                }
                className="crate-press hidden h-7 items-center gap-1.5 rounded-[6px] border border-hairline bg-desk px-2.5 text-[12px] text-ink-2 hover:border-hairline-strong hover:text-ink lg:inline-flex"
              >
                <HardwareLed tone={ledTone} />
                <span>
                  {slskd?.logged_in
                    ? 'Online'
                    : slskd?.paused_by_user
                      ? 'Paused'
                      : 'Offline'}
                </span>
              </button>

              {updaterInfo?.available &&
                updaterInfo.version &&
                updaterInfo.version !== skippedUpdateVersion && (
                  <button
                    type="button"
                    onClick={() => openSettings('updates')}
                    title={`Update available: Crate v${updaterInfo.version}`}
                    className="crate-press inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-hi/40 bg-hi/15 px-2.5 font-mono-spec text-[11px] font-medium text-hi hover:bg-hi/25"
                  >
                    <span className="h-1.5 w-1.5 rounded-full bg-hi" />
                    <span>v{updaterInfo.version}</span>
                  </button>
                )}

              <button
                type="button"
                onClick={() => openSettings('appearance')}
                title="Settings (Ctrl+,)"
                aria-label="Open Settings"
                className="crate-press flex h-7 w-7 items-center justify-center rounded-[6px] border border-hairline bg-desk text-ink-2 hover:border-hairline-strong hover:text-ink"
              >
                <RotaryDialIcon className="h-3.5 w-3.5" />
              </button>
            </div>

            {showCustomTitlebar && (
              <>
                <span aria-hidden="true" className="ml-2.5 h-5 w-px shrink-0 bg-line-1" />
                <WindowControls />
              </>
            )}
          </div>
        </div>
      </header>

      {/* Main Centered Canvas */}
      <main
        className={`mx-auto max-w-[1440px] px-4 py-5 lg:px-8 ${
          drawerOpen && tapeDeckPinned ? 'pb-[48vh]' : 'pb-20'
        }`}
      >
        <div key={viewKey} className="crate-view-enter">
          {view.tab === 'desk' && (
            <DeskPage
              onOpenDig={() => {
                pushView({ tab: 'dig' });
                setDigFocusNonce((n) => n + 1);
              }}
              onOpenShelfTab={(sub) => pushView({ tab: 'shelf', sub })}
              onOpenLocalAlbum={(id) => pushView({ tab: 'album_local', id })}
              onOpenCatalogAlbum={(provider, id, localAlbumId) =>
                pushView({ tab: 'album_catalog', provider, id, localAlbumId })
              }
            />
          )}
          {view.tab === 'dig' && (
            <DigPage
              focusNonce={digFocusNonce}
              preset={digPreset}
              onOpenCatalogArtist={(provider, id) =>
                pushView({ tab: 'artist_catalog', provider, id })
              }
              onOpenCatalogAlbum={(provider, id, localAlbumId) =>
                pushView({ tab: 'album_catalog', provider, id, localAlbumId })
              }
            />
          )}
          {view.tab === 'shelf' && (
            <ShelfPage
              subTab={view.sub}
              onChangeSubTab={(sub) => pushView({ tab: 'shelf', sub })}
              onOpenLocalAlbum={(id) => pushView({ tab: 'album_local', id })}
              onOpenLocalArtist={(id) => pushView({ tab: 'artist_local', id })}
            />
          )}
          {view.tab === 'artist_local' && (
            <ArtistDetailPage
              mode="local"
              localArtistId={view.id}
              onOpenLocalAlbum={(id) => pushView({ tab: 'album_local', id })}
              onOpenCatalogAlbum={(provider, id, localAlbumId) =>
                pushView({ tab: 'album_catalog', provider, id, localAlbumId })
              }
            />
          )}
          {view.tab === 'artist_catalog' && (
            <ArtistDetailPage
              mode="catalog"
              catalogProvider={view.provider}
              catalogId={view.id}
              onOpenLocalAlbum={(id) => pushView({ tab: 'album_local', id })}
              onOpenCatalogAlbum={(provider, id, localAlbumId) =>
                pushView({ tab: 'album_catalog', provider, id, localAlbumId })
              }
            />
          )}
          {view.tab === 'album_local' && (
            <AlbumDetailPage
              mode="local"
              localAlbumId={view.id}
              onOpenLocalArtist={(id) => pushView({ tab: 'artist_local', id })}
            />
          )}
          {view.tab === 'album_catalog' && (
            <AlbumDetailPage
              mode="catalog"
              localAlbumId={view.localAlbumId ?? undefined}
              catalogProvider={view.provider}
              catalogId={view.id}
              onOpenLocalArtist={(id) => pushView({ tab: 'artist_local', id })}
            />
          )}
        </div>
      </main>

      {/* Compact Mobile Bottom Nav */}
      <nav className="fixed bottom-0 left-0 right-0 z-30 grid grid-cols-4 border-t border-hairline bg-rail py-1.5 sm:hidden">
        {(
          [
            { id: 'desk', label: 'Desk', icon: DeskIcon },
            { id: 'dig', label: 'Dig', icon: DigIcon },
            { id: 'shelf', label: 'Shelf', icon: ShelfIcon },
          ] as const
        ).map(({ id, label, icon: Icon }) => {
          const active = activeRoot === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => {
                if (id === 'shelf') pushView({ tab: 'shelf', sub: 'collection' });
                else pushView({ tab: id });
              }}
              className={`crate-press flex flex-col items-center gap-0.5 py-1 text-[12px] ${
                active ? 'text-accent' : 'text-ink-2'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{label}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={openCommandPalette}
          className="crate-press flex flex-col items-center gap-0.5 py-1 text-[12px] text-ink-2"
        >
          <Search strokeWidth={1.5} className="h-4 w-4" />
          <span>Search</span>
        </button>
      </nav>

      <MiniPlayerBar />
      <ToastHost />
      <TransferDrawer open={drawerOpen} onClose={() => setDrawerOpen(false)} />
      <CandidatePickerModal />
      <MasteringCertificateModal />
      <SettingsModal />
      <FirstRunWizardModal />
      <WhatsNewModal />
      <QuickTourOverlay />
      <CommandPalette
        onOpenLocalAlbum={(id) => pushView({ tab: 'album_local', id })}
        onOpenLocalArtist={(id) => pushView({ tab: 'artist_local', id })}
        onJumpToDig={(q, mode) => {
          setDigPreset({ query: q, mode, nonce: Date.now() });
          pushView({ tab: 'dig' });
        }}
      />
    </div>
  );
}

function useShouldUseMobileShell(): boolean {
  const [narrow, setNarrow] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false,
  );
  useEffect(() => {
    if (isNativeMobile()) return;
    const mq = window.matchMedia('(max-width: 767px)');
    const update = () => setNarrow(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);
  return isNativeMobile() || narrow;
}

export default function App() {
  const useMobile = useShouldUseMobileShell();
  return (
    <QueryClientProvider client={queryClient}>
      {useMobile ? <MobileShell /> : <Shell />}
    </QueryClientProvider>
  );
}
