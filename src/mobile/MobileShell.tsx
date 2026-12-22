import { useCallback, useEffect, useRef, useState } from 'react';
import { App as CapApp } from '@capacitor/app';
import { CaretLeft as ChevronLeft, Warning as AlertTriangle } from '@phosphor-icons/react';
import { useBackendWebSocket } from '../api/ws';
import type { DownloadJob } from '../api/types';
import { useCandidatePickerStore } from '../components/CandidatePickerModal';
import {
  CrateMarkIcon,
  DeskIcon,
  DigIcon,
  HardwareLed,
  RotaryDialIcon,
  ShelfIcon,
  TransferTapeIcon,
} from '../components/icons/CrateIcons';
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
import { MobileAlbumView, MobileArtistView } from './MobileDetailViews';
import { MobileDeckTab } from './MobileDeckTab';
import { MobileDeskTab } from './MobileDeskTab';
import { MobileDigTab } from './MobileDigTab';
import {
  hapticError,
  hapticSuccess,
  hapticTap,
  initMobileNative,
  notifyMobile,
} from './mobileNative';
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
          hapticSuccess();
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

  // Watch transfer state transitions for haptics & native notifications
  const prevStatusesRef = useRef<Map<string, DownloadJob['status']>>(new Map());
  useEffect(() => {
    const prev = prevStatusesRef.current;
    if (prev.size > 0) {
      for (const j of jobs) {
        const old = prev.get(j.id);
        if (old && old !== j.status) {
          if (j.status === 'completed') {
            hapticSuccess();
            void notifyMobile(
              `Imported: ${j.target_track}`,
              `${j.target_artist} · Verified in library`,
            );
          } else if (j.status === 'awaiting_selection') {
            hapticTap();
            void notifyMobile(
              `Pick Source: ${j.target_track}`,
              `${j.target_artist} needs manual peer selection`,
            );
          } else if (j.status === 'failed') {
            hapticError();
          }
        }
      }
    }
    const nextMap = new Map<string, DownloadJob['status']>();
    for (const j of jobs) nextMap.set(j.id, j.status);
    prevStatusesRef.current = nextMap;
  }, [jobs]);

  const pushView = useCallback((next: MobileView) => {
    setStack((s) => [...s.slice(-16), next]);
    window.scrollTo(0, 0);
  }, []);

  const switchRootTab = useCallback(
    (tab: 'desk' | 'dig' | 'shelf' | 'deck', shelfSub: MobileShelfSub = 'albums') => {
      hapticTap();
      if (tab === 'shelf') {
        setStack([{ tab: 'shelf', sub: shelfSub }]);
      } else {
        setStack([{ tab }]);
      }
      window.scrollTo(0, 0);
    },
    [],
  );

  const goBack = useCallback(() => {
    setStack((s) => (s.length > 1 ? s.slice(0, -1) : s));
    window.scrollTo(0, 0);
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
    return <div className="min-h-[100dvh] bg-canvas" />;
  }

  if (isNativeMobile() && (!serverBaseUrl || !authToken)) {
    return <PairingScreen />;
  }

  if (!isNativeMobile() && (!serverBaseUrl || authError) && authToken === null) {
    // Web access through Caddy without a saved token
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
    <div className="min-h-[100dvh] bg-canvas text-ink safe-top">
      {/* Sticky OLED Header */}
      <header className="sticky top-0 z-30 border-b border-hairline bg-rail/95 px-4 py-2.5 backdrop-blur-xl">
        <div className="mx-auto flex max-w-lg items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {canBack ? (
              <button
                type="button"
                onClick={() => {
                  hapticTap();
                  goBack();
                }}
                className="crate-press flex h-9 w-9 items-center justify-center rounded-xl border border-hairline bg-desk text-ink"
                aria-label="Back"
              >
                <ChevronLeft className="h-4.5 w-4.5" />
              </button>
            ) : (
              <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-hairline bg-desk">
                <CrateMarkIcon className="h-5 w-5" />
              </div>
            )}
            <span className="text-[17px] font-semibold tracking-[-0.025em] text-ink">
              Crate
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                hapticTap();
                setSettingsOpen(true);
              }}
              className="crate-press inline-flex items-center gap-1.5 rounded-xl border border-hairline bg-desk px-2.5 py-1.5 text-[11px] text-ink-2"
            >
              <HardwareLed tone={isOnline ? 'online' : 'offline'} />
              <span>{isOnline ? 'ONLINE' : 'OFFLINE'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                hapticTap();
                setSettingsOpen(true);
              }}
              className="crate-press flex h-9 w-9 items-center justify-center rounded-xl border border-hairline bg-desk text-ink-2"
              aria-label="Settings"
            >
              <RotaryDialIcon className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-lg px-4 pt-4 pb-32">
        {authError && (
          <button
            type="button"
            onClick={() => {
              hapticTap();
              setSettingsOpen(true);
            }}
            className="crate-press mb-3 flex w-full items-center gap-2.5 rounded-2xl border border-accent/45 bg-accent/15 px-3.5 py-2.5 text-left"
          >
            <AlertTriangle className="h-4 w-4 shrink-0 text-accent" />
            <span className="text-[12.5px] font-medium text-ink">
              Access token rejected (401) — tap to Re-Pair
            </span>
          </button>
        )}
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
      </main>

      <MiniPlayerBar />
      <ToastHost />

      {/* Thumb-Reachable 4-Tab Bottom Navigation */}
      <nav className="fixed bottom-0 left-0 right-0 z-30 border-t border-hairline bg-rail/95 px-2 pt-1.5 pb-1.5 backdrop-blur-xl safe-bottom">
        <div className="mx-auto grid max-w-lg grid-cols-4">
          {(
            [
              { id: 'desk', label: 'Desk', icon: DeskIcon, badge: 0 },
              { id: 'dig', label: 'Dig', icon: DigIcon, badge: 0 },
              { id: 'shelf', label: 'Shelf', icon: ShelfIcon, badge: 0 },
              { id: 'deck', label: 'Deck', icon: TransferTapeIcon, badge: activeCount + offlineItems.length },
            ] as const
          ).map(({ id, label, icon: Icon, badge }) => {
            const active = activeRoot === id;
            return (
              <button
                key={id}
                data-tour-id={id}
                type="button"
                onClick={() => switchRootTab(id)}
                className={`crate-press relative flex flex-col items-center gap-0.5 rounded-xl py-1.5 text-[11.5px] font-medium ${
                  active ? 'text-accent' : 'text-ink-2'
                }`}
              >
                <div className="relative">
                  <Icon className="h-5 w-5" />
                  {badge > 0 && (
                    <span className="absolute -right-2.5 -top-1 rounded-full bg-accent px-1 font-mono-spec text-[9.5px] leading-4 text-accent-ink">
                      {badge}
                    </span>
                  )}
                </div>
                <span>{label}</span>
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
