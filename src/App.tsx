import { useCallback, useEffect, useRef, useState } from 'react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { api } from './api/client';
import { useBackendWebSocket } from './api/ws';
import { CandidatePickerModal, useCandidatePickerStore } from './components/CandidatePickerModal';
import { CommandPalette } from './components/CommandPalette';
import { FirstRunWizardModal } from './components/FirstRunWizardModal';
import {
  MasteringCertificateModal,
  useCertificateModalStore,
} from './components/MasteringCertificateModal';
import { MiniPlayerBar, usePlayerStore } from './components/MiniPlayerBar';
import { QuickTourOverlay } from './components/QuickTourOverlay';
import { SettingsModal } from './components/SettingsModal';
import { Sidebar } from './components/Sidebar';
import {
  WindowControls,
  getInitialCustomTitlebar,
  isTauriDesktop,
  useWindowDragRegion,
} from './components/Titlebar';
import { ToastHost } from './components/ToastHost';
import { DownloadsPage } from './pages/DownloadsPage';
import { LAST_SEEN_VERSION_KEY, WhatsNewModal } from './components/WhatsNewModal';
import { AlbumDetailPage } from './pages/AlbumDetailPage';
import { ArtistDetailPage } from './pages/ArtistDetailPage';
import { DeskPage } from './pages/DeskPage';
import { DigPage } from './pages/DigPage';
import { ShelfPage } from './pages/ShelfPage';
import { MobileShell } from './mobile/MobileShell';
import { isNativeMobile } from './state/connection';
import { useDownloadsUiStore, useLiveDownloadJobs } from './state/downloadsUi';
import {
  useUiPrefsStore,
  type SettingsTab,
  type ShelfViewMode,
  type SidebarNavId,
} from './state/uiPrefs';
import { APP_VERSION, useUpdaterStore } from './state/updater';
import { ContextMenuHost, Icon, IconButton, TooltipHost } from './ui';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      gcTime: 30 * 60 * 1000,
      refetchOnWindowFocus: false,
      retry: 1,
    },
  },
});

export type ShelfSubTab = 'collection' | 'wanted' | 'lab';
export type ShelfAlbumSort = 'recent' | 'alpha' | 'year' | 'incomplete';
export type ShelfCollectionFilter = 'all' | 'incomplete' | 'following' | 'upgradeable' | 'ignored';
export type ArtistDiscographyTab =
  | 'overview'
  | 'albums'
  | 'singles_eps'
  | 'songs'
  | 'not_in_library';
