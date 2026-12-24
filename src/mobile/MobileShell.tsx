import { useCallback, useEffect, useRef, useState } from 'react';
import { App as CapApp } from '@capacitor/app';
import { useBackendWebSocket } from '../api/ws';
import type { DownloadJob } from '../api/types';
import { useCandidatePickerStore } from '../components/CandidatePickerModal';
import { MiniPlayerBar } from '../components/MiniPlayerBar';
import { QuickTourOverlay } from '../components/QuickTourOverlay';
import { ToastHost } from '../components/ToastHost';
import { UpdateToastBanner } from '../components/UpdateToastBanner';
import { LAST_SEEN_VERSION_KEY, WhatsNewModal } from '../components/WhatsNewModal';
import { isNativeMobile, useConnectionStore } from '../state/connection';
import { useDownloadsUiStore, useLiveDownloadJobs } from '../state/downloadsUi';
import { useOfflineQueueStore } from '../state/offlineQueue';
import { useUiPrefsStore } from '../state/uiPrefs';
import { APP_VERSION, useUpdaterStore } from '../state/updater';
import { Icon, IconButton } from '../ui';
import { MobileAlbumView, MobileArtistView } from './MobileDetailViews';
import { MobileDeckTab } from './MobileDeckTab';
import { MobileDeskTab } from './MobileDeskTab';
import { MobileDigTab } from './MobileDigTab';
import { initMobileNative, notifyMobile } from './mobileNative';
import {
  MobileCertSheet,
  MobilePickSourceSheet,
  MobileSettingsSheet,
  type MobileCertPayload,
} from './MobileSheets';
import { MobileShelfTab, type MobileShelfSub } from './MobileShelfTab';
import { PairingScreen } from './PairingScreen';

