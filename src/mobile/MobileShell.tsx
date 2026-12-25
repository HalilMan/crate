import {
  Component,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ErrorInfo,
  type ReactNode,
} from 'react';
import { App as CapApp } from '@capacitor/app';
import { api } from '../api/client';
import { useBackendWebSocket } from '../api/ws';
import type { DownloadJob } from '../api/types';
import { useCandidatePickerStore } from '../components/CandidatePickerModal';
import { MiniPlayerBar, usePlayerStore, type PlayerTrack } from '../components/MiniPlayerBar';
import { QuickTourOverlay } from '../components/QuickTourOverlay';
import { ToastHost } from '../components/ToastHost';
import { UpdateToastBanner } from '../components/UpdateToastBanner';
import { LAST_SEEN_VERSION_KEY, WhatsNewModal } from '../components/WhatsNewModal';
import { isNativeMobile, useConnectionStore } from '../state/connection';
import { useDownloadsUiStore, useLiveDownloadJobs } from '../state/downloadsUi';
import { useOfflineQueueStore } from '../state/offlineQueue';
import { useUiPrefsStore } from '../state/uiPrefs';
import { APP_VERSION, useUpdaterStore } from '../state/updater';
import { Button, EmptyState, Icon, IconButton } from '../ui';
import {
  MobileAlbumView,
  MobileArtistView,
  type MobileHeaderActionConfig,
} from './MobileDetailViews';
import { MobileDeckTab } from './MobileDeckTab';
import { MobileDeskTab } from './MobileDeskTab';
import { MobileDigTab } from './MobileDigTab';
import { initMobileNative, notifyMobile } from './mobileNative';
import { MobilePlayerSheet } from './MobilePlayerSheet';
import {
  MobileCertSheet,
  MobilePickSourceSheet,
  MobileSettingsPage,
  type MobileCertPayload,
} from './MobileSheets';
import { MobileShelfTab, type MobileShelfSub } from './MobileShelfTab';
import { PairingScreen } from './PairingScreen';

class MobileViewErrorBoundary extends Component<
  { children: ReactNode; onReset: () => void },
  { hasError: boolean }
> {
  state = { hasError: false };

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[MobileShell] View render error:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <EmptyState
          icon="error_outline"
          title="Something went wrong"
          description="This view ran into an unexpected error."
          action={
            <Button
              variant="secondary"
              size="lg"
              icon="refresh"
              onClick={() => {
                this.setState({ hasError: false });
                this.props.onReset();
              }}
            >
              Reload View
            </Button>
          }
        />
      );
    }
    return this.props.children;
  }
}

type MobileView =
  | { tab: 'desk' }
  | { tab: 'dig' }
  | { tab: 'shelf'; sub: MobileShelfSub }
  | { tab: 'deck' }
  | { tab: 'settings' }
  | { tab: 'album_local'; id: number }
  | { tab: 'album_catalog'; provider: string; id: string; localAlbumId?: number | null }
  | { tab: 'album_offline'; provider: string; id: string }
  | { tab: 'artist_local'; id: number }
  | { tab: 'artist_catalog'; provider: string; id: string };

function viewScrollKey(view: MobileView, depth: number): string {
  if (view.tab === 'shelf') return `root:shelf:${view.sub}`;
  if (view.tab === 'desk' || view.tab === 'dig' || view.tab === 'deck') {
    return `root:${view.tab}`;
  }
  return `stack:${depth}:${view.tab}:${'id' in view ? view.id : ''}`;
}

function viewHeaderTitle(view: MobileView): string {
  switch (view.tab) {
    case 'desk':
      return 'Home';
    case 'dig':
      return 'Search';
    case 'shelf':
      return 'Library';
    case 'deck':
      return 'Downloads';
    case 'settings':
      return 'Settings';
    case 'album_local':
    case 'album_catalog':
    case 'album_offline':
      return 'Album';
    case 'artist_local':
    case 'artist_catalog':
      return 'Artist';
  }
}

