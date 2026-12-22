import { useCallback, useEffect, useRef, useState } from 'react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import {
  CaretLeft,
  CaretRight,
  CassetteTape,
  Compass,
  GearSix,
  MagnifyingGlass,
  SquaresFour,
  VinylRecord,
} from '@phosphor-icons/react';
import { api } from './api/client';
import { useBackendWebSocket } from './api/ws';
import { CandidatePickerModal, useCandidatePickerStore } from './components/CandidatePickerModal';
import { CommandPalette } from './components/CommandPalette';
import { ContextMenuHost } from './components/ContextMenu';
import { HardwareLed } from './components/icons/CrateIcons';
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
import { useUiPrefsStore, type ShelfViewMode } from './state/uiPrefs';
import { APP_VERSION, useUpdaterStore } from './state/updater';

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 15_000, retry: 1 } },
});

export type ShelfSubTab = 'collection' | 'wanted' | 'lab';
export type ShelfAlbumSort = 'recent' | 'alpha' | 'year' | 'incomplete';
export type ShelfCollectionFilter = 'all' | 'incomplete' | 'following' | 'upgradeable' | 'ignored';
export type ArtistDiscographyTab = 'album' | 'ep' | 'single' | 'extras';
export type DigSourceMode = 'catalog' | 'peers';
type RootTab = 'desk' | 'dig' | 'shelf';

type ViewState =
  | { tab: 'desk' }
  | { tab: 'dig'; mode?: DigSourceMode; query?: string }
  | {
      tab: 'shelf';
      sub: ShelfSubTab;
      collectionView?: ShelfViewMode;
      albumSort?: ShelfAlbumSort;
      collectionScope?: ShelfCollectionFilter;
      searchText?: string;
    }
  | { tab: 'artist_local'; id: number; discographyTab?: ArtistDiscographyTab }
  | { tab: 'artist_catalog'; provider: string; id: string; discographyTab?: ArtistDiscographyTab }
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

function normalizeView(view: ViewState): ViewState {
  switch (view.tab) {
    case 'dig':
      return {
        tab: 'dig',
        mode: view.mode ?? 'catalog',
        query: view.query ?? '',
      };
    case 'shelf':
      return {
        tab: 'shelf',
        sub: view.sub,
        collectionView: view.collectionView ?? useUiPrefsStore.getState().defaultShelfView,
        albumSort: view.albumSort ?? 'recent',
        collectionScope: view.collectionScope ?? 'all',
        searchText: view.searchText ?? '',
      };
    case 'artist_local':
      return {
        ...view,
        discographyTab: view.discographyTab ?? 'album',
      };
    case 'artist_catalog':
      return {
        ...view,
        discographyTab: view.discographyTab ?? 'album',
      };
    default:
      return view;
  }
}