type MobileView =
  | { tab: 'desk' }
  | { tab: 'dig' }
  | { tab: 'shelf'; sub: MobileShelfSub }
  | { tab: 'deck' }
  | { tab: 'album_local'; id: number }
  | { tab: 'album_catalog'; provider: string; id: string; localAlbumId?: number | null }
  | { tab: 'album_offline'; provider: string; id: string }
  | { tab: 'artist_local'; id: number }
  | { tab: 'artist_catalog'; provider: string; id: string };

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

  const [stack, setStack] = useState<MobileView[]>([{ tab: 'desk' }]);
  const [pickerJob, setPickerJob] = useState<DownloadJob | null>(null);
  const storePickerJob = useCandidatePickerStore((s) => s.job);
  const closeStorePicker = useCandidatePickerStore((s) => s.closePicker);
  const [certTarget, setCertTarget] = useState<MobileCertPayload | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const autoCheckUpdates = useUiPrefsStore((s) => s.autoCheckUpdates);
  const openWhatsNew = useUiPrefsStore((s) => s.openWhatsNew);
  const checkAndroid = useUpdaterStore((s) => s.checkAndroid);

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

  const scrollRef = useRef<HTMLDivElement | null>(null);

  const pushView = useCallback((next: MobileView) => {
    setStack((s) => [...s.slice(-16), next]);
    scrollRef.current?.scrollTo(0, 0);
  }, []);

  const switchRootTab = useCallback(
    (tab: 'desk' | 'dig' | 'shelf' | 'deck', shelfSub: MobileShelfSub = 'albums') => {
      if (tab === 'shelf') {
        setStack([{ tab: 'shelf', sub: shelfSub }]);
      } else {
        setStack([{ tab }]);
      }
      scrollRef.current?.scrollTo(0, 0);
    },
    [],
  );

  const goBack = useCallback(() => {
    setStack((s) => (s.length > 1 ? s.slice(0, -1) : s));
    scrollRef.current?.scrollTo(0, 0);
  }, []);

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
      if (settingsOpen) {
        setSettingsOpen(false);
        return;
      }
      setStack((s) => {
        if (s.length > 1) return s.slice(0, -1);
        if (s[0]?.tab !== 'desk') return [{ tab: 'desk' }];
        void CapApp.exitApp();
        return s;
      });
    }).then((h) => {
      handle = h;
    });
    return () => {
      void handle?.remove();
    };
  }, [activePickerJob, closeAnyPicker, certTarget, settingsOpen]);

  if (!hydrated) {
    return <div className="h-full bg-[var(--pd-surface-0)]" />;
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
  const activeRoot =
    currentView.tab === 'album_local' || currentView.tab === 'artist_local'
      ? 'shelf'
      : currentView.tab === 'album_catalog' ||
          currentView.tab === 'album_offline' ||
          currentView.tab === 'artist_catalog'
        ? 'dig'
        : currentView.tab;

  return (
    <div
      ref={scrollRef}
      className="h-full overflow-y-auto overflow-x-hidden bg-[var(--pd-surface-0)] text-[var(--pd-ink-1)]"
    >
      {/* Sticky Top Header seated cleanly below safe-top */}
      <header
        style={{
          backgroundColor: 'var(--pd-surface-1)',
          borderBottom: '1px solid var(--pd-hairline)',
        }}
        className="sticky top-0 z-30 safe-top"
      >
        <div className="mx-auto flex max-w-lg items-center justify-between gap-2 px-4 py-2.5">
          <div className="flex items-center gap-2.5">
            {canBack ? (
              <IconButton
                icon="arrow_back"
                size="sm"
                variant="secondary"
                onClick={goBack}
                label="Back"
              />
            ) : (
              <img
                src="/app-icons/icon1.png"
                alt="Crate"
                className="h-8 w-8 rounded-[8px] object-cover"
              />
            )}
            <span className="pd-heading-sm text-[var(--pd-ink-1)]">Crate</span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              style={{
                height: 'var(--pd-h-sm)',
                borderRadius: 'var(--r-pill)',
                backgroundColor: isOnline
                  ? 'color-mix(in srgb, var(--pd-ok) 12%, transparent)'
                  : 'var(--pd-surface-2)',
                color: isOnline ? 'var(--pd-ok)' : 'var(--pd-ink-2)',
              }}
              className="pd-press pd-micro inline-flex items-center gap-1.5 px-3"
            >
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: isOnline ? 'var(--pd-ok)' : 'var(--pd-ink-3)' }}
              />
              <span>{isOnline ? 'PC Online' : 'PC Offline'}</span>
            </button>
            <IconButton
              icon="settings"
              size="sm"
              variant="secondary"
              onClick={() => setSettingsOpen(true)}
              label="Settings"
            />
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-lg px-4 pt-4 pb-32">
        {authError && (
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            style={{
              borderRadius: 'var(--r-lg)',
              backgroundColor: 'color-mix(in srgb, var(--pd-err) 12%, transparent)',
              border: '1px solid color-mix(in srgb, var(--pd-err) 35%, transparent)',
            }}
            className="pd-press mb-3 flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left"
          >
            <Icon name="warning" size={18} filled className="shrink-0 text-[var(--pd-err)]" />
            <span className="pd-body-sm font-medium text-[var(--pd-ink-1)]">
              Access token rejected (401) — tap to Re-Pair
            </span>
          </button>
        )}
        <div
          key={
            currentView.tab === 'shelf'
              ? `shelf-${currentView.sub ?? 'albums'}`
              : 'id' in currentView
                ? `${currentView.tab}-${currentView.id}`
                : currentView.tab
          }
          className="pd-view-enter"
        >
        {currentView.tab === 'desk' && (
          <MobileDeskTab
            onSwitchTab={switchRootTab}
            onOpenLocalAlbum={(id) => pushView({ tab: 'album_local', id })}
            onOpenCatalogAlbum={(provider, id, localAlbumId) =>
              pushView({ tab: 'album_catalog', provider, id, localAlbumId })
            }
            onOpenCert={setCertTarget}
            onOpenSettings={() => setSettingsOpen(true)}
          />
        )}
        {currentView.tab === 'dig' && (
          <MobileDigTab
            onOpenCatalogArtist={(provider, id) =>
              pushView({ tab: 'artist_catalog', provider, id })
            }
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
            sub={currentView.sub}
            onChangeSub={(sub) => setStack([{ tab: 'shelf', sub }])}
            onOpenLocalAlbum={(id) => pushView({ tab: 'album_local', id })}
            onOpenLocalArtist={(id) => pushView({ tab: 'artist_local', id })}
            onOpenCert={setCertTarget}
          />
        )}
        {currentView.tab === 'deck' && (
          <MobileDeckTab onOpenPicker={setPickerJob} onOpenCert={setCertTarget} />
        )}
        {currentView.tab === 'album_local' && (
          <MobileAlbumView
            mode="local"
            localAlbumId={currentView.id}
            onOpenLocalArtist={(id) => pushView({ tab: 'artist_local', id })}
            onOpenPicker={setPickerJob}
            onOpenCert={setCertTarget}
          />
        )}
        {currentView.tab === 'album_catalog' && (
          <MobileAlbumView
            mode="catalog"
            catalogProvider={currentView.provider}
            catalogId={currentView.id}
            localAlbumId={currentView.localAlbumId ?? undefined}
            onOpenLocalArtist={(id) => pushView({ tab: 'artist_local', id })}
            onOpenPicker={setPickerJob}
            onOpenCert={setCertTarget}
          />
        )}
        {currentView.tab === 'album_offline' && (
          <MobileAlbumView
            mode="offline"
            catalogProvider={currentView.provider}
            catalogId={currentView.id}
            onOpenPicker={setPickerJob}
            onOpenCert={setCertTarget}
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
          />
        )}
        </div>
      </main>

      <MiniPlayerBar compact />
      <ToastHost />

      {/* PD1 4-Tab Frosted Bottom Navigation */}
      <nav
        aria-label="Primary navigation"
        className="pd-glass fixed bottom-0 left-0 right-0 z-30 border-x-0 border-b-0 px-2 pt-1.5 safe-bottom"
      >
        <div className="mx-auto grid max-w-lg grid-cols-4 gap-1">
          {(
            [
              { id: 'desk', label: 'Home', icon: 'home', badge: 0 },
              { id: 'dig', label: 'Search', icon: 'search', badge: 0 },
              { id: 'shelf', label: 'Library', icon: 'library_music', badge: 0 },
              {
                id: 'deck',
                label: 'Downloads',
                icon: 'download',
                badge: activeCount + offlineItems.length,
              },
            ] as const
          ).map(({ id, label, icon, badge }) => {
            const active = activeRoot === id;
            return (
              <button
                key={id}
                data-tour-id={id}
                type="button"
                onClick={() => switchRootTab(id)}
                style={{
                  borderRadius: 'var(--r-md)',
                  color: active ? 'var(--pd-accent)' : 'var(--pd-ink-2)',
                  backgroundColor: active ? 'var(--pd-accent-soft)' : 'transparent',
                }}
                className="pd-press relative flex flex-col items-center justify-center gap-0.5 py-1.5 transition-colors"
              >
                <div className="relative flex items-center justify-center">
                  <Icon name={icon} size={22} filled={active} />
                  {badge > 0 && (
                    <span
                      style={{
                        borderRadius: 'var(--r-pill)',
                        backgroundColor: 'var(--pd-accent)',
                        color: 'var(--pd-accent-ink)',
                      }}
                      className="pd-micro pd-tabular absolute -right-3 -top-1 inline-flex h-4 min-w-4 items-center justify-center px-1 text-[10px]"
                    >
                      {badge}
                    </span>
                  )}
                </div>
                <span className="text-[11px] font-medium leading-tight">{label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      <MobilePickSourceSheet job={activePickerJob} onClose={closeAnyPicker} />
      <MobileCertSheet cert={certTarget} onClose={() => setCertTarget(null)} />
      <MobileSettingsSheet open={settingsOpen} onClose={() => setSettingsOpen(false)} />
      <WhatsNewModal />
      <QuickTourOverlay />
      <UpdateToastBanner onViewUpdate={() => setSettingsOpen(true)} />
    </div>
  );
}
