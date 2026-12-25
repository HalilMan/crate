import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import QRCode from 'qrcode';
import { api } from '../api/client';
import { CHANGELOG_RELEASES } from '../data/changelog';
import { formatSpeed } from '../state/downloadsUi';
import {
  CURATED_ACCENT_SWATCHES,
  UI_ZOOM_STEPS,
  useUiPrefsStore,
  type CardSize,
  type PdDynamicColorMode,
  type SettingsTab,
  type ShelfViewMode,
  type SidebarNavId,
  type SurfaceTheme,
  type UiZoom,
} from '../state/uiPrefs';
import { APP_VERSION, GITHUB_REPO, getAppVersion, useUpdaterStore } from '../state/updater';
import {
  Badge,
  Button,
  Card,
  ConfirmModal,
  EmptyState,
  Icon,
  IconButton,
  Input,
  SearchInput,
  Segmented,
  Select,
  Toggle,
  ToggleRow,
  type BadgeTone,
} from '../ui';
import { getInitialCustomTitlebar, isTauriDesktop } from './Titlebar';

const APP_ICON_OPTIONS = [
  { id: 'icon1', label: 'Classic Crimson', src: '/app-icons/icon1.png' },
  { id: 'icon2', label: 'Obsidian Silver', src: '/app-icons/icon2.png' },
  { id: 'icon3', label: 'Bone & Oxblood', src: '/app-icons/icon3.png' },
  { id: 'icon4', label: 'Aubergine', src: '/app-icons/icon4.png' },
] as const;

const FILENAME_PRESETS = [
  { label: '01 - Track Title', value: '{track} - {title}' },
  { label: 'Artist - Track Title', value: '{artist} - {title}' },
  { label: '01 Track Title', value: '{track} {title}' },
  { label: 'Track Title only', value: '{title}' },
];

const AUTO_CLEAR_OPTIONS = [
  { value: '0', label: 'Never (Keep all)' },
  { value: '30', label: 'After 30 minutes' },
  { value: '120', label: 'After 2 hours' },
  { value: '1440', label: 'After 24 hours' },
];

const SIDEBAR_LABELS: Record<SidebarNavId, { label: string; icon: string; desc: string }> = {
  home: { label: 'Home', icon: 'home', desc: 'Highlights rail, recently added, and quick actions' },
  search: { label: 'Search', icon: 'search', desc: 'Catalog search, playlist import, and Soulseek' },
  library: { label: 'Library', icon: 'library_music', desc: 'Your local albums and artists' },
  wanted: { label: 'Wanted', icon: 'playlist_add', desc: 'Missing tracks and new drops from followed artists' },
  mastering: { label: 'Mastering', icon: 'graphic_eq', desc: 'FFT forensics and lossless upgrade hunt' },
  downloads: { label: 'Downloads', icon: 'download', desc: 'Live transfer queue and completed imports' },
};

type CanonicalSection =
  | 'appearance'
  | 'sidebar'
  | 'library'
  | 'downloads'
  | 'remote'
  | 'audio'
  | 'updates';

const SETTINGS_CATEGORIES: Array<{ id: CanonicalSection; label: string; icon: string }> = [
  { id: 'appearance', label: 'Appearance', icon: 'palette' },
  { id: 'sidebar', label: 'Sidebar & Navigation', icon: 'dock_to_left' },
  { id: 'library', label: 'Library & Folders', icon: 'folder_open' },
  { id: 'downloads', label: 'Downloads & Soulseek', icon: 'download' },
  { id: 'remote', label: 'Phone & Remote', icon: 'smartphone' },
  { id: 'audio', label: 'Audio & Studio', icon: 'graphic_eq' },
  { id: 'updates', label: 'About & Updates', icon: 'info' },
];

function canonicalizeTab(tab: SettingsTab): CanonicalSection {
  if (tab === 'soulseek') return 'downloads';
  if (tab === 'system') return 'library';
  return tab;
}

function renderTemplatePreview(tpl: string): string {
  const safe = (tpl || '{track} - {title}')
    .replace(/\{track\}/gi, '04')
    .replace(/\{artist\}/gi, 'PinkPantheress')
    .replace(/\{title\}/gi, 'Capable of love')
    .replace(/\{album\}/gi, 'Heaven knows');
  return `${safe}.flac`;
}