export function MobileShell() {
  const {
    hydrated,
    serverBaseUrl,
    authToken,
    pcStatus,
    authError,
    hydrate: hydrateConn,
    checkHealth,
  } = useConnectionStore();
  const { hydrate: hydrateOffline, items: offlineItems, flushToPc } = useOfflineQueueStore();
  const pushToast = useDownloadsUiStore((s) => s.pushToast);
  const hasMiniPlayer = usePlayerStore((s) => Boolean(s.current));

  const [stack, setStack] = useState<MobileView[]>([{ tab: 'desk' }]);
  const [scrolled, setScrolled] = useState(false);
  const [pickerJob, setPickerJob] = useState<DownloadJob | null>(null);
  const storePickerJob = useCandidatePickerStore((s) => s.job);
  const closeStorePicker = useCandidatePickerStore((s) => s.closePicker);
  const [certTarget, setCertTarget] = useState<MobileCertPayload | null>(null);
  const [playerSheetOpen, setPlayerSheetOpen] = useState(false);
  const [headerAction, setHeaderAction] = useState<MobileHeaderActionConfig | null>(null);
  const autoCheckUpdates = useUiPrefsStore((s) => s.autoCheckUpdates);
  const openWhatsNew = useUiPrefsStore((s) => s.openWhatsNew);
  const checkAndroid = useUpdaterStore((s) => s.checkAndroid);

  const mainScrollRef = useRef<HTMLElement | null>(null);
  const scrollPositionsRef = useRef<Map<string, number>>(new Map());
  const pendingScrollTargetRef = useRef<number | null>(null);
  const stackRef = useRef(stack);
  stackRef.current = stack;

  const activePickerJob = pickerJob ?? storePickerJob;
  const closeAnyPicker = useCallback(() => {
    setPickerJob(null);
    closeStorePicker();
  }, [closeStorePicker]);

  const currentView = stack[stack.length - 1] ?? { tab: 'desk' };
  const isPaired = isNativeMobile()
    ? Boolean(serverBaseUrl && authToken)
    : Boolean(serverBaseUrl || authToken !== undefined);
  const isOnline = pcStatus === 'online';

  useEffect(() => {
    void initMobileNative();
    void hydrateConn();
    void hydrateOffline();
  }, [hydrateConn, hydrateOffline]);

  useEffect(() => {
    if (!hydrated || !autoCheckUpdates) return;
    const t = window.setTimeout(() => {
      void checkAndroid();
    }, 3200);
    return () => window.clearTimeout(t);
  }, [hydrated, autoCheckUpdates, checkAndroid]);

  useEffect(() => {
    if (!hydrated || !isPaired) return;
    try {
      if (localStorage.getItem(LAST_SEEN_VERSION_KEY) !== APP_VERSION) {
        const t = window.setTimeout(() => openWhatsNew(), 700);
        return () => window.clearTimeout(t);
      }
    } catch {
      // ignore
    }
  }, [hydrated, isPaired, openWhatsNew]);

  // Health polling + app resume auto-sync
  const prevOnlineRef = useRef(false);
  useEffect(() => {
    if (!hydrated || !serverBaseUrl) return;

    const runCheck = async () => {
      const ok = await checkHealth();
      if (ok && useOfflineQueueStore.getState().items.length > 0) {
        const res = await flushToPc();
        if (res.synced > 0) {
          pushToast({
            title: `Synced ${res.synced} queued track${res.synced === 1 ? '' : 's'}`,
            subtitle: 'Sent to PC Soulseek queue',
            tone: 'success',
          });
          void notifyMobile(
            'Crate Synced Offline Queue',
            `Enqueued ${res.synced} track${res.synced === 1 ? '' : 's'} on your PC.`,
          );
        }
      }
      prevOnlineRef.current = ok;
    };

    void runCheck();
    const timer = window.setInterval(() => {
      void runCheck();
    }, 12000);

    let listenerHandle: { remove: () => Promise<void> } | null = null;
    if (isNativeMobile()) {
      void CapApp.addListener('appStateChange', ({ isActive }) => {
        if (isActive) void runCheck();
      }).then((h) => {
        listenerHandle = h;
      });
    }

    return () => {
      window.clearInterval(timer);
      void listenerHandle?.remove();
    };
  }, [hydrated, serverBaseUrl, checkHealth, flushToPc, pushToast]);

  useBackendWebSocket({ enabled: hydrated && isPaired && isOnline });

  const { data: jobs = [] } = useLiveDownloadJobs();
  const activeCount = jobs.filter((j) =>
    ['queued', 'awaiting_selection', 'searching', 'downloading', 'verifying', 'importing'].includes(
      j.status,
    ),
  ).length;
  const needsActionCount = jobs.filter(
    (j) => j.status === 'awaiting_selection' || j.status === 'needs_review' || j.status === 'failed',
  ).length;

  // Watch transfer state transitions for native notifications
  const prevStatusesRef = useRef<Map<string, DownloadJob['status']>>(new Map());
  useEffect(() => {
    const prev = prevStatusesRef.current;
    if (prev.size > 0) {
      for (const j of jobs) {
        const old = prev.get(j.id);
        if (old && old !== j.status) {
          if (j.status === 'completed') {
            void notifyMobile(
              `Imported: ${j.target_track}`,
              `${j.target_artist} · Verified in library`,
            );
          } else if (j.status === 'awaiting_selection') {
            void notifyMobile(
              `Pick Source: ${j.target_track}`,
              `${j.target_artist} needs manual peer selection`,
            );
          }
        }
      }
    }
    const nextMap = new Map<string, DownloadJob['status']>();
    for (const j of jobs) nextMap.set(j.id, j.status);
    prevStatusesRef.current = nextMap;
  }, [jobs]);

  const saveCurrentScroll = useCallback(() => {
    const curStack = stackRef.current;
    const top = curStack[curStack.length - 1];
    if (!top) return;
    const key = viewScrollKey(top, curStack.length);
    scrollPositionsRef.current.set(key, mainScrollRef.current?.scrollTop ?? 0);
  }, []);

  const scheduleScrollRestore = useCallback((view: MobileView, depth: number, forceZero = false) => {
    const key = viewScrollKey(view, depth);
    pendingScrollTargetRef.current = forceZero ? 0 : (scrollPositionsRef.current.get(key) ?? 0);
  }, []);

  // Restore scroll synchronously after React commits view change, plus a post-paint pass for cached lists
  useLayoutEffect(() => {
    const target = pendingScrollTargetRef.current;
    if (target === null) return;
    pendingScrollTargetRef.current = null;
    const apply = () => {
      const el = mainScrollRef.current;
      if (!el) return;
      el.scrollTo({ top: target, behavior: 'instant' as ScrollBehavior });
      setScrolled(el.scrollTop > 4);
    };
    apply();
    const r1 = window.requestAnimationFrame(() => {
      apply();
      if (target > 0) {
        window.requestAnimationFrame(apply);
      }
    });
    return () => window.cancelAnimationFrame(r1);
  }, [stack]);

  const pushView = useCallback(
    (next: MobileView) => {
      saveCurrentScroll();
      setStack((s) => {
        const nextStack = [...s.slice(-16), next];
        scheduleScrollRestore(next, nextStack.length, true);
        return nextStack;
      });
    },
    [saveCurrentScroll, scheduleScrollRestore],
  );

  const switchRootTab = useCallback(
    (tab: 'desk' | 'dig' | 'shelf' | 'deck', shelfSub: MobileShelfSub = 'albums') => {
      saveCurrentScroll();
      const nextView: MobileView =
        tab === 'shelf' ? { tab: 'shelf', sub: shelfSub } : { tab };
      setStack([nextView]);
      scheduleScrollRestore(nextView, 1);
    },
    [saveCurrentScroll, scheduleScrollRestore],
  );

  const openSettings = useCallback(() => {
    const cur = stackRef.current[stackRef.current.length - 1];
    if (cur?.tab === 'settings') return;
    pushView({ tab: 'settings' });
  }, [pushView]);

  const goBack = useCallback(() => {
    saveCurrentScroll();
    setStack((s) => {
      if (s.length <= 1) return s;
      const nextStack = s.slice(0, -1);
      const prevView = nextStack[nextStack.length - 1];
      if (prevView) scheduleScrollRestore(prevView, nextStack.length);
      return nextStack;
    });
  }, [saveCurrentScroll, scheduleScrollRestore]);

  const handleOpenAlbumFromPlayer = useCallback(
    (track: PlayerTrack) => {
      if (track.localAlbumId) {
        pushView({ tab: 'album_local', id: track.localAlbumId });
      } else if (track.catalogProvider && track.catalogId) {
        if (isOnline) {
          pushView({ tab: 'album_catalog', provider: track.catalogProvider, id: track.catalogId });
        } else {
          pushView({ tab: 'album_offline', provider: track.catalogProvider, id: track.catalogId });
        }
      }
    },
    [pushView, isOnline],
  );

  const handleOpenArtistFromPlayer = useCallback(
    (track: PlayerTrack) => {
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
      if (!name || !isOnline) return;
      void api
        .resolveCatalogArtistByName(name)
        .then((match) => {
          if (match?.local_artist_id) {
            pushView({ tab: 'artist_local', id: match.local_artist_id });
          } else if (match) {
            pushView({ tab: 'artist_catalog', provider: match.provider, id: match.id });
          }
        })
        .catch(() => {});
    },
    [pushView, isOnline],
  );

  // Android Hardware Back Gesture
  useEffect(() => {
    if (!isNativeMobile()) return;
    let handle: { remove: () => Promise<void> } | null = null;
    void CapApp.addListener('backButton', () => {
      if (activePickerJob) {
        closeAnyPicker();
        return;
      }
      if (certTarget) {
        setCertTarget(null);
        return;
      }
      if (playerSheetOpen) {
        setPlayerSheetOpen(false);
        return;
      }
      const curStack = stackRef.current;
      if (curStack.length > 1) {
        goBack();
        return;
      }
      if (curStack[0]?.tab !== 'desk') {
        switchRootTab('desk');
        return;
      }
      void CapApp.exitApp();
    }).then((h) => {
      handle = h;
    });
    return () => {
      void handle?.remove();
    };
  }, [activePickerJob, closeAnyPicker, certTarget, playerSheetOpen, goBack, switchRootTab]);

  if (!hydrated) {
    return <div className="h-[100dvh] w-full bg-[var(--pd-surface-0)]" />;
  }

  if (isNativeMobile() && (!serverBaseUrl || !authToken)) {
    return <PairingScreen />;
  }

  if (!isNativeMobile() && (!serverBaseUrl || authError) && authToken === null) {
    const host = window.location.hostname.toLowerCase();
    const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '';
    if (!isLocal) {
      return <PairingScreen />;
    }
  }

  const canBack = stack.length > 1;
  const isSettings = currentView.tab === 'settings';
  const isDetailView =
    currentView.tab === 'album_local' ||
    currentView.tab === 'album_catalog' ||
    currentView.tab === 'album_offline' ||
    currentView.tab === 'artist_local' ||
    currentView.tab === 'artist_catalog';
  const activeRoot =
    isSettings
      ? (stack[0]?.tab === 'desk' ||
        stack[0]?.tab === 'dig' ||
        stack[0]?.tab === 'shelf' ||
        stack[0]?.tab === 'deck'
          ? stack[0].tab
          : 'desk')
      : currentView.tab === 'album_local' || currentView.tab === 'artist_local'
        ? 'shelf'
        : currentView.tab === 'album_catalog' ||
            currentView.tab === 'album_offline' ||
            currentView.tab === 'artist_catalog'
          ? 'dig'
          : currentView.tab;

  const downloadsBadge = activeCount + offlineItems.length;
  const downloadsBadgeWarn = offlineItems.length > 0 || (activeCount === 0 && needsActionCount > 0);
  const titleText = viewHeaderTitle(currentView);

  return (
    <div
      style={
        {
          '--p1a-nav-h': isSettings ? '0px' : '68px',
          '--p1a-mini-offset': hasMiniPlayer && !isSettings ? '72px' : '0px',
        } as CSSProperties
      }
      className="p1a-shell relative flex h-[100dvh] w-full flex-col overflow-hidden bg-[var(--pd-surface-0)] text-[var(--pd-ink-1)]"
    >
      {/* P1A 56px Page-Title Top App Bar — transparent at scroll y=0 on detail views so hero wash flows seamlessly */}
      <header
        style={{
          paddingTop: 'var(--p1a-safe-top)',
          backgroundColor: isDetailView
            ? scrolled
              ? 'var(--pd-surface-1)'
              : 'transparent'
            : scrolled
              ? 'var(--pd-surface-1)'
              : 'var(--pd-surface-0)',
          borderBottom: scrolled ? '1px solid var(--pd-hairline)' : '1px solid transparent',
        }}
        className={isDetailView ? 'absolute left-0 right-0 top-0 z-30' : 'z-30 shrink-0'}
      >
        <div
          style={{
            height: 'var(--p1a-topbar-h)',
            paddingLeft: 'var(--p1a-gutter)',
            paddingRight: 'var(--p1a-gutter)',
          }}
          className="mx-auto flex w-full max-w-lg items-center justify-between gap-2"
        >
          <div className="flex min-w-0 items-center gap-1.5">
            {canBack ? (
              <>
                <IconButton
                  icon="arrow_back"
                  size="lg"
                  variant="ghost"
                  pill
                  onClick={goBack}
                  label="Back"
                  className="-ml-2"
                />
                <h1
                  style={
                    isSettings
                      ? undefined
                      : {
                          fontFamily: 'var(--pd-font-display)',
                          fontSize: '21px',
                          lineHeight: 1.2,
                          fontWeight: 700,
                          letterSpacing: '-0.02em',
                        }
                  }
                  className={`${isSettings ? 'pd-display-md' : ''} truncate text-[var(--pd-ink-1)]`}
                >
                  {titleText}
                </h1>
              </>
            ) : (
              <h1 className="pd-display-md truncate text-[var(--pd-ink-1)]">{titleText}</h1>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {!isOnline && currentView.tab !== 'settings' && (
              <button
                type="button"
                onClick={openSettings}
                className="pd-press inline-flex min-h-[44px] items-center px-1"
                aria-label="PC offline — open connection settings"
              >
                <span
                  style={{
                    borderRadius: 'var(--r-pill)',
                    backgroundColor: 'color-mix(in srgb, var(--pd-warn) 14%, transparent)',
                    color: 'var(--pd-warn)',
                  }}
                  className="pd-micro pd-tabular inline-flex h-8 items-center gap-1.5 px-3"
                >
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: 'var(--pd-warn)' }}
                  />
                  <span>
                    PC Offline
                    {offlineItems.length > 0 ? ` · ${offlineItems.length}` : ''}
                  </span>
                </span>
              </button>
            )}
            {isDetailView && headerAction ? (
              <IconButton
                icon="more_vert"
                size="lg"
                variant="ghost"
                pill
                onClick={headerAction.onPress}
                label={headerAction.label}
                className="-mr-2"
              />
            ) : (
              !isSettings &&
              !isDetailView && (
                <IconButton
                  icon="settings"
                  size="lg"
                  variant="ghost"
                  pill
                  onClick={openSettings}
                  label="Settings"
                  className="-mr-2"
                />
              )
            )}
          </div>
        </div>
      </header>

      {/* Locked Single Scroll Container with Dynamic Mini Player Clearance */}
      <main
        ref={mainScrollRef}
        onScroll={(e) => {
          const next = e.currentTarget.scrollTop > 4;
          if (next !== scrolled) setScrolled(next);
        }}
        style={{
          paddingLeft: 'var(--p1a-gutter)',
          paddingRight: 'var(--p1a-gutter)',
          paddingTop: isDetailView ? '0px' : '12px',
          paddingBottom:
            'calc(var(--p1a-nav-h) + var(--p1a-safe-bottom) + var(--p1a-mini-offset, 0px) + 20px)',
        }}
        className="pd-scrollbar-none min-h-0 flex-1 overflow-y-auto overflow-x-hidden"
      >
        <div className="mx-auto w-full max-w-lg">
          {authError && currentView.tab !== 'settings' && (
            <button
              type="button"
              onClick={openSettings}
              style={{
                marginTop: isDetailView
                  ? 'calc(var(--p1a-safe-top) + var(--p1a-topbar-h) + 8px)'
                  : undefined,
                borderRadius: 'var(--r-lg)',
                backgroundColor: 'color-mix(in srgb, var(--pd-err) 12%, transparent)',
                border: '1px solid color-mix(in srgb, var(--pd-err) 35%, transparent)',
              }}
              className="pd-press mb-4 flex min-h-[48px] w-full items-center gap-2.5 px-3.5 py-2.5 text-left"
            >
              <Icon name="warning" size={20} filled className="shrink-0 text-[var(--pd-err)]" />
              <span className="pd-body-sm font-medium text-[var(--pd-ink-1)]">
                Access token rejected (401) — tap to Re-Pair
              </span>
            </button>
          )}
          <MobileViewErrorBoundary
            key={
              currentView.tab === 'shelf'
                ? `shelf-${currentView.sub ?? 'albums'}`
                : 'id' in currentView
                  ? `${currentView.tab}-${currentView.id}`
                  : currentView.tab
            }
            onReset={() => switchRootTab('desk')}
          >
          <div
            className="pd-view-enter"
          >
            {currentView.tab === 'desk' && (
              <MobileDeskTab
                scrollRef={mainScrollRef}
                onSwitchTab={switchRootTab}
                onOpenLocalAlbum={(id) => pushView({ tab: 'album_local', id })}
                onOpenCatalogAlbum={(provider, id, localAlbumId) =>
                  pushView({ tab: 'album_catalog', provider, id, localAlbumId })
                }
                onOpenCert={setCertTarget}
                onOpenSettings={openSettings}
              />
            )}
            {currentView.tab === 'dig' && (
              <MobileDigTab
                onOpenCatalogArtist={(provider, id) =>
                  pushView({ tab: 'artist_catalog', provider, id })
                }
                onOpenLocalArtist={(id) => pushView({ tab: 'artist_local', id })}
                onOpenCatalogAlbum={(provider, id, localAlbumId) =>
                  pushView({ tab: 'album_catalog', provider, id, localAlbumId })
                }
                onOpenOfflineAlbum={(provider, id) =>
                  pushView({ tab: 'album_offline', provider, id })
                }
                onOpenPicker={setPickerJob}
              />
            )}
            {currentView.tab === 'shelf' && (
              <MobileShelfTab
                scrollRef={mainScrollRef}
                sub={currentView.sub}
                onChangeSub={(sub) => {
                  saveCurrentScroll();
                  const nextView: MobileView = { tab: 'shelf', sub };
                  setStack([nextView]);
                  scheduleScrollRestore(nextView, 1);
                }}
                onOpenLocalAlbum={(id) => pushView({ tab: 'album_local', id })}
                onOpenLocalArtist={(id) => pushView({ tab: 'artist_local', id })}
                onOpenCert={setCertTarget}
              />
            )}
            {currentView.tab === 'deck' && (
              <MobileDeckTab
                scrollRef={mainScrollRef}
                onOpenPicker={setPickerJob}
                onOpenCert={setCertTarget}
              />
            )}
            {currentView.tab === 'settings' && <MobileSettingsPage onClose={goBack} />}
            {currentView.tab === 'album_local' && (
              <MobileAlbumView
                mode="local"
                localAlbumId={currentView.id}
                onOpenLocalArtist={(id) => pushView({ tab: 'artist_local', id })}
                onOpenCatalogArtist={(provider, id) =>
                  pushView({ tab: 'artist_catalog', provider, id })
                }
                onOpenPicker={setPickerJob}
                onOpenCert={setCertTarget}
                onRegisterHeaderAction={setHeaderAction}
              />
            )}
            {currentView.tab === 'album_catalog' && (
              <MobileAlbumView
                mode="catalog"
                catalogProvider={currentView.provider}
                catalogId={currentView.id}
                localAlbumId={currentView.localAlbumId ?? undefined}
                onOpenLocalArtist={(id) => pushView({ tab: 'artist_local', id })}
                onOpenCatalogArtist={(provider, id) =>
                  pushView({ tab: 'artist_catalog', provider, id })
                }
                onOpenPicker={setPickerJob}
                onOpenCert={setCertTarget}
                onRegisterHeaderAction={setHeaderAction}
              />
            )}
            {currentView.tab === 'album_offline' && (
              <MobileAlbumView
                mode="offline"
                catalogProvider={currentView.provider}
                catalogId={currentView.id}
                onOpenPicker={setPickerJob}
                onOpenCert={setCertTarget}
                onRegisterHeaderAction={setHeaderAction}
              />
            )}
            {currentView.tab === 'artist_local' && (
              <MobileArtistView
                mode="local"
                localArtistId={currentView.id}
                onOpenLocalAlbum={(id) => pushView({ tab: 'album_local', id })}
                onOpenCatalogAlbum={(provider, id, localAlbumId) =>
                  pushView({ tab: 'album_catalog', provider, id, localAlbumId })
                }
                onRegisterHeaderAction={setHeaderAction}
              />
            )}
            {currentView.tab === 'artist_catalog' && (
              <MobileArtistView
                mode="catalog"
                catalogProvider={currentView.provider}
                catalogId={currentView.id}
                onOpenLocalAlbum={(id) => pushView({ tab: 'album_local', id })}
                onOpenCatalogAlbum={(provider, id, localAlbumId) =>
                  pushView({ tab: 'album_catalog', provider, id, localAlbumId })
                }
                onRegisterHeaderAction={setHeaderAction}
              />
            )}
          </div>
          </MobileViewErrorBoundary>
        </div>
      </main>

      <MiniPlayerBar
        compact
        hidden={isSettings || playerSheetOpen}
        onExpand={() => setPlayerSheetOpen(true)}
      />
      <MobilePlayerSheet
        open={playerSheetOpen}
        onClose={() => setPlayerSheetOpen(false)}
        onOpenAlbum={handleOpenAlbumFromPlayer}
        onOpenArtist={handleOpenArtistFromPlayer}
        onOpenCert={setCertTarget}
      />
      <ToastHost mobile />

      {/* P1A Full-Width Android 16 / M3E Bottom Navigation Bar (hidden on full-page Settings) */}
      {!isSettings && (
        <nav
          aria-label="Primary navigation"
          style={{
            height: 'calc(var(--p1a-nav-h) + var(--p1a-safe-bottom))',
            paddingBottom: 'var(--p1a-safe-bottom)',
          }}
          className="p1a-bottom-nav fixed bottom-0 left-0 right-0 z-30 flex items-center"
        >
          <div className="mx-auto flex h-full w-full max-w-lg items-center">
            {(
              [
                { id: 'desk', label: 'Home', icon: 'home', badge: 0, warn: false },
                { id: 'dig', label: 'Search', icon: 'search', badge: 0, warn: false },
                { id: 'shelf', label: 'Library', icon: 'library_music', badge: 0, warn: false },
                {
                  id: 'deck',
                  label: 'Downloads',
                  icon: 'download',
                  badge: downloadsBadge,
                  warn: downloadsBadgeWarn,
                },
              ] as const
            ).map(({ id, label, icon, badge, warn }) => {
              const active = activeRoot === id;
              return (
                <button
                  key={id}
                  data-tour-id={id}
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  onClick={() => switchRootTab(id)}
                  className="flex min-h-[56px] flex-1 flex-col items-center justify-center gap-1"
                >
                  <div className="relative flex h-8 w-14 items-center justify-center">
                    <span
                      aria-hidden="true"
                      style={{
                        borderRadius: 'var(--r-pill)',
                        backgroundColor: 'var(--pd-accent-soft)',
                        transition:
                          'transform 220ms var(--pd-ease-spring), opacity 180ms var(--pd-ease-decel)',
                      }}
                      className={`absolute inset-0 ${
                        active ? 'scale-x-100 opacity-100' : 'scale-x-50 opacity-0'
                      }`}
                    />
                    <Icon
                      name={icon}
                      size={24}
                      filled={active}
                      className="relative z-10"
                      style={{ color: active ? 'var(--pd-accent)' : 'var(--pd-ink-2)' }}
                    />
                    {badge > 0 && (
                      <span
                        style={{
                          borderRadius: 'var(--r-pill)',
                          backgroundColor: warn ? 'var(--pd-warn)' : 'var(--pd-accent)',
                          color: warn ? '#141416' : 'var(--pd-accent-ink)',
                        }}
                        className="pd-micro pd-tabular absolute right-[6px] top-[2px] z-20 inline-flex h-[18px] min-w-[18px] items-center justify-center px-1 text-[11px] leading-none"
                      >
                        {badge > 99 ? '99+' : badge}
                      </span>
                    )}
                  </div>
                  <span
                    style={{
                      color: active ? 'var(--pd-accent)' : 'var(--pd-ink-2)',
                    }}
                    className={`text-[12px] leading-tight transition-colors ${
                      active ? 'font-semibold' : 'font-medium'
                    }`}
                  >
                    {label}
                  </span>
                </button>
              );
            })}
          </div>
        </nav>
      )}

      <MobilePickSourceSheet job={activePickerJob} onClose={closeAnyPicker} />
      <MobileCertSheet cert={certTarget} onClose={() => setCertTarget(null)} />
      <WhatsNewModal />
      <QuickTourOverlay />
      <UpdateToastBanner mobile onViewUpdate={openSettings} />
    </div>
  );
}