function hashForView(view: ViewState): string {
  switch (view.tab) {
    case 'desk':
      return '#/desk';
    case 'dig': {
      const params = new URLSearchParams();
      if (view.mode && view.mode !== 'catalog') params.set('mode', view.mode);
      if (view.query?.trim()) params.set('q', view.query.trim());
      const qs = params.toString();
      return qs ? `#/dig?${qs}` : '#/dig';
    }
    case 'shelf': {
      const base = `#/shelf/${view.sub}`;
      if (view.sub === 'collection' && view.collectionView) {
        return `${base}?view=${view.collectionView}`;
      }
      return base;
    }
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

function viewKeyForAnimation(view: ViewState): string {
  switch (view.tab) {
    case 'desk':
      return 'desk';
    case 'dig':
      return 'dig';
    case 'shelf':
      return `shelf:${view.sub}`;
    case 'artist_local':
      return `artist_local:${view.id}`;
    case 'artist_catalog':
      return `artist_catalog:${view.provider}:${view.id}`;
    case 'album_local':
      return `album_local:${view.id}`;
    case 'album_catalog':
      return `album_catalog:${view.provider}:${view.id}:${view.localAlbumId ?? ''}`;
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
    const params = queryPart ? new URLSearchParams(queryPart) : null;
    const rawMode = params?.get('mode');
    const mode: DigSourceMode = rawMode === 'peers' ? 'peers' : 'catalog';
    const query = params?.get('q') ?? '';
    return normalizeView({ tab: 'dig', mode, query });
  }
  if (segments[0] === 'shelf') {
    const sub = segments[1];
    const params = queryPart ? new URLSearchParams(queryPart) : null;
    const rawView = params?.get('view');
    const collectionView: ShelfViewMode | undefined =
      rawView === 'artists' || rawView === 'albums' ? rawView : undefined;
    if (sub === 'wanted' || sub === 'lab' || sub === 'collection') {
      return normalizeView({ tab: 'shelf', sub, collectionView });
    }
    return normalizeView({ tab: 'shelf', sub: 'collection', collectionView });
  }
  if (segments[0] === 'artist' && segments.length >= 3) {
    if (segments[1] === 'local') {
      const id = Number(segments[2]);
      if (Number.isFinite(id) && id > 0) {
        return normalizeView({ tab: 'artist_local', id });
      }
      return { tab: 'desk' };
    }
    try {
      const provider = decodeURIComponent(segments[1]);
      const id = decodeURIComponent(segments.slice(2).join('/'));
      if (provider && id) {
        return normalizeView({ tab: 'artist_catalog', provider, id });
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
      return true;
    case 'dig': {
      const rhs = b as Extract<ViewState, { tab: 'dig' }>;
      return (a.mode ?? 'catalog') === (rhs.mode ?? 'catalog') && (a.query ?? '') === (rhs.query ?? '');
    }
    case 'shelf': {
      const rhs = b as Extract<ViewState, { tab: 'shelf' }>;
      return (
        a.sub === rhs.sub &&
        (a.collectionView ?? 'albums') === (rhs.collectionView ?? 'albums')
      );
    }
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

const MAX_HISTORY_ENTRIES = 100;

interface NavHistoryEntry {
  view: ViewState;
  scrollY: number;
}

interface NavStackState {
  stack: NavHistoryEntry[];
  idx: number;
}

function getInitialNavState(): NavStackState {
  return { stack: [{ view: normalizeView(parseHashToView(window.location.hash)), scrollY: 0 }], idx: 0 };
}

function Shell() {
  useBackendWebSocket();
  const initialNavRef = useRef<NavStackState | null>(null);
  if (initialNavRef.current === null) {
    initialNavRef.current = getInitialNavState();
  }
  const navRef = useRef<NavStackState>(initialNavRef.current);

  const [view, setView] = useState<ViewState>(initialNavRef.current.stack[0].view);
  const [historyIdx, setHistoryIdx] = useState<number>(0);
  const [historyLen, setHistoryLen] = useState<number>(1);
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

  const restoreScroll = useCallback((targetY: number) => {
    const apply = () => {
      window.scrollTo({ top: targetY, behavior: 'instant' as ScrollBehavior });
    };
    window.requestAnimationFrame(() => {
      apply();
      if (targetY > 0) {
        window.requestAnimationFrame(apply);
      }
    });
  }, []);

  const syncHash = useCallback((next: ViewState) => {
    const state: CrateHistoryState = { __crate: true, idx: navRef.current.idx, view: next };
    window.history.replaceState(state, '', hashForView(next));
  }, []);

  const commitNav = useCallback(
    (nextStack: NavHistoryEntry[], nextIdx: number, scrollTarget?: number) => {
      const nextEntry = nextStack[nextIdx];
      navRef.current = { stack: nextStack, idx: nextIdx };
      syncHash(nextEntry.view);
      setView(nextEntry.view);
      setHistoryIdx(nextIdx);
      setHistoryLen(nextStack.length);
      restoreScroll(scrollTarget ?? nextEntry.scrollY);
    },
    [syncHash, restoreScroll],
  );

  const patchCurrentView = useCallback(
    (updater: (current: ViewState) => ViewState) => {
      const { stack, idx } = navRef.current;
      const cur = stack[idx];
      if (!cur) return;
      const nextView = normalizeView(updater(cur.view));
      const nextStack = stack.slice();
      nextStack[idx] = { ...cur, view: nextView };
      navRef.current = { stack: nextStack, idx };
      syncHash(nextView);
      setView(nextView);
    },
    [syncHash],
  );

  const pushView = useCallback(
    (rawNext: ViewState) => {
      const next = normalizeView(rawNext);
      const { stack, idx } = navRef.current;
      const current = stack[idx];
      if (current && viewsEqual(current.view, next)) return;
      const trimmed = stack.slice(0, idx + 1);
      if (trimmed[idx]) {
        trimmed[idx] = { ...trimmed[idx], scrollY: window.scrollY };
      }
      trimmed.push({ view: next, scrollY: 0 });
      const bounded =
        trimmed.length > MAX_HISTORY_ENTRIES
          ? trimmed.slice(trimmed.length - MAX_HISTORY_ENTRIES)
          : trimmed;
      commitNav(bounded, bounded.length - 1, 0);
    },
    [commitNav],
  );

  const goBack = useCallback(() => {
    const { stack, idx } = navRef.current;
    if (idx > 0) {
      const nextStack = stack.slice();
      nextStack[idx] = { ...nextStack[idx], scrollY: window.scrollY };
      commitNav(nextStack, idx - 1, nextStack[idx - 1].scrollY);
      return;
    }
    const cur = stack[idx]?.view;
    if (
      cur &&
      (cur.tab === 'artist_local' ||
        cur.tab === 'album_local' ||
        cur.tab === 'artist_catalog' ||
        cur.tab === 'album_catalog')
    ) {
      pushView(
        cur.tab === 'artist_catalog' || cur.tab === 'album_catalog'
          ? { tab: 'dig' }
          : { tab: 'shelf', sub: 'collection' },
      );
    }
  }, [commitNav, pushView]);

  const goForward = useCallback(() => {
    const { stack, idx } = navRef.current;
    if (idx < stack.length - 1) {
      const nextStack = stack.slice();
      nextStack[idx] = { ...nextStack[idx], scrollY: window.scrollY };
      commitNav(nextStack, idx + 1, nextStack[idx + 1].scrollY);
    }
  }, [commitNav]);

  // Normalize initial hash entry & wire owned Back/Forward (Mouse 4/5, Alt+Arrows) + global hotkeys
  useEffect(() => {
    if (window.location.hash.startsWith('#/settings')) {
      openSettings('appearance');
    }
    const initialEntry = navRef.current.stack[navRef.current.idx];
    syncHash(initialEntry.view);

    const onHashChange = () => {
      const parsed = normalizeView(parseHashToView(window.location.hash));
      const cur = navRef.current.stack[navRef.current.idx]?.view;
      if (!cur || !viewsEqual(cur, parsed)) {
        pushView(parsed);
      }
    };

    const suppressSideButtonDown = (e: MouseEvent) => {
      if (e.button === 3 || e.button === 4) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    const handleSideButtonUp = (e: MouseEvent) => {
      if (e.button === 3) {
        e.preventDefault();
        e.stopPropagation();
        goBack();
      } else if (e.button === 4) {
        e.preventDefault();
        e.stopPropagation();
        goForward();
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
      if (e.altKey && e.key === 'ArrowLeft') {
        e.preventDefault();
        goBack();
        return;
      } else if (e.altKey && e.key === 'ArrowRight') {
        e.preventDefault();
        goForward();
        return;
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

    window.addEventListener('hashchange', onHashChange);
    window.addEventListener('mousedown', suppressSideButtonDown, { capture: true });
    window.addEventListener('mouseup', handleSideButtonUp, { capture: true });
    window.addEventListener('auxclick', suppressSideButtonDown, { capture: true });
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('hashchange', onHashChange);
      window.removeEventListener('mousedown', suppressSideButtonDown, { capture: true });
      window.removeEventListener('mouseup', handleSideButtonUp, { capture: true });
      window.removeEventListener('auxclick', suppressSideButtonDown, { capture: true });
      window.removeEventListener('keydown', onKey);
    };
  }, [openSettings, toggleCommandPalette, openCommandPalette, zoomIn, zoomOut, resetZoom, goBack, goForward, pushView, syncHash]);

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
  const canGoForward = historyIdx < historyLen - 1;

  const activeRoot: RootTab =
    view.tab === 'artist_local' || view.tab === 'album_local'
      ? 'shelf'
      : view.tab === 'artist_catalog' || view.tab === 'album_catalog'
        ? 'dig'
        : view.tab;

  const showSoulseekChip = !!slskd && (!slskd.logged_in || slskd.paused_by_user || !!slskd.error);
  const soulseekLedTone = slskd?.error
    ? 'error'
    : slskd?.paused_by_user
      ? 'paused'
      : 'offline';

  const viewKey = viewKeyForAnimation(view);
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
                <CaretLeft size={14} weight="regular" />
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
                <CaretRight size={14} weight="regular" />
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
                {
                  value: 'desk',
                  label: 'Desk',
                  icon: <SquaresFour size={14} weight={activeRoot === 'desk' ? 'fill' : 'regular'} />,
                  tourId: 'desk',
                },
                {
                  value: 'dig',
                  label: 'Dig',
                  icon: <Compass size={14} weight={activeRoot === 'dig' ? 'fill' : 'regular'} />,
                  tourId: 'dig',
                },
                {
                  value: 'shelf',
                  label: 'Shelf',
                  icon: <VinylRecord size={14} weight={activeRoot === 'shelf' ? 'fill' : 'regular'} />,
                  tourId: 'shelf',
                },
              ]}
            />

            <button
              type="button"
              onClick={openCommandPalette}
              title="Open Quick Search & Commands (Ctrl+K)"
              className="crate-press inline-flex h-7 items-center gap-2 rounded-[6px] border border-hairline bg-desk px-2.5 text-[12px] font-medium text-ink-2 hover:border-hairline-strong hover:text-ink"
            >
              <MagnifyingGlass size={14} weight="regular" className="text-muted" />
              <span className="hidden md:inline">Search</span>
              <kbd className="rounded-[4px] border border-hairline bg-canvas px-1.5 py-0.5 font-mono-spec text-[10.5px] leading-none text-ink-2">
                Ctrl K
              </kbd>
            </button>
          </div>

          {/* Right: flexible drag spacer + Live Transfers + Soulseek Status (only when degraded) + Settings + Window Controls */}
          <div {...dragProps} className="flex h-full min-w-0 flex-1 items-center justify-end">
            <div {...dragProps} className="h-full flex-1" />

            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                data-tour-id="deck"
                onClick={() => setDrawerOpen(true)}
                title="Open Tape Deck transfers drawer (T)"
                className="crate-press inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-hairline bg-desk px-2.5 text-[12px] font-medium text-ink hover:border-hairline-strong hover:bg-hover"
              >
                <CassetteTape size={14} weight={activeJobs > 0 ? 'fill' : 'regular'} className="text-accent" />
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

              {showSoulseekChip && (
                <button
                  type="button"
                  onClick={() => openSettings('soulseek')}
                  title={
                    slskd?.error
                      ? `Soulseek daemon: ${slskd.error}`
                      : 'Soulseek daemon status & Nicotine+ pause'
                  }
                  className="crate-press hidden h-7 items-center gap-1.5 rounded-[6px] border border-hairline bg-desk px-2.5 text-[12px] font-medium text-ink-2 hover:border-hairline-strong hover:text-ink lg:inline-flex"
                >
                  <HardwareLed tone={soulseekLedTone} />
                  <span>
                    {slskd?.error
                      ? 'Error'
                      : slskd?.paused_by_user
                        ? 'Paused'
                        : 'Offline'}
                  </span>
                </button>
              )}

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
                <GearSix size={14} weight="regular" />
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
              sourceMode={view.mode ?? 'catalog'}
              initialQuery={view.query ?? ''}
              onChangeSourceMode={(mode) =>
                pushView({ tab: 'dig', mode, query: view.query ?? '' })
              }
              onChangeQuery={(query, mode) =>
                patchCurrentView((cur) =>
                  cur.tab === 'dig' ? { ...cur, mode, query } : cur,
                )
              }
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
              collectionView={view.collectionView}
              albumSort={view.albumSort}
              collectionScope={view.collectionScope}
              searchText={view.searchText}
              onChangeSubTab={(sub) =>
                pushView({
                  tab: 'shelf',
                  sub,
                  collectionView: view.collectionView,
                  albumSort: view.albumSort,
                  collectionScope: view.collectionScope,
                  searchText: view.searchText,
                })
              }
              onChangeCollectionView={(collectionView) =>
                pushView({
                  ...view,
                  collectionView,
                })
              }
              onPatchCollectionState={(patch) =>
                patchCurrentView((cur) =>
                  cur.tab === 'shelf' ? { ...cur, ...patch } : cur,
                )
              }
              onOpenLocalAlbum={(id) => pushView({ tab: 'album_local', id })}
              onOpenLocalArtist={(id) => pushView({ tab: 'artist_local', id })}
            />
          )}
          {view.tab === 'artist_local' && (
            <ArtistDetailPage
              mode="local"
              localArtistId={view.id}
              discographyTab={view.discographyTab ?? 'album'}
              onChangeDiscographyTab={(discographyTab) =>
                patchCurrentView((cur) =>
                  cur.tab === 'artist_local' ? { ...cur, discographyTab } : cur,
                )
              }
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
              discographyTab={view.discographyTab ?? 'album'}
              onChangeDiscographyTab={(discographyTab) =>
                patchCurrentView((cur) =>
                  cur.tab === 'artist_catalog' ? { ...cur, discographyTab } : cur,
                )
              }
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
            { id: 'desk', label: 'Desk', icon: SquaresFour },
            { id: 'dig', label: 'Dig', icon: Compass },
            { id: 'shelf', label: 'Shelf', icon: VinylRecord },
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
              <Icon size={16} weight={active ? 'fill' : 'regular'} />
              <span>{label}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={openCommandPalette}
          className="crate-press flex flex-col items-center gap-0.5 py-1 text-[12px] text-ink-2"
        >
          <MagnifyingGlass size={16} weight="regular" />
          <span>Search</span>
        </button>
      </nav>

      <MiniPlayerBar />
      <ToastHost />
      <ContextMenuHost />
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
          pushView({ tab: 'dig', mode, query: q });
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