export function SettingsModal({ inline = false }: { inline?: boolean } = {}) {
  const qc = useQueryClient();
  const {
    settingsOpen,
    settingsTab,
    setSettingsTab,
    theme,
    setTheme,
    uiZoom,
    setUiZoom,
    defaultShelfView,
    setDefaultShelfView,
    cardSize,
    setCardSize,
    reduceMotion,
    setReduceMotion,
    dynamicColorMode,
    setDynamicColorMode,
    accentSwatch,
    setAccentSwatch,
    studioTelemetry,
    setStudioTelemetry,
    sidebarExpandOnHover,
    setSidebarExpandOnHover,
    sidebarOrder,
    sidebarHidden,
    moveSidebarItem,
    setSidebarItemVisible,
    resetSidebarCustomization,
    autoCheckUpdates,
    setAutoCheckUpdates,
    startTour,
  } = useUiPrefsStore();

  const isOpen = inline || settingsOpen;
  const activeSection = canonicalizeTab(settingsTab);

  const navScrollRef = useRef<HTMLElement | null>(null);
  const [navScrollState, setNavScrollState] = useState({ left: false, right: false });

  useEffect(() => {
    const el = navScrollRef.current;
    if (!el || !isOpen) return;

    const update = () => {
      const left = el.scrollLeft > 4;
      const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
      setNavScrollState((prev) =>
        prev.left === left && prev.right === right ? prev : { left, right },
      );
    };

    update();
    el.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    ro?.observe(el);

    return () => {
      el.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
      ro?.disconnect();
    };
  }, [isOpen]);

  const { data: settings } = useQuery({
    queryKey: ['settings'],
    queryFn: api.getSettings,
    enabled: isOpen,
  });
  const { data: slskd } = useQuery({
    queryKey: ['slskd'],
    queryFn: api.getSlskdStatus,
    refetchInterval: isOpen ? 4000 : false,
  });
  const { data: pairing } = useQuery({
    queryKey: ['remote-pairing'],
    queryFn: api.getRemotePairing,
    enabled: isOpen && activeSection === 'remote',
  });
  const { data: peers = [], refetch: refetchPeers } = useQuery({
    queryKey: ['peer-reputations'],
    queryFn: api.getPeerReputations,
    enabled: isOpen && activeSection === 'downloads',
  });

  const {
    checking: updateChecking,
    info: updateInfo,
    stage: updateStage,
    percent: updatePercent,
    installError: updateError,
    checkDesktop: checkUpdate,
    installDesktop: installUpdate,
  } = useUpdaterStore();

  // Text / path inputs (dirty-only inline Save/Discard bar)
  const [libraryPath, setLibraryPath] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [listenPort, setListenPort] = useState(50300);
  const [filenameTemplate, setFilenameTemplate] = useState('{track} - {title}');
  const [remotePublicUrl, setRemotePublicUrl] = useState('');

  // Auto-saved toggles & lists
  const [upnp, setUpnp] = useState(true);
  const [allowLossy, setAllowLossy] = useState(true);
  const [preferHires, setPreferHires] = useState(true);
  const [manualSource, setManualSource] = useState(false);
  const [forensicsMode, setForensicsMode] = useState<'smart' | 'strict'>('smart');
  const [fetchLyricsOnImport, setFetchLyricsOnImport] = useState(true);
  const [maxConcurrent, setMaxConcurrent] = useState(3);
  const [minSpeedKbps, setMinSpeedKbps] = useState(0);
  const [autoClearMins, setAutoClearMins] = useState(0);
  const [excludedShares, setExcludedShares] = useState<string[]>([]);
  const [newShareInput, setNewShareInput] = useState('');
  const [localOnlyFolders, setLocalOnlyFolders] = useState<string[]>([]);
  const [newLocalOnlyInput, setNewLocalOnlyInput] = useState('');
  const [launchAtStartup, setLaunchAtStartup] = useState(false);
  const [minimizeToTray, setMinimizeToTray] = useState(true);
  const [desktopNotif, setDesktopNotif] = useState(true);
  const [remoteAccessEnabled, setRemoteAccessEnabled] = useState(true);
  const [confirmResetSidebarOpen, setConfirmResetSidebarOpen] = useState(false);
  const [confirmResetPeer, setConfirmResetPeer] = useState<string | null>(null);
  const [customTitlebar, setCustomTitlebar] = useState(getInitialCustomTitlebar);
  const [appIcon, setAppIcon] = useState('icon1');

  const [showToken, setShowToken] = useState(false);
  const [qrSvg, setQrSvg] = useState('');
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [stagingNotice, setStagingNotice] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<'caddy' | 'code' | 'token' | null>(null);
  const [appVersion, setAppVersion] = useState(APP_VERSION);
  const [peerSearch, setPeerSearch] = useState('');
  const [peerFilter, setPeerFilter] = useState<'cooldown' | 'history'>('cooldown');
  const [expandedReleases, setExpandedReleases] = useState<Set<string>>(
    () => new Set(CHANGELOG_RELEASES[0] ? [CHANGELOG_RELEASES[0].version] : []),
  );

  const toggleReleaseExpanded = (version: string) => {
    setExpandedReleases((prev) => {
      const next = new Set(prev);
      if (next.has(version)) next.delete(version);
      else next.add(version);
      return next;
    });
  };

  const changelogCategoryTone = (cat: string): BadgeTone => {
    switch (cat) {
      case 'Design':
        return 'hires';
      case 'Speed & Engine':
        return 'ok';
      case 'Fixes':
        return 'warn';
      default:
        return 'accent';
    }
  };

  useEffect(() => {
    let alive = true;
    void getAppVersion().then((v) => {
      if (alive && v) setAppVersion(v);
    });
    return () => {
      alive = false;
    };
  }, []);

  const displayVersion = updateInfo?.current_version || appVersion;

  useEffect(() => {
    if (!settings) return;
    setLibraryPath(settings.library_path);
    setUsername(settings.soulseek_username);
    setListenPort(settings.listen_port);
    setUpnp(settings.upnp_enabled);
    setAllowLossy(settings.allow_lossy_fallback);
    setPreferHires(settings.prefer_hires_24bit);
    setManualSource(settings.manual_source_selection);
    setForensicsMode(settings.forensics_mode === 'strict' ? 'strict' : 'smart');
    setFetchLyricsOnImport(settings.fetch_lyrics_on_import ?? true);
    setMaxConcurrent(settings.max_concurrent_downloads ?? 3);
    setMinSpeedKbps(settings.min_peer_speed_kbps ?? 0);
    setAutoClearMins(settings.auto_clear_completed_mins ?? 0);
    setFilenameTemplate(settings.filename_template || '{track} - {title}');
    setExcludedShares(settings.excluded_share_dirs ?? []);
    setLocalOnlyFolders(settings.local_only_folders ?? []);
    setLaunchAtStartup(settings.launch_at_startup);
    setMinimizeToTray(settings.minimize_to_tray_on_close ?? true);
    setDesktopNotif(settings.desktop_notifications_on_import ?? true);
    setRemotePublicUrl(settings.remote_public_url);
    setRemoteAccessEnabled(settings.remote_access_enabled);
    setCustomTitlebar(settings.custom_titlebar ?? true);
    setAppIcon(settings.app_icon || 'icon1');
  }, [settings]);

  const effectiveRemoteUrl = (remotePublicUrl || pairing?.url || '').trim().replace(/\/+$/, '');
  const pairingPayload = pairing
    ? JSON.stringify({
        url: effectiveRemoteUrl || `http://127.0.0.1:${pairing.server_port}`,
        token: pairing.token,
      })
    : '';

  useEffect(() => {
    if (!pairingPayload) {
      setQrSvg('');
      return;
    }
    let alive = true;
    QRCode.toString(pairingPayload, {
      type: 'svg',
      margin: 1,
      color: { dark: '#0e0d0c', light: '#ffffff' },
    })
      .then((svg) => {
        if (alive) setQrSvg(svg);
      })
      .catch(() => {
        if (alive) setQrSvg('');
      });
    return () => {
      alive = false;
    };
  }, [pairingPayload]);

  const flashSaved = (key: string) => {
    setSavedNotice(key);
    window.setTimeout(() => setSavedNotice(null), 2000);
  };

  const patchMut = useMutation({
    mutationFn: (payload: Parameters<typeof api.updateSettings>[0] & { _section?: string }) => {
      const { _section, ...rest } = payload;
      return api.updateSettings(rest);
    },
    onSuccess: (data, vars) => {
      setPassword('');
      flashSaved(vars._section ?? 'general');
      qc.setQueryData(['settings'], data);
      qc.invalidateQueries({ queryKey: ['settings'] });
      qc.invalidateQueries({ queryKey: ['slskd'] });
      qc.invalidateQueries({ queryKey: ['remote-pairing'] });
      qc.invalidateQueries({ queryKey: ['library'] });
    },
  });

  const pauseMut = useMutation({
    mutationFn: () => (slskd?.paused_by_user ? api.resumeSlskd() : api.pauseSlskd()),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['slskd'] }),
  });

  const scanMut = useMutation({
    mutationFn: api.triggerLibraryScan,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['library'] }),
  });

  const pickFolderMut = useMutation({
    mutationFn: api.pickLibraryFolder,
    onSuccess: (res) => {
      if (res.path) {
        setLibraryPath(res.path);
        patchMut.mutate({ library_path: res.path, _section: 'library' });
      }
    },
  });

  const cleanupStagingMut = useMutation({
    mutationFn: api.cleanupStaging,
    onSuccess: (res) => {
      const mb = (res.freed_bytes / (1024 * 1024)).toFixed(1);
      setStagingNotice(`Removed ${res.removed_files} file(s), freed ${mb} MB`);
      window.setTimeout(() => setStagingNotice(null), 4000);
    },
  });

  const unblockPeerMut = useMutation({
    mutationFn: (user: string) => api.resetPeerReputation(user),
    onSuccess: () => void refetchPeers(),
  });

  const resetAllPeersMut = useMutation({
    mutationFn: (scope: 'cooldown' | 'all') => api.resetAllPeerReputations(scope),
    onSuccess: () => void refetchPeers(),
  });

  const regenTokenMut = useMutation({
    mutationFn: api.regenerateRemoteToken,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['remote-pairing'] }),
  });

  const activeCooldownPeers = useMemo(() => peers.filter((p) => p.is_cooled_down), [peers]);
  const historyPeers = useMemo(
    () =>
      peers.filter(
        (p) => p.is_cooled_down || p.reject_count > 0 || p.stall_count > 0 || p.fake_count > 0,
      ),
    [peers],
  );
  const visiblePeers = useMemo(() => {
    const base = peerFilter === 'cooldown' ? activeCooldownPeers : historyPeers;
    const q = peerSearch.trim().toLowerCase();
    if (!q) return base;
    return base.filter((p) => p.username.toLowerCase().includes(q));
  }, [activeCooldownPeers, historyPeers, peerFilter, peerSearch]);

  // Dirty checks for text/path forms ONLY (toggles & dropdowns auto-save)
  const libraryPathDirty = useMemo(() => {
    if (!settings) return false;
    const trimmed = libraryPath.trim();
    return trimmed.length > 0 && trimmed !== (settings.library_path ?? '').trim();
  }, [settings, libraryPath]);

  const soulseekCredsDirty = useMemo(() => {
    if (!settings) return false;
    return (
      username !== (settings.soulseek_username ?? '') ||
      password.length > 0 ||
      listenPort !== settings.listen_port
    );
  }, [settings, username, password, listenPort]);

  const filenameDirty = useMemo(() => {
    if (!settings) return false;
    const savedTpl = settings.filename_template || '{track} - {title}';
    const currentTpl = filenameTemplate.trim() || '{track} - {title}';
    return currentTpl !== savedTpl;
  }, [settings, filenameTemplate]);

  const remoteUrlDirty = useMemo(() => {
    if (!settings) return false;
    return remotePublicUrl.trim() !== (settings.remote_public_url ?? '').trim();
  }, [settings, remotePublicUrl]);

  const copyText = (key: 'caddy' | 'code' | 'token', text: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 1800);
  };

  if (!isOpen) return null;

  const caddyHost = (() => {
    if (!effectiveRemoteUrl) return 'crate.your-domain.example';
    try {
      return new URL(effectiveRemoteUrl).host || 'crate.your-domain.example';
    } catch {
      return effectiveRemoteUrl.replace(/^https?:\/\//i, '');
    }
  })();

  const caddySnippet = `${caddyHost} {\n    reverse_proxy 127.0.0.1:${settings?.server_port ?? 48120}\n}`;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="pd-display-md text-[var(--pd-ink-1)]">Settings</h1>
          <p className="pd-body-sm mt-1 text-[var(--pd-ink-2)]">
            Toggles and selections save automatically. Text and path changes prompt before saving.
          </p>
        </div>
        {savedNotice && (
          <Badge tone="ok" icon="check_circle">
            Saved
          </Badge>
        )}
      </div>

      {/* Left Category Rail + Spacious 20px-Rounded Section Cards */}
      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        <div className="relative flex shrink-0 items-center lg:w-[228px]">
          {navScrollState.left && (
            <div className="absolute left-0 z-10 flex items-center lg:hidden">
              <IconButton
                size="sm"
                variant="secondary"
                pill
                icon="chevron_left"
                label="Scroll categories left"
                onClick={() => navScrollRef.current?.scrollBy({ left: -180, behavior: 'smooth' })}
              />
            </div>
          )}
          <nav
            ref={navScrollRef}
            aria-label="Settings categories"
            style={
              navScrollState.left || navScrollState.right
                ? {
                    WebkitMaskImage: `linear-gradient(to right, ${navScrollState.left ? 'transparent 0px, black 36px' : 'black 0px'}, ${navScrollState.right ? 'black calc(100% - 36px), transparent 100%' : 'black 100%'})`,
                    maskImage: `linear-gradient(to right, ${navScrollState.left ? 'transparent 0px, black 36px' : 'black 0px'}, ${navScrollState.right ? 'black calc(100% - 36px), transparent 100%' : 'black 100%'})`,
                  }
                : undefined
            }
            className="pd-scrollbar-none flex min-w-0 flex-1 shrink-0 gap-1 overflow-x-auto pb-1 lg:w-[228px] lg:flex-col lg:overflow-visible lg:pb-0 lg:[mask-image:none] lg:[-webkit-mask-image:none]"
          >
            {SETTINGS_CATEGORIES.map((cat) => {
              const active = activeSection === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => setSettingsTab(cat.id)}
                  style={{
                    height: 'var(--pd-h-md)',
                    borderRadius: 'var(--r-pill)',
                    backgroundColor: active
                      ? 'color-mix(in srgb, var(--pd-accent) 14%, transparent)'
                      : 'transparent',
                    color: active ? 'var(--pd-accent)' : 'var(--pd-ink-2)',
                  }}
                  className="pd-press pd-body-sm flex shrink-0 items-center gap-3 px-4 font-medium transition-colors cursor-pointer hover:bg-[var(--pd-surface-2)] hover:text-[var(--pd-ink-1)]"
                >
                  <Icon name={cat.icon} size={20} filled={active} />
                  <span className="whitespace-nowrap lg:truncate">{cat.label}</span>
                </button>
              );
            })}
          </nav>
          {navScrollState.right && (
            <div className="absolute right-0 z-10 flex items-center lg:hidden">
              <IconButton
                size="sm"
                variant="secondary"
                pill
                icon="chevron_right"
                label="Scroll categories right"
                onClick={() => navScrollRef.current?.scrollBy({ left: 180, behavior: 'smooth' })}
              />
            </div>
          )}
        </div>

        <div key={activeSection} className="pd-view-enter min-w-0 flex-1 space-y-5">
          {/* 1. APPEARANCE */}
          {activeSection === 'appearance' && (
            <>
              <Card radius="xl" padding="lg" className="space-y-5">
                <div>
                  <h2 className="pd-heading-sm text-[var(--pd-ink-1)]">Theme &amp; Dynamic Color</h2>
                  <p className="pd-caption mt-0.5 text-[var(--pd-ink-2)]">
                    Choose your base surface and optional album-art color harmonization.
                  </p>
                </div>

                <div className="divide-y divide-[var(--pd-hairline)]">
                  <div className="flex flex-wrap items-center justify-between gap-3 pb-3.5">
                    <div>
                      <p className="pd-body-md font-medium text-[var(--pd-ink-1)]">Theme</p>
                      <p className="pd-caption text-[var(--pd-ink-2)]">
                        Switch between Obsidian dark and warm Paper light surfaces.
                      </p>
                    </div>
                    <Segmented<SurfaceTheme>
                      size="md"
                      value={theme}
                      onChange={setTheme}
                      aria-label="Theme"
                      options={[
                        { value: 'obsidian', label: 'Dark', icon: 'dark_mode' },
                        { value: 'linen', label: 'Light', icon: 'light_mode' },
                      ]}
                    />
                  </div>

                  <div className="pt-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className="pd-body-md font-medium text-[var(--pd-ink-1)]">Dynamic Color</p>
                        <p className="pd-caption text-[var(--pd-ink-2)]">
                          Harmonize accents or subtly tint surfaces from active album artwork.
                        </p>
                      </div>
                      <Segmented<PdDynamicColorMode>
                        size="md"
                        value={dynamicColorMode}
                        onChange={setDynamicColorMode}
                        options={[
                          { value: 'off', label: 'Off' },
                          { value: 'accent', label: 'Accent Only' },
                          { value: 'full-tint', label: 'Full Tint' },
                        ]}
                      />
                    </div>

                    {/* Curated PD1 Accent Swatches (smoothly revealed when Dynamic Color is Off) */}
                    <div
                      style={{
                        transition: 'grid-template-rows var(--pd-dur-decel) var(--pd-ease-decel)',
                      }}
                      className={`grid ${dynamicColorMode === 'off' ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}`}
                    >
                      <div className="overflow-hidden">
                        <div className="flex flex-wrap items-center justify-between gap-3 pt-4">
                          <div>
                            <p className="pd-body-sm font-medium text-[var(--pd-ink-1)]">
                              Accent Color
                            </p>
                            <p className="pd-caption text-[var(--pd-ink-2)]">
                              Curated PD1 swatches, contrast-clamped for legibility.
                            </p>
                          </div>
                          <div
                            role="radiogroup"
                            aria-label="Accent color"
                            className="flex items-center gap-2.5 p-1.5"
                          >
                            {CURATED_ACCENT_SWATCHES.map((swatch) => {
                              const selected = accentSwatch === swatch.id;
                              return (
                                <button
                                  key={swatch.id}
                                  type="button"
                                  role="radio"
                                  aria-checked={selected}
                                  aria-label={swatch.label}
                                  data-pd-tooltip={swatch.label}
                                  onClick={() => setAccentSwatch(swatch.id)}
                                  style={{
                                    backgroundColor: swatch.hex,
                                    boxShadow: selected
                                      ? '0 0 0 2px var(--pd-surface-2), 0 0 0 4px var(--pd-accent)'
                                      : 'inset 0 0 0 1px rgba(255, 255, 255, 0.18)',
                                  }}
                                  className="pd-press flex h-7 w-7 cursor-pointer items-center justify-center rounded-full text-white"
                                >
                                  <Icon
                                    name="check"
                                    size={15}
                                    filled
                                    style={{
                                      opacity: selected ? 1 : 0,
                                      transform: selected ? 'scale(1)' : 'scale(0.5)',
                                      transition:
                                        'opacity 140ms var(--pd-ease-decel), transform 180ms var(--pd-ease-spring)',
                                    }}
                                  />
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </Card>

              <Card radius="xl" padding="lg" className="space-y-5">
                <div>
                  <h2 className="pd-heading-sm text-[var(--pd-ink-1)]">App Icon</h2>
                  <p className="pd-caption mt-0.5 text-[var(--pd-ink-2)]">
                    Updates the desktop window, taskbar, tray, and Windows Start Menu shortcut live.
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {APP_ICON_OPTIONS.map((opt) => {
                    const selected = appIcon === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setAppIcon(opt.id);
                          patchMut.mutate({ app_icon: opt.id, _section: 'appearance' });
                        }}
                        style={{
                          borderRadius: 'var(--r-lg)',
                          backgroundColor: 'var(--pd-surface-3)',
                          boxShadow: selected
                            ? 'inset 0 0 0 2px var(--pd-accent)'
                            : 'inset 0 0 0 1px var(--pd-hairline)',
                        }}
                        className="pd-press flex flex-col items-center gap-2.5 p-3.5 text-center cursor-pointer"
                      >
                        <span className="block h-12 w-12 overflow-hidden rounded-[22%] shadow-sm">
                          <img
                            src={opt.src}
                            alt={opt.label}
                            className="h-full w-full object-cover"
                          />
                        </span>
                        <span className="pd-caption font-medium text-[var(--pd-ink-1)]">
                          {opt.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </Card>

              <Card radius="xl" padding="lg" className="space-y-4">
                <h2 className="pd-heading-sm text-[var(--pd-ink-1)]">Interface &amp; Accessibility</h2>

                <div className="divide-y divide-[var(--pd-hairline)]">
                  {isTauriDesktop() && (
                    <div className="py-2">
                      <ToggleRow
                        title="Custom Titlebar"
                        description="Use Crate's integrated top strip and window controls instead of the OS frame."
                        checked={customTitlebar}
                        onChange={(v) => {
                          setCustomTitlebar(v);
                          patchMut.mutate({ custom_titlebar: v, _section: 'appearance' });
                        }}
                      />
                    </div>
                  )}
                  <div className="py-2">
                    <ToggleRow
                      title="Studio Telemetry"
                      description="Reveal inline audio specs (24/96, 320k), peer usernames, and live sidebar speeds. Shortcut: Shift+I."
                      checked={studioTelemetry}
                      onChange={setStudioTelemetry}
                    />
                  </div>
                  <div className="py-2">
                    <ToggleRow
                      title="Reduce Motion"
                      description="Replace spring transitions with subtle opacity fades."
                      checked={reduceMotion}
                      onChange={setReduceMotion}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-4 pt-1">
                  <div className="min-w-0">
                    <p className="pd-caption mb-1.5 text-[var(--pd-ink-2)]">Interface Zoom</p>
                    <Select
                      size="md"
                      className="w-full"
                      value={String(uiZoom)}
                      onChange={(v) => setUiZoom(Number(v) as UiZoom)}
                      options={UI_ZOOM_STEPS.map((z) => ({ value: String(z), label: `${z}%` }))}
                    />
                  </div>
                  <div className="min-w-0">
                    <p className="pd-caption mb-1.5 text-[var(--pd-ink-2)]">Album Grid Density</p>
                    <Select
                      size="md"
                      className="w-full"
                      value={cardSize}
                      onChange={(v) => setCardSize(v as CardSize)}
                      options={[
                        { value: 'compact', label: 'Compact' },
                        { value: 'comfortable', label: 'Comfortable' },
                        { value: 'large', label: 'Large' },
                      ]}
                    />
                  </div>
                  <div className="min-w-0">
                    <p className="pd-caption mb-1.5 text-[var(--pd-ink-2)]">Default Library View</p>
                    <Select
                      size="md"
                      className="w-full"
                      value={defaultShelfView}
                      onChange={(v) => setDefaultShelfView(v as ShelfViewMode)}
                      options={[
                        { value: 'albums', label: 'Albums' },
                        { value: 'artists', label: 'Artists' },
                      ]}
                    />
                  </div>
                </div>
              </Card>
            </>
          )}

          {/* 2. SIDEBAR & NAVIGATION */}
          {activeSection === 'sidebar' && (
            <div className="space-y-4">
              <Card radius="xl" padding="lg" className="space-y-2">
                <div>
                  <h2 className="pd-heading-sm text-[var(--pd-ink-1)]">Behavior</h2>
                  <p className="pd-caption mt-0.5 text-[var(--pd-ink-2)]">
                    Drag the sidebar edge to resize (180–320px), click the edge or press Ctrl+B to collapse.
                  </p>
                </div>
                <ToggleRow
                  title="Expand on hover"
                  description="When collapsed to the slim icon rail, hovering smoothly expands the sidebar as an overlay without shifting page content."
                  checked={sidebarExpandOnHover}
                  onChange={setSidebarExpandOnHover}
                />
              </Card>

              <Card radius="xl" padding="lg" className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="pd-heading-sm text-[var(--pd-ink-1)]">Sidebar Customization</h2>
                    <p className="pd-caption mt-0.5 text-[var(--pd-ink-2)]">
                      Toggle visibility and reorder navigation items. Changes apply immediately.
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    icon="restart_alt"
                    onClick={() => setConfirmResetSidebarOpen(true)}
                  >
                    Reset Default Order
                  </Button>
                </div>

                <div className="divide-y divide-[var(--pd-hairline)]">
                  {sidebarOrder.map((id, idx) => {
                    const info = SIDEBAR_LABELS[id];
                    const visible = id === 'home' || !sidebarHidden.includes(id);
                    return (
                      <div
                        key={id}
                        className="flex items-center justify-between gap-4 py-3"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <div
                            style={{
                              backgroundColor: 'var(--pd-surface-3)',
                              borderRadius: 'var(--r-sm)',
                            }}
                            className="flex h-9 w-9 shrink-0 items-center justify-center text-[var(--pd-ink-2)]"
                          >
                            <Icon name={info.icon} size={20} filled={visible} />
                          </div>
                          <div className="min-w-0">
                            <p className="pd-body-md font-medium text-[var(--pd-ink-1)]">
                              {info.label}
                            </p>
                            <p className="pd-caption truncate text-[var(--pd-ink-2)]">{info.desc}</p>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-2">
                          <IconButton
                            size="sm"
                            variant="ghost"
                            icon="arrow_upward"
                            label={`Move ${info.label} up`}
                            disabled={idx === 0}
                            onClick={() => moveSidebarItem(id, -1)}
                          />
                          <IconButton
                            size="sm"
                            variant="ghost"
                            icon="arrow_downward"
                            label={`Move ${info.label} down`}
                            disabled={idx === sidebarOrder.length - 1}
                            onClick={() => moveSidebarItem(id, 1)}
                          />
                          <Toggle
                            checked={visible}
                            disabled={id === 'home'}
                            onChange={(next) => setSidebarItemVisible(id, next)}
                            aria-label={`Show ${info.label} in sidebar`}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </Card>
            </div>
          )}

          {/* 3. LIBRARY & FOLDERS */}
          {activeSection === 'library' && (
            <>
              <Card radius="xl" padding="lg" className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="pd-heading-sm text-[var(--pd-ink-1)]">Music Library Folder</h2>
                    <p className="pd-caption mt-0.5 text-[var(--pd-ink-2)]">
                      Root directory scanned by Crate and shared with Soulseek.
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    icon="refresh"
                    loading={scanMut.isPending}
                    onClick={() => scanMut.mutate()}
                  >
                    Rescan Disk
                  </Button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="min-w-[240px] flex-1">
                    <Input
                      size="md"
                      value={libraryPath}
                      onChange={(e) => setLibraryPath(e.target.value)}
                      placeholder="C:\Users\you\Music"
                      className="font-mono text-[13px]"
                    />
                  </div>
                  <Button
                    size="md"
                    variant="secondary"
                    icon="folder_open"
                    loading={pickFolderMut.isPending}
                    onClick={() => pickFolderMut.mutate()}
                  >
                    Browse
                  </Button>
                </div>

                <div
                  style={{
                    transition: 'grid-template-rows var(--pd-dur-decel) var(--pd-ease-decel)',
                  }}
                  className={`grid ${libraryPathDirty ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}`}
                >
                  <div className="overflow-hidden">
                    <div
                      style={{
                        borderRadius: 'var(--r-md)',
                        backgroundColor: 'var(--pd-surface-3)',
                      }}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5"
                    >
                      <span className="pd-body-sm text-[var(--pd-ink-1)]">
                        Unsaved library path change
                      </span>
                      <div className="flex items-center gap-2">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setLibraryPath(settings?.library_path ?? '')}
                        >
                          Discard
                        </Button>
                        <Button
                          size="sm"
                          variant="primary"
                          icon="save"
                          loading={patchMut.isPending}
                          onClick={() =>
                            patchMut.mutate({ library_path: libraryPath.trim(), _section: 'library' })
                          }
                        >
                          Save Path
                        </Button>
                      </div>
                    </div>
                  </div>
                </div>
              </Card>

              <Card radius="xl" padding="lg" className="space-y-4">
                <div>
                  <h2 className="pd-heading-sm text-[var(--pd-ink-1)]">Local-Only Ignored Folders</h2>
                  <p className="pd-caption mt-0.5 text-[var(--pd-ink-2)]">
                    Subfolders excluded from missing-track and upgrade hunts (e.g. voice memos, DJ edits).
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="min-w-[200px] flex-1">
                    <Input
                      size="md"
                      value={newLocalOnlyInput}
                      onChange={(e) => setNewLocalOnlyInput(e.target.value)}
                      placeholder="Folder name (e.g. Demos, Podcasts)"
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && newLocalOnlyInput.trim()) {
                          const next = Array.from(
                            new Set([...localOnlyFolders, newLocalOnlyInput.trim()]),
                          );
                          setLocalOnlyFolders(next);
                          setNewLocalOnlyInput('');
                          patchMut.mutate({ local_only_folders: next, _section: 'library' });
                        }
                      }}
                    />
                  </div>
                  <Button
                    size="md"
                    variant="secondary"
                    icon="add"
                    disabled={!newLocalOnlyInput.trim()}
                    onClick={() => {
                      const next = Array.from(
                        new Set([...localOnlyFolders, newLocalOnlyInput.trim()]),
                      );
                      setLocalOnlyFolders(next);
                      setNewLocalOnlyInput('');
                      patchMut.mutate({ local_only_folders: next, _section: 'library' });
                    }}
                  >
                    Add Folder
                  </Button>
                </div>

                {localOnlyFolders.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {localOnlyFolders.map((dir) => (
                      <div
                        key={dir}
                        style={{
                          borderRadius: 'var(--r-pill)',
                          backgroundColor: 'var(--pd-surface-3)',
                        }}
                        className="inline-flex h-8 items-center gap-1.5 pl-3 pr-1 text-[var(--pd-ink-1)]"
                      >
                        <span className="pd-caption font-medium">{dir}</span>
                        <IconButton
                          size="sm"
                          variant="ghost"
                          pill
                          icon="close"
                          label={`Remove ${dir}`}
                          onClick={() => {
                            const next = localOnlyFolders.filter((d) => d !== dir);
                            setLocalOnlyFolders(next);
                            patchMut.mutate({ local_only_folders: next, _section: 'library' });
                          }}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </Card>

              <Card radius="xl" padding="lg" className="space-y-3">
                <h2 className="pd-heading-sm text-[var(--pd-ink-1)]">Desktop &amp; Maintenance</h2>
                <div className="divide-y divide-[var(--pd-hairline)]">
                  <div className="py-2">
                    <ToggleRow
                      title="Fetch Synced Lyrics on Import"
                      description="Automatically save .lrc lyrics alongside imported lossless tracks."
                      checked={fetchLyricsOnImport}
                      onChange={(v) => {
                        setFetchLyricsOnImport(v);
                        patchMut.mutate({ fetch_lyrics_on_import: v, _section: 'library' });
                      }}
                    />
                  </div>
                  <div className="py-2">
                    <ToggleRow
                      title="Launch Crate at Startup"
                      description="Start in the background when you sign in to Windows."
                      checked={launchAtStartup}
                      onChange={(v) => {
                        setLaunchAtStartup(v);
                        patchMut.mutate({ launch_at_startup: v, _section: 'library' });
                      }}
                    />
                  </div>
                  <div className="py-2">
                    <ToggleRow
                      title="Minimize to System Tray on Close"
                      description="Keep downloads running quietly in the tray when closing the window."
                      checked={minimizeToTray}
                      onChange={(v) => {
                        setMinimizeToTray(v);
                        patchMut.mutate({ minimize_to_tray_on_close: v, _section: 'library' });
                      }}
                    />
                  </div>
                  <div className="py-2">
                    <ToggleRow
                      title="Desktop Notifications on Import"
                      description="Show a subtle OS toast when a track or album finishes importing."
                      checked={desktopNotif}
                      onChange={(v) => {
                        setDesktopNotif(v);
                        patchMut.mutate({
                          desktop_notifications_on_import: v,
                          _section: 'library',
                        });
                      }}
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                  <div>
                    <p className="pd-body-sm font-medium text-[var(--pd-ink-1)]">Staging Cache</p>
                    <p className="pd-caption text-[var(--pd-ink-2)]">
                      {stagingNotice ?? 'Clear leftover temporary files from cancelled transfers.'}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    icon="cleaning_services"
                    loading={cleanupStagingMut.isPending}
                    onClick={() => cleanupStagingMut.mutate()}
                  >
                    Clean Staging
                  </Button>
                </div>
              </Card>
            </>
          )}

          {/* 4. DOWNLOADS & SOULSEEK */}
          {activeSection === 'downloads' && (
            <>
              <Card radius="xl" padding="lg" className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <h2 className="pd-heading-sm text-[var(--pd-ink-1)]">Soulseek Connection</h2>
                    <Badge
                      tone={
                        slskd?.logged_in
                          ? 'ok'
                          : slskd?.paused_by_user
                            ? 'warn'
                            : slskd?.error
                              ? 'err'
                              : 'neutral'
                      }
                    >
                      {slskd?.logged_in
                        ? 'Online'
                        : slskd?.paused_by_user
                          ? 'Paused'
                          : slskd?.error
                            ? 'Error'
                            : 'Offline'}
                    </Badge>
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={slskd?.paused_by_user ? 'play_arrow' : 'pause'}
                    loading={pauseMut.isPending}
                    onClick={() => pauseMut.mutate()}
                  >
                    {slskd?.paused_by_user ? 'Resume Soulseek' : 'Pause for Nicotine+'}
                  </Button>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <div className="min-w-0">
                    <p className="pd-caption mb-1.5 text-[var(--pd-ink-2)]">Soulseek Username</p>
                    <Input
                      size="md"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="username"
                    />
                  </div>
                  <div className="min-w-0">
                    <p className="pd-caption mb-1.5 text-[var(--pd-ink-2)]">
                      Password (leave blank to keep)
                    </p>
                    <Input
                      size="md"
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                    />
                  </div>
                  <div className="min-w-0">
                    <p className="pd-caption mb-1.5 text-[var(--pd-ink-2)]">Listen Port</p>
                    <Input
                      size="md"
                      type="number"
                      min={1024}
                      max={65535}
                      inputMode="numeric"
                      value={String(listenPort)}
                      onChange={(e) => setListenPort(Number(e.target.value) || 50300)}
                    />
                  </div>
                </div>

                <div
                  style={{
                    transition: 'grid-template-rows var(--pd-dur-decel) var(--pd-ease-decel)',
                  }}
                  className={`grid ${soulseekCredsDirty ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}`}
                >
                  <div className="overflow-hidden">
                    <div
                      style={{
                        borderRadius: 'var(--r-md)',
                        backgroundColor: 'var(--pd-surface-3)',
                      }}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5"
                    >
                      <span className="pd-body-sm text-[var(--pd-ink-1)]">
                        Unsaved Soulseek connection changes
                      </span>
                      <div className="flex items-center gap-2">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setUsername(settings?.soulseek_username ?? '');
                            setPassword('');
                            setListenPort(settings?.listen_port ?? 50300);
                          }}
                        >
                          Discard
                        </Button>
                        <Button
                          size="sm"
                          variant="primary"
                          icon="save"
                          loading={patchMut.isPending}
                          onClick={() =>
                            patchMut.mutate({
                              soulseek_username: username.trim(),
                              ...(password ? { soulseek_password: password } : {}),
                              listen_port: listenPort,
                              _section: 'downloads',
                            })
                          }
                        >
                          Save &amp; Reconnect
                        </Button>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="pt-1">
                  <ToggleRow
                    title="UPnP Automatic Port Forwarding"
                    description="Open your Soulseek listen port automatically on supported routers."
                    checked={upnp}
                    onChange={(v) => {
                      setUpnp(v);
                      patchMut.mutate({ upnp_enabled: v, _section: 'downloads' });
                    }}
                  />
                </div>
              </Card>

              <Card radius="xl" padding="lg" className="space-y-4">
                <h2 className="pd-heading-sm text-[var(--pd-ink-1)]">Queue &amp; Naming</h2>

                <div className="grid grid-cols-3 gap-4">
                  <div className="min-w-0">
                    <p className="pd-caption mb-1.5 text-[var(--pd-ink-2)]">
                      Max Concurrent Downloads
                    </p>
                    <Select
                      size="md"
                      className="w-full"
                      value={String(maxConcurrent)}
                      onChange={(v) => {
                        const n = Number(v);
                        setMaxConcurrent(n);
                        patchMut.mutate({ max_concurrent_downloads: n, _section: 'downloads' });
                      }}
                      options={[1, 2, 3, 4, 5, 6].map((n) => ({
                        value: String(n),
                        label: `${n} simultaneous`,
                      }))}
                    />
                  </div>
                  <div className="min-w-0">
                    <p className="pd-caption mb-1.5 text-[var(--pd-ink-2)]">Min Peer Speed</p>
                    <Select
                      size="md"
                      className="w-full"
                      value={String(minSpeedKbps)}
                      onChange={(v) => {
                        const n = Number(v);
                        setMinSpeedKbps(n);
                        patchMut.mutate({ min_peer_speed_kbps: n, _section: 'downloads' });
                      }}
                      options={[
                        { value: '0', label: 'No minimum' },
                        { value: '100', label: '100 KB/s+' },
                        { value: '250', label: '250 KB/s+' },
                        { value: '500', label: '500 KB/s+' },
                        { value: '1000', label: '1 MB/s+' },
                      ]}
                    />
                  </div>
                  <div className="min-w-0">
                    <p className="pd-caption mb-1.5 text-[var(--pd-ink-2)]">
                      Auto-Clear Completed
                    </p>
                    <Select
                      size="md"
                      className="w-full"
                      value={String(autoClearMins)}
                      onChange={(v) => {
                        const n = Number(v);
                        setAutoClearMins(n);
                        patchMut.mutate({ auto_clear_completed_mins: n, _section: 'downloads' });
                      }}
                      options={AUTO_CLEAR_OPTIONS}
                    />
                  </div>
                </div>

                <div className="space-y-2 pt-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="pd-caption text-[var(--pd-ink-2)]">Filename Template</p>
                    <span className="pd-caption text-[var(--pd-ink-3)]">
                      Preview: {renderTemplatePreview(filenameTemplate)}
                    </span>
                  </div>
                  <Input
                    size="md"
                    value={filenameTemplate}
                    onChange={(e) => setFilenameTemplate(e.target.value)}
                    placeholder="{track} - {title}"
                  />
                  <div className="flex flex-wrap gap-1.5">
                    {FILENAME_PRESETS.map((p) => (
                      <Button
                        key={p.value}
                        size="sm"
                        variant={filenameTemplate === p.value ? 'secondary' : 'ghost'}
                        onClick={() => setFilenameTemplate(p.value)}
                      >
                        {p.label}
                      </Button>
                    ))}
                  </div>

                  <div
                    style={{
                      transition: 'grid-template-rows var(--pd-dur-decel) var(--pd-ease-decel)',
                    }}
                    className={`grid ${filenameDirty ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}`}
                  >
                    <div className="overflow-hidden">
                      <div
                        style={{
                          borderRadius: 'var(--r-md)',
                          backgroundColor: 'var(--pd-surface-3)',
                        }}
                        className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5"
                      >
                        <span className="pd-body-sm text-[var(--pd-ink-1)]">
                          Unsaved filename template
                        </span>
                        <div className="flex items-center gap-2">
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              setFilenameTemplate(settings?.filename_template || '{track} - {title}')
                            }
                          >
                            Discard
                          </Button>
                          <Button
                            size="sm"
                            variant="primary"
                            icon="save"
                            loading={patchMut.isPending}
                            onClick={() =>
                              patchMut.mutate({
                                filename_template: filenameTemplate.trim() || '{track} - {title}',
                                _section: 'downloads',
                              })
                            }
                          >
                            Save Template
                          </Button>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </Card>

              <Card radius="xl" padding="lg" className="space-y-4">
                <div>
                  <h2 className="pd-heading-sm text-[var(--pd-ink-1)]">Excluded Share Folders</h2>
                  <p className="pd-caption mt-0.5 text-[var(--pd-ink-2)]">
                    Subfolders kept private from Soulseek uploads.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="min-w-[200px] flex-1">
                    <Input
                      size="md"
                      value={newShareInput}
                      onChange={(e) => setNewShareInput(e.target.value)}
                      placeholder="Folder name to exclude from sharing"
                    />
                  </div>
                  <Button
                    size="md"
                    variant="secondary"
                    icon="add"
                    disabled={!newShareInput.trim()}
                    onClick={() => {
                      const next = Array.from(new Set([...excludedShares, newShareInput.trim()]));
                      setExcludedShares(next);
                      setNewShareInput('');
                      patchMut.mutate({ excluded_share_dirs: next, _section: 'downloads' });
                    }}
                  >
                    Exclude
                  </Button>
                </div>
                {excludedShares.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {excludedShares.map((dir) => (
                      <div
                        key={dir}
                        style={{
                          borderRadius: 'var(--r-pill)',
                          backgroundColor: 'var(--pd-surface-3)',
                        }}
                        className="inline-flex h-8 items-center gap-1.5 pl-3 pr-1 text-[var(--pd-ink-1)]"
                      >
                        <span className="pd-caption font-medium">{dir}</span>
                        <IconButton
                          size="sm"
                          variant="ghost"
                          pill
                          icon="close"
                          label={`Remove ${dir}`}
                          onClick={() => {
                            const next = excludedShares.filter((d) => d !== dir);
                            setExcludedShares(next);
                            patchMut.mutate({ excluded_share_dirs: next, _section: 'downloads' });
                          }}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </Card>

              {/* Peer Cooldown Table (tucked neatly at bottom) */}
              <Card radius="xl" padding="lg" className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="pd-heading-sm text-[var(--pd-ink-1)]">Peer Reputation</h2>
                    <p className="pd-caption mt-0.5 text-[var(--pd-ink-2)]">
                      Peers automatically cooled down after stalls, rejections, or failed FFT checks.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Segmented<'cooldown' | 'history'>
                      size="sm"
                      value={peerFilter}
                      onChange={setPeerFilter}
                      options={[
                        { value: 'cooldown', label: 'Cooled Down', badge: activeCooldownPeers.length },
                        { value: 'history', label: 'All Flagged', badge: historyPeers.length },
                      ]}
                    />
                    {activeCooldownPeers.length > 0 && (
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={resetAllPeersMut.isPending}
                        onClick={() => resetAllPeersMut.mutate('cooldown')}
                      >
                        Unblock All
                      </Button>
                    )}
                  </div>
                </div>

                {historyPeers.length > 0 && (
                  <SearchInput
                    size="sm"
                    value={peerSearch}
                    onValueChange={setPeerSearch}
                    placeholder="Filter peer username…"
                    className="max-w-xs"
                  />
                )}

                {visiblePeers.length === 0 ? (
                  <EmptyState
                    icon="verified_user"
                    title="No peers in cooldown"
                    description="All Soulseek peers are currently eligible for downloads."
                  />
                ) : (
                  <div className="max-h-60 divide-y divide-[var(--pd-hairline)] overflow-y-auto">
                    {visiblePeers.map((p) => (
                      <div
                        key={p.username}
                        className="flex items-center justify-between gap-3 py-2.5"
                      >
                        <div className="min-w-0">
                          <p className="selectable pd-body-sm truncate font-medium text-[var(--pd-ink-1)]">
                            {p.username}
                          </p>
                          <p className="pd-caption pd-tabular text-[var(--pd-ink-2)]">
                            {p.reject_count} rejects · {p.stall_count} stalls · {p.fake_count} fakes
                            {p.avg_speed_bps > 0 ? ` · ${formatSpeed(p.avg_speed_bps)}` : ''}
                          </p>
                        </div>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setConfirmResetPeer(p.username)}
                        >
                          Reset
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            </>
          )}

          {/* 5. PHONE & REMOTE */}
          {activeSection === 'remote' && (
            <Card radius="xl" padding="lg" className="space-y-5">
              <div>
                <h2 className="pd-heading-sm text-[var(--pd-ink-1)]">Android Companion &amp; Remote Access</h2>
                <p className="pd-caption mt-0.5 text-[var(--pd-ink-2)]">
                  Pair your Android phone to dig, queue downloads, and monitor your PC from anywhere.
                </p>
              </div>

              <ToggleRow
                title="Enable Remote Companion API"
                description="Allow paired mobile devices to connect to this PC over LAN or reverse proxy."
                checked={remoteAccessEnabled}
                onChange={(v) => {
                  setRemoteAccessEnabled(v);
                  patchMut.mutate({ remote_access_enabled: v, _section: 'remote' });
                }}
              />

              <div className="space-y-2">
                <p className="pd-caption text-[var(--pd-ink-2)]">
                  Public HTTPS URL (optional, for away-from-home access via Caddy / Tailscale)
                </p>
                <Input
                  size="md"
                  value={remotePublicUrl}
                  onChange={(e) => setRemotePublicUrl(e.target.value)}
                  placeholder="https://crate.yourdomain.com"
                />
                <div
                  style={{
                    transition: 'grid-template-rows var(--pd-dur-decel) var(--pd-ease-decel)',
                  }}
                  className={`grid ${remoteUrlDirty ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]'}`}
                >
                  <div className="overflow-hidden">
                    <div
                      style={{
                        borderRadius: 'var(--r-md)',
                        backgroundColor: 'var(--pd-surface-3)',
                      }}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5"
                    >
                      <span className="pd-body-sm text-[var(--pd-ink-1)]">
                        Unsaved public URL
                      </span>
                      <div className="flex items-center gap-2">
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setRemotePublicUrl(settings?.remote_public_url ?? '')}
                        >
                          Discard
                        </Button>
                        <Button
                          size="sm"
                          variant="primary"
                          icon="save"
                          loading={patchMut.isPending}
                          onClick={() =>
                            patchMut.mutate({
                              remote_public_url: remotePublicUrl.trim(),
                              _section: 'remote',
                            })
                          }
                        >
                          Save URL
                        </Button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {pairing && (
                <div className="flex flex-col items-start gap-5 pt-2 md:flex-row md:items-center">
                  <div
                    style={{ borderRadius: 'var(--r-lg)' }}
                    className="aspect-square w-[220px] shrink-0 overflow-hidden bg-white p-3 md:w-[276px] [&>svg]:block [&>svg]:h-full [&>svg]:w-full"
                    dangerouslySetInnerHTML={{ __html: qrSvg }}
                  />
                  <div className="min-w-0 flex-1 space-y-4">
                    <div>
                      <p className="pd-caption text-[var(--pd-ink-2)]">Pairing URL</p>
                      <div className="mt-1 flex flex-wrap items-center gap-2">
                        <code className="selectable pd-caption rounded-lg bg-[var(--pd-surface-3)] px-3 py-1.5 text-[var(--pd-ink-1)]">
                          {effectiveRemoteUrl || `http://127.0.0.1:${pairing.server_port}`}
                        </code>
                        <Button
                          size="sm"
                          variant="secondary"
                          icon={copiedKey === 'code' ? 'check' : 'content_copy'}
                          onClick={() =>
                            copyText(
                              'code',
                              effectiveRemoteUrl || `http://127.0.0.1:${pairing.server_port}`,
                            )
                          }
                        >
                          {copiedKey === 'code' ? 'Copied' : 'Copy'}
                        </Button>
                      </div>
                    </div>

                    <div>
                      <p className="pd-caption text-[var(--pd-ink-2)]">Bearer Token</p>
                      <div className="mt-1 flex flex-wrap items-center gap-2">
                        <code className="selectable pd-caption rounded-lg bg-[var(--pd-surface-3)] px-3 py-1.5 text-[var(--pd-ink-1)]">
                          {showToken ? pairing.token : '••••••••••••••••••••••••'}
                        </code>
                        <IconButton
                          size="sm"
                          variant="secondary"
                          icon={showToken ? 'visibility_off' : 'visibility'}
                          label={showToken ? 'Hide token' : 'Show token'}
                          onClick={() => setShowToken((v) => !v)}
                        />
                        <Button
                          size="sm"
                          variant="secondary"
                          icon={copiedKey === 'token' ? 'check' : 'content_copy'}
                          onClick={() => copyText('token', pairing.token)}
                        >
                          {copiedKey === 'token' ? 'Copied' : 'Copy'}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          icon="refresh"
                          loading={regenTokenMut.isPending}
                          onClick={() => regenTokenMut.mutate()}
                        >
                          Regenerate
                        </Button>
                      </div>
                    </div>

                    <div>
                      <div className="flex items-center justify-between">
                        <p className="pd-caption text-[var(--pd-ink-2)]">Caddyfile Snippet</p>
                        <Button
                          size="sm"
                          variant="ghost"
                          icon={copiedKey === 'caddy' ? 'check' : 'content_copy'}
                          onClick={() => copyText('caddy', caddySnippet)}
                        >
                          {copiedKey === 'caddy' ? 'Copied' : 'Copy'}
                        </Button>
                      </div>
                      <pre className="selectable mt-1 overflow-x-auto rounded-xl bg-[var(--pd-surface-3)] p-3 font-mono text-[12px] text-[var(--pd-ink-1)]">
                        {caddySnippet}
                      </pre>
                    </div>
                  </div>
                </div>
              )}
            </Card>
          )}

          {/* 6. AUDIO & STUDIO */}
          {activeSection === 'audio' && (
            <Card radius="xl" padding="lg" className="space-y-4">
              <div>
                <h2 className="pd-heading-sm text-[var(--pd-ink-1)]">Audio Quality &amp; Mastering DSP</h2>
                <p className="pd-caption mt-0.5 text-[var(--pd-ink-2)]">
                  Control lossless preferences, FFT spectral verification, and source selection.
                </p>
              </div>

              <div className="divide-y divide-[var(--pd-hairline)]">
                <div className="py-2">
                  <ToggleRow
                    title="Prefer 24-Bit Hi-Res Masters"
                    description="Rank verified 24-bit FLAC releases above 16-bit CD rips when available."
                    checked={preferHires}
                    onChange={(v) => {
                      setPreferHires(v);
                      patchMut.mutate({ prefer_hires_24bit: v, _section: 'audio' });
                    }}
                  />
                </div>
                <div className="py-2">
                  <ToggleRow
                    title="Allow Lossy Fallback (320k MP3)"
                    description="Fall back to high-bitrate MP3 only when zero lossless peers exist."
                    checked={allowLossy}
                    onChange={(v) => {
                      setAllowLossy(v);
                      patchMut.mutate({ allow_lossy_fallback: v, _section: 'audio' });
                    }}
                  />
                </div>
                <div className="py-2">
                  <ToggleRow
                    title="Manual Source Selection"
                    description="Always open the Soulseek candidate picker before starting a download."
                    checked={manualSource}
                    onChange={(v) => {
                      setManualSource(v);
                      patchMut.mutate({ manual_source_selection: v, _section: 'audio' });
                    }}
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                <div>
                  <p className="pd-body-md font-medium text-[var(--pd-ink-1)]">
                    FFT Forensics Strictness
                  </p>
                  <p className="pd-caption text-[var(--pd-ink-2)]">
                    Smart mode allows warm vintage masters; Strict flags any shelf below 19 kHz.
                  </p>
                </div>
                <Segmented<'smart' | 'strict'>
                  size="md"
                  value={forensicsMode}
                  onChange={(v) => {
                    setForensicsMode(v);
                    patchMut.mutate({ forensics_mode: v, _section: 'audio' });
                  }}
                  options={[
                    { value: 'smart', label: 'Smart' },
                    { value: 'strict', label: 'Strict' },
                  ]}
                />
              </div>
            </Card>
          )}

          {/* 7. ABOUT & UPDATES */}
          {activeSection === 'updates' && (
            <div className="space-y-5">
              <Card radius="xl" padding="lg" className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-center gap-3.5">
                    <span className="block h-12 w-12 shrink-0 overflow-hidden rounded-[22%] shadow-sm">
                      <img
                        src={`/app-icons/${appIcon}.png`}
                        alt="Crate"
                        className="h-full w-full scale-[1.04] object-cover"
                      />
                    </span>
                    <div>
                      <h2 className="pd-heading-sm text-[var(--pd-ink-1)]">Crate Desktop</h2>
                      <p className="pd-caption pd-tabular text-[var(--pd-ink-2)]">
                        Version {displayVersion} · Platter Dynamic 1
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      size="md"
                      variant="secondary"
                      icon="refresh"
                      loading={updateChecking}
                      onClick={() => void checkUpdate()}
                    >
                      Check for Updates
                    </Button>
                    {updateInfo?.available && (
                      <Button
                        size="md"
                        variant="primary"
                        icon="upgrade"
                        loading={updateStage === 'downloading' || updateStage === 'installing'}
                        onClick={() => void installUpdate()}
                      >
                        {updateStage === 'downloading'
                          ? `Downloading ${Math.max(0, Math.min(100, Math.round(updatePercent || 0)))}%`
                          : `Install v${updateInfo.version}`}
                      </Button>
                    )}
                  </div>
                </div>

                {updateError && (
                  <p className="selectable pd-caption text-[var(--pd-err)]">{updateError}</p>
                )}

                <ToggleRow
                  title="Check for Updates Automatically"
                  description="Quietly check GitHub Releases on launch and show a pill when a new version is ready."
                  checked={autoCheckUpdates}
                  onChange={setAutoCheckUpdates}
                />

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <Button
                    size="sm"
                    variant="secondary"
                    icon="help"
                    onClick={() => startTour(0)}
                  >
                    Replay Quick Tour
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    icon="open_in_new"
                    onClick={() =>
                      window.open(
                        `https://github.com/${GITHUB_REPO}`,
                        '_blank',
                        'noopener,noreferrer',
                      )
                    }
                  >
                    GitHub Repository
                  </Button>
                </div>
              </Card>

              <Card radius="xl" padding="lg" className="space-y-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div>
                    <h3 className="pd-heading-sm text-[var(--pd-ink-1)]">What&apos;s New</h3>
                    <p className="pd-caption mt-0.5 text-[var(--pd-ink-2)]">
                      Release history and highlights across Crate versions.
                    </p>
                  </div>
                  <span className="pd-caption pd-tabular text-[var(--pd-ink-3)]">
                    v{displayVersion}
                  </span>
                </div>

                <div className="divide-y divide-[var(--pd-hairline)]">
                  {CHANGELOG_RELEASES.map((rel, index) => {
                    const isLatest = index === 0;
                    const expanded = expandedReleases.has(rel.version);
                    return (
                      <div key={rel.version} className="py-3 first:pt-0 last:pb-0">
                        <button
                          type="button"
                          aria-expanded={expanded}
                          onClick={() => toggleReleaseExpanded(rel.version)}
                          style={{ borderRadius: 'var(--r-md)' }}
                          className="group -mx-2 flex w-[calc(100%+16px)] cursor-pointer items-center justify-between gap-3 px-2 py-1.5 text-left transition-colors hover:bg-[var(--pd-surface-3)]/50"
                        >
                          <div className="flex min-w-0 flex-wrap items-center gap-2">
                            <Badge tone={isLatest ? 'accent' : 'neutral'}>v{rel.version}</Badge>
                            <span className="pd-body-md min-w-0 truncate font-semibold text-[var(--pd-ink-1)]">
                              {rel.headline}
                            </span>
                          </div>
                          <div className="flex shrink-0 items-center gap-2">
                            <span className="pd-caption pd-tabular text-[var(--pd-ink-3)]">
                              {rel.date}
                            </span>
                            <Icon
                              name="expand_more"
                              size={18}
                              className={`text-[var(--pd-ink-3)] transition-transform duration-200 ${
                                expanded ? 'rotate-180' : ''
                              }`}
                            />
                          </div>
                        </button>

                        {expanded && (
                          <div className="mt-3 space-y-4 pl-0.5">
                            <p className="pd-body-sm text-[var(--pd-ink-2)]">{rel.summary}</p>
                            <div className="space-y-3">
                              {rel.sections.map((sec) => (
                                <div key={sec.category} className="space-y-1.5">
                                  <Badge tone={changelogCategoryTone(sec.category)}>
                                    {sec.category}
                                  </Badge>
                                  <ul className="space-y-1.5 pl-1">
                                    {sec.items.map((item, idx) => (
                                      <li
                                        key={idx}
                                        className="pd-body-sm flex items-start gap-2.5 text-[var(--pd-ink-1)]"
                                      >
                                        <span
                                          style={{ backgroundColor: 'var(--pd-accent)' }}
                                          className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full opacity-80"
                                        />
                                        <span>{item}</span>
                                      </li>
                                    ))}
                                  </ul>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </Card>
            </div>
          )}
        </div>
      </div>

      <ConfirmModal
        open={confirmResetSidebarOpen}
        onClose={() => setConfirmResetSidebarOpen(false)}
        onConfirm={() => {
          setConfirmResetSidebarOpen(false);
          resetSidebarCustomization();
        }}
        title="Reset sidebar to default order?"
        description="This restores the default navigation order and shows any hidden sidebar destinations."
        confirmLabel="Reset Default Order"
      />

      <ConfirmModal
        open={confirmResetPeer !== null}
        onClose={() => setConfirmResetPeer(null)}
        onConfirm={() => {
          const peer = confirmResetPeer;
          setConfirmResetPeer(null);
          if (peer) unblockPeerMut.mutate(peer);
        }}
        title={confirmResetPeer ? `Reset reputation for ${confirmResetPeer}?` : 'Reset peer?'}
        description="This clears any cooldown or failure history recorded for this Soulseek peer."
        confirmLabel="Reset Peer"
        loading={unblockPeerMut.isPending}
      />
    </div>
  );
}