export type DigSourceMode = 'catalog' | 'peers';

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
  | { tab: 'downloads' }
  | { tab: 'settings'; section?: SettingsTab }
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
    case 'settings':
      return {
        tab: 'settings',
        section: view.section ?? useUiPrefsStore.getState().settingsTab,
      };
    case 'artist_local':
      return {
        ...view,
        discographyTab: view.discographyTab ?? 'overview',
      };
    case 'artist_catalog':
      return {
        ...view,
        discographyTab: view.discographyTab ?? 'overview',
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
    case 'downloads':
      return '#/downloads';
    case 'settings':
      return view.section ? `#/settings/${view.section}` : '#/settings';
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
    case 'downloads':
      return 'downloads';
    case 'settings':
      return 'settings';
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

  if (segments.length === 0 || segments[0] === 'desk' || segments[0] === 'home') {
    return { tab: 'desk' };
  }
  if (segments[0] === 'downloads') {
    return { tab: 'downloads' };
  }
  if (segments[0] === 'settings') {
    const rawSec = segments[1] as SettingsTab | undefined;
    const validSecs: SettingsTab[] = [
      'appearance',
      'sidebar',
      'library',
      'downloads',
      'soulseek',
      'remote',
      'audio',
      'system',
      'updates',
    ];
    const section = rawSec && validSecs.includes(rawSec) ? rawSec : 'appearance';
    return normalizeView({ tab: 'settings', section });
  }
  if (segments[0] === 'dig' || segments[0] === 'search') {
    const params = queryPart ? new URLSearchParams(queryPart) : null;
    const rawMode = params?.get('mode');
    const mode: DigSourceMode = rawMode === 'peers' ? 'peers' : 'catalog';
    const query = params?.get('q') ?? '';
    return normalizeView({ tab: 'dig', mode, query });
  }
  if (segments[0] === 'shelf' || segments[0] === 'library') {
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
  if (segments[0] === 'wanted') {
    return normalizeView({ tab: 'shelf', sub: 'wanted' });
  }
  if (segments[0] === 'mastering') {
    return normalizeView({ tab: 'shelf', sub: 'lab' });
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
    case 'downloads':
      return true;
    case 'settings':
      return (
        (a.section ?? 'appearance') ===
        ((b as Extract<ViewState, { tab: 'settings' }>).section ?? 'appearance')
      );
    case 'dig': {
      const rhs = b as Extract<ViewState, { tab: 'dig' }>;
      return (
        (a.mode ?? 'catalog') === (rhs.mode ?? 'catalog') && (a.query ?? '') === (rhs.query ?? '')
      );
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

function activeSidebarNavForView(view: ViewState): SidebarNavId | 'settings' {
  switch (view.tab) {
    case 'desk':
      return 'home';
    case 'dig':
    case 'artist_catalog':
    case 'album_catalog':
      return 'search';
    case 'shelf':
      if (view.sub === 'wanted') return 'wanted';
      if (view.sub === 'lab') return 'mastering';
      return 'library';
    case 'artist_local':
    case 'album_local':
      return 'library';
    case 'downloads':
      return 'downloads';
    case 'settings':
      return 'settings';
  }
}

const MAX_HISTORY_ENTRIES = 100;

interface NavHistoryEntry {
  view: ViewState;
  scrollTop: number;
}

interface NavStackState {
  stack: NavHistoryEntry[];
  idx: number;
}

function getInitialNavState(): NavStackState {
  return {
    stack: [{ view: normalizeView(parseHashToView(window.location.hash)), scrollTop: 0 }],
    idx: 0,
  };
}

function Shell() {
  useBackendWebSocket();
  const mainRef = useRef<HTMLElement | null>(null);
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

  const drawerOpen = useDownloadsUiStore((s) => s.drawerOpen);
  const setDrawerOpen = useDownloadsUiStore((s) => s.setDrawerOpen);
  const playerOpen = usePlayerStore((s) => Boolean(s.current));

  const {
    settingsOpen,
    settingsTab,
    closeSettings,
    setSettingsTab,
    openWhatsNew,
    toggleCommandPalette,
    openCommandPalette,
    zoomIn,
    zoomOut,
    resetZoom,
    studioTelemetry,
    toggleStudioTelemetry,
    toggleSidebarCollapsed,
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
      if (mainRef.current) {
        mainRef.current.scrollTo({ top: targetY, behavior: 'instant' as ScrollBehavior });
      }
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
      restoreScroll(scrollTarget ?? nextEntry.scrollTop);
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
        trimmed[idx] = { ...trimmed[idx], scrollTop: mainRef.current?.scrollTop ?? 0 };
      }
      trimmed.push({ view: next, scrollTop: 0 });
      const bounded =
        trimmed.length > MAX_HISTORY_ENTRIES
          ? trimmed.slice(trimmed.length - MAX_HISTORY_ENTRIES)
          : trimmed;
      commitNav(bounded, bounded.length - 1, 0);
    },
    [commitNav],
  );

  const openSettingsPage = useCallback(
    (section?: SettingsTab) => {
      if (section) setSettingsTab(section);
      pushView({ tab: 'settings', section: section ?? useUiPrefsStore.getState().settingsTab });
    },
    [pushView, setSettingsTab],
  );

  // Bridge legacy store triggers (`openSettings()` / `setDrawerOpen(true)`) to full-page routes inside `<main>`
  useEffect(() => {
    if (!settingsOpen) return;
    closeSettings();
    pushView({ tab: 'settings', section: settingsTab });
  }, [settingsOpen, settingsTab, closeSettings, pushView]);

  useEffect(() => {
    if (!drawerOpen) return;
    setDrawerOpen(false);
    pushView({ tab: 'downloads' });
  }, [drawerOpen, setDrawerOpen, pushView]);

  const goBack = useCallback(() => {
    const { stack, idx } = navRef.current;
    if (idx > 0) {
      const nextStack = stack.slice();
      nextStack[idx] = { ...nextStack[idx], scrollTop: mainRef.current?.scrollTop ?? 0 };
      commitNav(nextStack, idx - 1, nextStack[idx - 1].scrollTop);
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
      nextStack[idx] = { ...nextStack[idx], scrollTop: mainRef.current?.scrollTop ?? 0 };
      commitNav(nextStack, idx + 1, nextStack[idx + 1].scrollTop);
    }
  }, [commitNav]);

  const handleSelectSidebarNav = useCallback(
    (id: SidebarNavId | 'settings') => {
      switch (id) {
        case 'home':
          pushView({ tab: 'desk' });
          break;
        case 'search':
          pushView({ tab: 'dig' });
          break;
        case 'library':
          pushView({ tab: 'shelf', sub: 'collection' });
          break;
        case 'wanted':
          pushView({ tab: 'shelf', sub: 'wanted' });
          break;
        case 'mastering':
          pushView({ tab: 'shelf', sub: 'lab' });
          break;
        case 'downloads':
          pushView({ tab: 'downloads' });
          break;
        case 'settings':
          openSettingsPage();
          break;
      }
    },
    [pushView, openSettingsPage],
  );

  // Wire owned Back/Forward (Mouse 3/4, Alt+Arrows) + global hotkeys (including Shift+I Studio Telemetry)
  useEffect(() => {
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
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        toggleSidebarCollapsed();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === ',') {
        e.preventDefault();
        openSettingsPage('appearance');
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
      }
      if (e.altKey && e.key === 'ArrowRight') {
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
      }

      const targetEl = e.target as HTMLElement | null;
      const tag = targetEl?.tagName?.toLowerCase() ?? '';
      const isTyping =
        tag === 'input' || tag === 'textarea' || tag === 'select' || !!targetEl?.isContentEditable;
      if (isTyping || e.ctrlKey || e.metaKey || e.altKey) return;

      // Shift+I toggles Studio Telemetry (PD1 Spec §8)
      if (e.shiftKey && e.key.toLowerCase() === 'i') {
        e.preventDefault();
        toggleStudioTelemetry();
        return;
      }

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
        pushView({ tab: 'downloads' });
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
  }, [
    openSettingsPage,
    toggleCommandPalette,
    openCommandPalette,
    zoomIn,
    zoomOut,
    resetZoom,
    toggleStudioTelemetry,
    toggleSidebarCollapsed,
    goBack,
    goForward,
    pushView,
    syncHash,
  ]);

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
  const aggregateDownloadPct =
    activeJobs > 0
      ? Math.max(
          0,
          Math.min(
            100,
            Math.round(
              activeJobsList.reduce((acc, j) => acc + Math.max(0, Math.min(100, j.progress || 0)), 0) /
                activeJobs,
            ),
          ),
        )
      : 0;

  const canGoBack = historyIdx > 0;
  const canGoForward = historyIdx < historyLen - 1;
  const activeSidebarNav = activeSidebarNavForView(view);

  const showSoulseekChip = !!slskd && (!slskd.logged_in || slskd.paused_by_user || !!slskd.error);
  const soulseekToneColor = slskd?.error
    ? 'var(--pd-err)'
    : slskd?.paused_by_user
      ? 'var(--pd-warn)'
      : 'var(--pd-ink-3)';

  const viewKey = viewKeyForAnimation(view);
  const showCustomTitlebar =
    isTauriDesktop() && (settingsData?.custom_titlebar ?? getInitialCustomTitlebar());
  const dragHandlers = useWindowDragRegion(showCustomTitlebar);
  const dragProps = showCustomTitlebar ? { 'data-tauri-drag-region': '' } : {};

  return (
    <div className="h-screen w-screen overflow-hidden flex bg-[var(--pd-surface-0)] text-[var(--pd-ink-1)]">
      {/* Left Column: Full-Height Collapsible Sidebar (Flush Top-Left to Bottom-Left) */}
      <Sidebar
        activeNav={activeSidebarNav}
        onSelectNav={handleSelectSidebarNav}
        activeDownloadCount={activeJobs}
        aggregateDownloadPct={aggregateDownloadPct}
        totalLiveSpeedBps={totalLiveSpeed}
        appIconId={settingsData?.app_icon ?? 'icon1'}
        showCustomTitlebar={showCustomTitlebar}
        onDragMouseDown={dragHandlers.onMouseDown}
        onDragDoubleClick={dragHandlers.onDoubleClick}
      />

      {/* Right Column: Locked 48px Top Strip + Scrolling Main Pane + Floating Mini Player */}
      <div className="relative flex h-full min-w-0 flex-1 flex-col">
        {/* Locked 48px Top Strip */}
        <header
          {...dragProps}
          onMouseDown={dragHandlers.onMouseDown}
          onDoubleClick={dragHandlers.onDoubleClick}
          style={{
            backgroundColor: 'var(--pd-surface-1)',
            borderBottom: '1px solid var(--pd-hairline)',
          }}
          className="z-20 flex h-12 shrink-0 select-none items-center justify-between gap-3 pl-4"
        >
          {/* Left: Back/Forward */}
          <div className="flex shrink-0 items-center gap-1">
            <IconButton
              icon="arrow_back"
              label="Back (Mouse 4 / Alt+Left)"
              size="sm"
              variant="ghost"
              pill
              disabled={!canGoBack}
              onClick={goBack}
            />
            <IconButton
              icon="arrow_forward"
              label="Forward (Mouse 5 / Alt+Right)"
              size="sm"
              variant="ghost"
              pill
              disabled={!canGoForward}
              onClick={goForward}
            />
          </div>

          {/* Flexible Drag Spacer */}
          <div {...dragProps} className="h-full min-w-[24px] flex-1" />

          {/* Right: Warning-only Soulseek chip + Studio Telemetry pill + Update pill + Window Controls */}
          <div className="flex shrink-0 items-center">
            <div className={`flex items-center gap-2 ${showCustomTitlebar ? 'pr-2.5' : 'pr-4'}`}>
              {studioTelemetry && (
                <button
                  type="button"
                  onClick={toggleStudioTelemetry}
                  aria-label="Studio Telemetry active — press Shift+I to toggle"
                  data-pd-tooltip="Studio Telemetry active — press Shift+I to toggle"
                  style={{
                    height: 'var(--pd-h-sm)',
                    borderRadius: 'var(--r-pill)',
                    color: 'var(--pd-ink-1)',
                  }}
                  className="pd-press pd-btn-secondary pd-micro inline-flex items-center gap-1.5 px-3 cursor-pointer"
                >
                  <Icon name="monitoring" size={16} filled />
                  <span>Studio</span>
                </button>
              )}

              {showSoulseekChip && (
                <button
                  type="button"
                  onClick={() => openSettingsPage('soulseek')}
                  title={
                    slskd?.error
                      ? `Soulseek daemon: ${slskd.error}`
                      : 'Soulseek daemon status & Nicotine+ pause'
                  }
                  style={{
                    height: 'var(--pd-h-sm)',
                    borderRadius: 'var(--r-pill)',
                    backgroundColor: `color-mix(in srgb, ${soulseekToneColor} 14%, transparent)`,
                    color: soulseekToneColor,
                  }}
                  className="pd-press pd-micro inline-flex items-center gap-1.5 px-3 cursor-pointer hover:brightness-110"
                >
                  <span
                    className="h-2 w-2 rounded-full shrink-0"
                    style={{ backgroundColor: soulseekToneColor }}
                  />
                  <span>
                    {slskd?.error
                      ? 'Soulseek Error'
                      : slskd?.paused_by_user
                        ? 'Soulseek Paused'
                        : 'Soulseek Offline'}
                  </span>
                </button>
              )}

              {updaterInfo?.available &&
                updaterInfo.version &&
                updaterInfo.version !== skippedUpdateVersion && (
                  <button
                    type="button"
                    onClick={() => openSettingsPage('updates')}
                    title={`Update available: Crate v${updaterInfo.version}`}
                    style={{
                      height: 'var(--pd-h-sm)',
                      borderRadius: 'var(--r-pill)',
                      backgroundColor: 'color-mix(in srgb, var(--pd-hires) 14%, transparent)',
                      color: 'var(--pd-hires)',
                    }}
                    className="pd-press pd-micro pd-tabular inline-flex items-center gap-1.5 px-3 cursor-pointer hover:brightness-110"
                  >
                    <Icon name="upgrade" size={16} filled />
                    <span>v{updaterInfo.version}</span>
                  </button>
                )}
            </div>

            {showCustomTitlebar && (
              <>
                <span
                  aria-hidden="true"
                  style={{ backgroundColor: 'var(--pd-hairline)' }}
                  className="h-5 w-px shrink-0"
                />
                <WindowControls />
              </>
            )}
          </div>
        </header>

        {/* Sole Scrolling Content Pane (Scrollbar Stays Strictly Below 48px Top Strip) */}
        <main
          ref={mainRef}
          className="relative flex-1 overflow-x-hidden overflow-y-auto"
        >
          <div
            className={`mx-auto max-w-[1440px] px-5 py-6 lg:px-8 ${
              playerOpen ? 'pb-28' : 'pb-16'
            }`}
          >
            <div key={viewKey} className="pd-view-enter">
              {view.tab === 'desk' && (
                <DeskPage
                  onOpenDig={() => {
                    pushView({ tab: 'dig' });
                    setDigFocusNonce((n) => n + 1);
                  }}
                  onOpenShelfTab={(sub) => pushView({ tab: 'shelf', sub })}
                  onOpenDownloads={() => pushView({ tab: 'downloads' })}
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
                  onOpenLocalArtist={(id) => pushView({ tab: 'artist_local', id })}
                  onOpenCatalogAlbum={(provider, id, localAlbumId) =>
                    pushView({ tab: 'album_catalog', provider, id, localAlbumId })
                  }
                  onOpenLocalAlbum={(id) => pushView({ tab: 'album_local', id })}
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
                  onOpenCatalogAlbum={(provider, id, localAlbumId) =>
                    pushView({ tab: 'album_catalog', provider, id, localAlbumId })
                  }
                  onOpenLocalArtist={(id) => pushView({ tab: 'artist_local', id })}
                />
              )}
              {view.tab === 'downloads' && <DownloadsPage />}
              {view.tab === 'settings' && <SettingsModal inline />}
              {view.tab === 'artist_local' && (
                <ArtistDetailPage
                  mode="local"
                  localArtistId={view.id}
                  discographyTab={view.discographyTab ?? 'overview'}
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
                  discographyTab={view.discographyTab ?? 'overview'}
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
          </div>
        </main>

        {/* Floating Frosted Mini Player Capsule (Centered over Right Content Pane) */}
        <MiniPlayerBar
          onOpenAlbum={(track) => {
            if (track.localAlbumId) {
              pushView({ tab: 'album_local', id: track.localAlbumId });
            } else if (track.catalogProvider && track.catalogId) {
              pushView({
                tab: 'album_catalog',
                provider: track.catalogProvider,
                id: track.catalogId,
                localAlbumId: track.localAlbumId ?? null,
              });
            }
          }}
          onOpenArtist={(track) => {
            if (track.localArtistId) {
              pushView({ tab: 'artist_local', id: track.localArtistId });
              return;
            }
            if (track.catalogArtistProvider && track.catalogArtistId) {
              pushView({
                tab: 'artist_catalog',
                provider: track.catalogArtistProvider,
                id: track.catalogArtistId,
              });
              return;
            }
            const name = track.artist.trim();
            if (!name) return;
            void api
              .getArtists(name)
              .then((artists) => {
                const exact =
                  artists.find(
                    (a) => a.display_name.trim().toLowerCase() === name.toLowerCase(),
                  ) ?? artists[0];
                if (exact) {
                  pushView({ tab: 'artist_local', id: exact.id });
                } else {
                  setDigPreset({ query: name, mode: 'catalog', nonce: Date.now() });
                  pushView({ tab: 'dig', mode: 'catalog', query: name });
                }
              })
              .catch(() => {
                setDigPreset({ query: name, mode: 'catalog', nonce: Date.now() });
                pushView({ tab: 'dig', mode: 'catalog', query: name });
              });
          }}
        />
      </div>

      {/* Global Overlays & Modals */}
      <ToastHost />
      <ContextMenuHost />
      <TooltipHost />
      <CandidatePickerModal />
      <MasteringCertificateModal />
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

/**
 * Strict Platform Split (PD1 Spec §10):
 * Switch between Desktop Shell and Mobile Shell strictly via `Capacitor.isNativePlatform()`.
 * Desktop NEVER morphs into MobileShell on window resize.
 */
function useShouldUseMobileShell(): boolean {
  if (isNativeMobile()) return true;
  if (import.meta.env.DEV && typeof window !== 'undefined') {
    return window.location.search.includes('mobile=1');
  }
  return false;
}

export default function App() {
  const useMobile = useShouldUseMobileShell();
  return (
    <QueryClientProvider client={queryClient}>
      {useMobile ? <MobileShell /> : <Shell />}
    </QueryClientProvider>
  );
}
