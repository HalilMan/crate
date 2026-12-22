import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import QRCode from 'qrcode';
import {
  ArrowDownToLine,
  BookOpen,
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  FolderOpen,
  HardDrive,
  HelpCircle,
  KeyRound,
  Loader2,
  Palette,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Server,
  ShieldAlert,
  Smartphone,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import { formatSpeed } from '../state/downloadsUi';
import {
  ACCENT_PRESETS,
  SPEC_FONT_OPTIONS,
  SURFACE_THEMES,
  UI_ZOOM_STEPS,
  normalizeHexColor,
  useUiPrefsStore,
  type CardSize,
  type GrainLevel,
  type SettingsTab,
  type ShelfViewMode,
  type SpecFontStyle,
  type UiDensity,
  type UiZoom,
} from '../state/uiPrefs';
import { APP_VERSION, GITHUB_REPO, getAppVersion, useUpdaterStore } from '../state/updater';
import { HardwareLed, RotaryDialIcon } from './icons/CrateIcons';
import { SelectDropdown, ToggleRow } from './HardwareControls';
import { SegmentedControl } from './SegmentedControl';

const FILENAME_PRESETS = [
  { label: '01 - Track Title', value: '{track} - {title}' },
  { label: 'Artist - Track Title', value: '{artist} - {title}' },
  { label: '01 Track Title', value: '{track} {title}' },
  { label: 'Track Title only', value: '{title}' },
];

const AUTO_CLEAR_OPTIONS = [
  { value: 0, label: 'Never (Keep all)' },
  { value: 30, label: 'After 30 minutes' },
  { value: 120, label: 'After 2 hours' },
  { value: 1440, label: 'After 24 hours' },
] as const;

function renderTemplatePreview(tpl: string): string {
  const safe = (tpl || '{track} - {title}')
    .replace(/\{track\}/gi, '04')
    .replace(/\{artist\}/gi, 'PinkPantheress')
    .replace(/\{title\}/gi, 'Capable of love')
    .replace(/\{album\}/gi, 'Heaven knows');
  return `${safe}.flac`;
}

export function SettingsModal() {
  const qc = useQueryClient();
  const {
    settingsOpen,
    settingsTab,
    closeSettings,
    setSettingsTab,
    theme,
    setTheme,
    accentColor,
    setAccentColor,
    specFontStyle,
    setSpecFontStyle,
    uiDensity,
    setUiDensity,
    ambientGlow,
    setAmbientGlow,
    uiZoom,
    setUiZoom,
    grain,
    setGrain,
    defaultShelfView,
    setDefaultShelfView,
    cardSize,
    setCardSize,
    reduceMotion,
    setReduceMotion,
    autoCheckUpdates,
    setAutoCheckUpdates,
    startTour,
    openWhatsNew,
  } = useUiPrefsStore();

  const { data: settings } = useQuery({
    queryKey: ['settings'],
    queryFn: api.getSettings,
    enabled: settingsOpen,
  });
  const { data: slskd } = useQuery({
    queryKey: ['slskd'],
    queryFn: api.getSlskdStatus,
    refetchInterval: settingsOpen ? 4000 : false,
  });
  const { data: pairing } = useQuery({
    queryKey: ['remote-pairing'],
    queryFn: api.getRemotePairing,
    enabled: settingsOpen && settingsTab === 'remote',
  });
  const { data: peers = [], refetch: refetchPeers } = useQuery({
    queryKey: ['peer-reputations'],
    queryFn: api.getPeerReputations,
    enabled: settingsOpen && settingsTab === 'downloads',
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

  // Form states synced from settings
  const [hexInput, setHexInput] = useState(accentColor);
  const [libraryPath, setLibraryPath] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [listenPort, setListenPort] = useState(50300);
  const [upnp, setUpnp] = useState(true);
  const [showUpnpDetails, setShowUpnpDetails] = useState(false);
  const [allowLossy, setAllowLossy] = useState(true);
  const [preferHires, setPreferHires] = useState(true);
  const [manualSource, setManualSource] = useState(false);
  const [forensicsMode, setForensicsMode] = useState<'smart' | 'strict'>('smart');
  const [fetchLyricsOnImport, setFetchLyricsOnImport] = useState(true);
  const [maxConcurrent, setMaxConcurrent] = useState(3);
  const [minSpeedKbps, setMinSpeedKbps] = useState(0);
  const [autoClearMins, setAutoClearMins] = useState(0);
  const [filenameTemplate, setFilenameTemplate] = useState('{track} - {title}');
  const [excludedShares, setExcludedShares] = useState<string[]>([]);
  const [newShareInput, setNewShareInput] = useState('');
  const [localOnlyFolders, setLocalOnlyFolders] = useState<string[]>([]);
  const [newLocalOnlyInput, setNewLocalOnlyInput] = useState('');
  const [launchAtStartup, setLaunchAtStartup] = useState(false);
  const [minimizeToTray, setMinimizeToTray] = useState(true);
  const [desktopNotif, setDesktopNotif] = useState(true);
  const [remotePublicUrl, setRemotePublicUrl] = useState('');
  const [remoteAccessEnabled, setRemoteAccessEnabled] = useState(true);
  const [showToken, setShowToken] = useState(false);
  const [qrSvg, setQrSvg] = useState('');
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [stagingNotice, setStagingNotice] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<'caddy' | 'code' | 'token' | null>(null);
  const [appVersion, setAppVersion] = useState(APP_VERSION);
  const [peerSearch, setPeerSearch] = useState('');
  const [peerFilter, setPeerFilter] = useState<'cooldown' | 'history'>('cooldown');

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
    setHexInput(accentColor);
  }, [accentColor]);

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
      margin: 2,
      width: 220,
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

  useEffect(() => {
    if (!settingsOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeSettings();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [settingsOpen, closeSettings]);

  const flashSaved = (key: string) => {
    setSavedNotice(key);
    window.setTimeout(() => setSavedNotice(null), 2000);
  };

  const patchMut = useMutation({
    mutationFn: (payload: Parameters<typeof api.updateSettings>[0] & { _section?: string }) => {
      const { _section, ...rest } = payload;
      return api.updateSettings(rest);
    },
    onSuccess: (_data, vars) => {
      setPassword('');
      flashSaved(vars._section ?? 'general');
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
        patchMut.mutate({ library_path: res.path, _section: 'system' });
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
    onSuccess: () => {
      void refetchPeers();
    },
  });

  const resetAllPeersMut = useMutation({
    mutationFn: (scope: 'cooldown' | 'all') => api.resetAllPeerReputations(scope),
    onSuccess: () => {
      void refetchPeers();
    },
  });

  const regenTokenMut = useMutation({
    mutationFn: api.regenerateRemoteToken,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['remote-pairing'] });
    },
  });

  const activeCooldownPeers = useMemo(
    () => peers.filter((p) => p.is_cooled_down),
    [peers],
  );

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

  const downloadsDirty = useMemo(() => {
    if (!settings) return false;
    const savedTpl = settings.filename_template || '{track} - {title}';
    const currentTpl = filenameTemplate.trim() || '{track} - {title}';
    const savedForensics = settings.forensics_mode === 'strict' ? 'strict' : 'smart';
    return (
      maxConcurrent !== (settings.max_concurrent_downloads ?? 3) ||
      minSpeedKbps !== (settings.min_peer_speed_kbps ?? 0) ||
      autoClearMins !== (settings.auto_clear_completed_mins ?? 0) ||
      currentTpl !== savedTpl ||
      preferHires !== settings.prefer_hires_24bit ||
      allowLossy !== settings.allow_lossy_fallback ||
      manualSource !== settings.manual_source_selection ||
      forensicsMode !== savedForensics
    );
  }, [
    settings,
    maxConcurrent,
    minSpeedKbps,
    autoClearMins,
    filenameTemplate,
    preferHires,
    allowLossy,
    manualSource,
    forensicsMode,
  ]);

  const soulseekDirty = useMemo(() => {
    if (!settings) return false;
    const savedShares = settings.excluded_share_dirs ?? [];
    const sharesChanged =
      excludedShares.length !== savedShares.length ||
      excludedShares.some((dir, idx) => dir !== savedShares[idx]);
    return (
      username !== (settings.soulseek_username ?? '') ||
      password.length > 0 ||
      listenPort !== settings.listen_port ||
      upnp !== settings.upnp_enabled ||
      sharesChanged
    );
  }, [settings, username, password, listenPort, upnp, excludedShares]);

  const remoteUrlDirty = useMemo(() => {
    if (!settings) return false;
    return remotePublicUrl.trim() !== (settings.remote_public_url ?? '').trim();
  }, [settings, remotePublicUrl]);

  const libraryPathDirty = useMemo(() => {
    if (!settings) return false;
    const trimmed = libraryPath.trim();
    return trimmed.length > 0 && trimmed !== (settings.library_path ?? '').trim();
  }, [settings, libraryPath]);

  const copyText = (key: 'caddy' | 'code' | 'token', text: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 1800);
  };

  if (!settingsOpen) return null;

  const caddyHost = (() => {
    if (!effectiveRemoteUrl) return 'crate.your-domain.example';
    try {
      return new URL(effectiveRemoteUrl).host || 'crate.your-domain.example';
    } catch {
      return effectiveRemoteUrl.replace(/^https?:\/\//i, '');
    }
  })();

  const caddySnippet = `${caddyHost} {\n    reverse_proxy 127.0.0.1:${settings?.server_port ?? 48120}\n}`;
  const ledTone = slskd?.logged_in
    ? 'online'
    : slskd?.paused_by_user
      ? 'paused'
      : 'offline';

  const navItems: Array<{
    id: SettingsTab;
    label: string;
    icon: typeof Palette;
    badge?: number;
  }> = [
    { id: 'appearance', label: 'Appearance', icon: Palette },
    {
      id: 'downloads',
      label: 'Downloads & Naming',
      icon: Download,
      badge: peers.filter((p) => p.is_cooled_down).length || undefined,
    },
    { id: 'soulseek', label: 'Soulseek & Shares', icon: Server },
    { id: 'remote', label: 'Phone & Remote', icon: Smartphone },
    { id: 'system', label: 'Library & System', icon: HardDrive },
    {
      id: 'updates',
      label: 'Updates & Help',
      icon: HelpCircle,
      badge: updateInfo?.available ? 1 : undefined,
    },
  ];

  const handleNotificationToggle = async (checked: boolean) => {
    setDesktopNotif(checked);
    if (checked && typeof Notification !== 'undefined' && Notification.permission === 'default') {
      try {
        await Notification.requestPermission();
      } catch {
        // ignore permission failure in restricted webview
      }
    }
    patchMut.mutate({ desktop_notifications_on_import: checked, _section: 'system' });
  };

  return (
    <div
      onClick={closeSettings}
      className="crate-backdrop-in fixed inset-0 z-[70] flex items-center justify-center overflow-hidden bg-black/75 p-3 sm:p-6 backdrop-blur-sm"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="crate-modal-in flex max-h-full min-h-0 w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-hairline-strong bg-rail shadow-2xl"
      >
        {/* Top bar */}
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-hairline px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl border border-hairline bg-desk text-ink-2">
              <RotaryDialIcon className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-[17px] font-semibold tracking-[-0.02em] text-ink">
                Crate Settings
              </h2>
              <p className="text-[12px] text-muted">
                Theme engine, transfers, Soulseek shares, remote pairing &amp; system
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={closeSettings}
            className="crate-press rounded-lg p-1.5 text-ink-2 hover:bg-hover hover:text-ink"
            aria-label="Close settings"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        {/* Left Rail + Scrollable Panel */}
        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          {/* Left Rail (horizontal chips on narrow screens) */}
          <nav
            aria-label="Settings sections"
            className="flex shrink-0 gap-1 overflow-x-auto border-b border-hairline bg-canvas/55 p-2.5 md:w-56 md:flex-col md:border-r md:border-b-0 md:p-3"
          >
            {navItems.map(({ id, label, icon: Icon, badge }) => {
              const active = settingsTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setSettingsTab(id)}
                  className={`crate-press flex shrink-0 items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-[13px] font-medium transition-colors ${
                    active
                      ? 'border-accent/30 bg-accent/15 text-accent'
                      : 'border-transparent text-ink-2 hover:bg-hover hover:text-ink'
                  }`}
                >
                  <span className="flex items-center gap-2.5 whitespace-nowrap">
                    <Icon className="h-4 w-4 shrink-0" />
                    <span>{label}</span>
                  </span>
                  {badge ? (
                    <span
                      className={`rounded-md px-1.5 py-0.5 font-mono-spec text-[10.5px] leading-none ${
                        active
                          ? 'bg-accent/20 text-accent'
                          : 'bg-status-lossy/15 text-status-lossy'
                      }`}
                    >
                      {badge}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>

          {/* Content pane */}
          <div className="min-h-0 flex-1 overflow-y-auto p-5 sm:p-6">
            {/* 1. APPEARANCE */}
            {settingsTab === 'appearance' && (
              <div className="space-y-6">
                <div>
                  <h3 className="text-[14.5px] font-semibold text-ink">Surface Theme</h3>
                  <p className="mt-0.5 text-[12.5px] text-ink-2">
                    Stored per device so desktop and mobile can run independent themes.
                  </p>
                  <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                    {SURFACE_THEMES.map((t) => {
                      const active = theme === t.id;
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => setTheme(t.id)}
                          className={`crate-press flex flex-col rounded-xl border p-2.5 text-left transition-all ${
                            active
                              ? 'border-accent bg-accent/10 ring-1 ring-accent/40'
                              : 'border-hairline bg-desk hover:border-hairline-strong'
                          }`}
                        >
                          {/* Miniature hardware window preview */}
                          <div
                            className="mb-2 flex h-11 w-full overflow-hidden rounded-lg border border-black/15"
                            style={{ backgroundColor: t.canvas }}
                          >
                            <div
                              className="h-full w-4 shrink-0"
                              style={{ backgroundColor: t.rail }}
                            />
                            <div className="flex flex-1 flex-col justify-between p-1.5">
                              <div
                                className="h-1.5 w-8 rounded-full opacity-80"
                                style={{ backgroundColor: t.ink }}
                              />
                              <div className="flex items-center gap-1">
                                <span
                                  className="h-2.5 flex-1 rounded"
                                  style={{ backgroundColor: t.desk }}
                                />
                                <span
                                  className="h-2.5 w-2.5 rounded-full"
                                  style={{ backgroundColor: accentColor }}
                                />
                              </div>
                            </div>
                          </div>
                          <p className="text-[12.5px] font-semibold text-ink">{t.label}</p>
                          <p className="text-[11px] text-muted">{t.tagline}</p>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-[14.5px] font-semibold text-ink">Accent Swatch</h3>
                      <p className="mt-0.5 text-[12.5px] text-ink-2">
                        Pick a preset or enter any custom hex; foreground ink auto-adapts.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setAccentColor('#e8482c')}
                      className="text-[12px] font-medium text-ink-2 hover:text-ink"
                    >
                      Reset default
                    </button>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-2.5">
                    {ACCENT_PRESETS.map((sw) => {
                      const active = accentColor.toLowerCase() === sw.hex;
                      return (
                        <button
                          key={sw.id}
                          type="button"
                          onClick={() => setAccentColor(sw.hex)}
                          className={`crate-press inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-[12px] font-medium ${
                            active
                              ? 'border-accent bg-accent/12 text-ink'
                              : 'border-hairline bg-desk text-ink-2 hover:text-ink'
                          }`}
                        >
                          <span
                            className="h-3.5 w-3.5 rounded-full border border-black/20"
                            style={{ backgroundColor: sw.hex }}
                          />
                          <span>{sw.label}</span>
                        </button>
                      );
                    })}

                    <div className="flex items-center gap-1.5 rounded-xl border border-hairline bg-canvas px-2.5 py-1">
                      <input
                        type="color"
                        value={accentColor}
                        onChange={(e) => setAccentColor(e.target.value)}
                        aria-label="Custom accent color picker"
                        className="h-5 w-5 cursor-pointer rounded border-0 bg-transparent p-0"
                      />
                      <input
                        value={hexInput}
                        onChange={(e) => {
                          setHexInput(e.target.value);
                          const norm = normalizeHexColor(e.target.value);
                          if (norm) setAccentColor(norm);
                        }}
                        placeholder="#e8482c"
                        className="w-20 bg-transparent font-mono-spec text-[12px] text-ink focus:outline-none"
                      />
                    </div>
                  </div>
                </div>

                <div>
                  <h3 className="text-[14.5px] font-semibold text-ink">Spec Font Style</h3>
                  <p className="mt-0.5 text-[12.5px] text-ink-2">
                    Controls font family used strictly for codecs, speeds, counts, and paths.
                  </p>
                  <div className="mt-3 grid gap-2 sm:grid-cols-3">
                    {SPEC_FONT_OPTIONS.map((opt) => {
                      const active = specFontStyle === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setSpecFontStyle(opt.id as SpecFontStyle)}
                          className={`crate-press rounded-xl border p-3 text-left ${
                            active
                              ? 'border-accent bg-accent/12 text-ink'
                              : 'border-hairline bg-desk text-ink-2 hover:text-ink'
                          }`}
                        >
                          <p className="text-[12.5px] font-semibold text-ink">{opt.label}</p>
                          <p className="mt-1 text-[11.5px] text-muted">{opt.description}</p>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <h3 className="text-[14px] font-semibold text-ink">UI Zoom</h3>
                    <p className="mt-0.5 text-[12px] text-ink-2">
                      Scales interface text &amp; spacing.
                    </p>
                    <div className="mt-2">
                      <SegmentedControl<`${UiZoom}`>
                        size="sm"
                        value={`${uiZoom}` as `${UiZoom}`}
                        onChange={(v) => setUiZoom(Number(v) as UiZoom)}
                        options={UI_ZOOM_STEPS.map((step) => ({
                          value: `${step}` as `${UiZoom}`,
                          label: `${step}%`,
                        }))}
                      />
                    </div>
                  </div>

                  <div>
                    <h3 className="text-[14px] font-semibold text-ink">UI Density</h3>
                    <p className="mt-0.5 text-[12px] text-ink-2">Tightens track rows &amp; lists.</p>
                    <div className="mt-2">
                      <SegmentedControl<UiDensity>
                        size="sm"
                        value={uiDensity}
                        onChange={setUiDensity}
                        options={[
                          { value: 'comfortable', label: 'Comfortable' },
                          { value: 'compact', label: 'Compact' },
                        ]}
                      />
                    </div>
                  </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-3">
                  <div>
                    <h3 className="text-[13.5px] font-semibold text-ink">Surface Grain</h3>
                    <div className="mt-2">
                      <SegmentedControl<GrainLevel>
                        size="sm"
                        value={grain}
                        onChange={setGrain}
                        options={[
                          { value: 'off', label: 'Off' },
                          { value: 'subtle', label: 'Subtle' },
                          { value: 'tactile', label: 'Tactile' },
                        ]}
                      />
                    </div>
                  </div>

                  <div>
                    <h3 className="text-[13.5px] font-semibold text-ink">Card Size</h3>
                    <div className="mt-2">
                      <SegmentedControl<CardSize>
                        size="sm"
                        value={cardSize}
                        onChange={setCardSize}
                        options={[
                          { value: 'compact', label: 'Compact' },
                          { value: 'comfortable', label: 'Medium' },
                          { value: 'large', label: 'Large' },
                        ]}
                      />
                    </div>
                  </div>

                  <div>
                    <h3 className="text-[13.5px] font-semibold text-ink">Default Shelf View</h3>
                    <div className="mt-2">
                      <SegmentedControl<ShelfViewMode>
                        size="sm"
                        value={defaultShelfView}
                        onChange={setDefaultShelfView}
                        options={[
                          { value: 'albums', label: 'Albums' },
                          { value: 'artists', label: 'Artists' },
                        ]}
                      />
                    </div>
                  </div>
                </div>

                <div className="grid gap-2.5 sm:grid-cols-2">
                  <ToggleRow
                    label="Ambient Cover Glow"
                    description="Tint album and artist headers softly from cover art colors."
                    checked={ambientGlow}
                    onChange={setAmbientGlow}
                  />
                  <ToggleRow
                    label="Reduce Motion"
                    description="Disable view transitions, hover lifts, and skeleton shimmer."
                    checked={reduceMotion}
                    onChange={setReduceMotion}
                  />
                </div>
              </div>
            )}

            {/* 2. DOWNLOADS & NAMING */}
            {settingsTab === 'downloads' && (
              <div className="space-y-6">
                <div className="grid items-end gap-4 sm:grid-cols-3">
                  <div>
                    <h3 className="text-[13.5px] font-semibold text-ink">Concurrent Transfers</h3>
                    <p className="mt-0.5 text-[12px] text-ink-2">Parallel peer slots (1–4).</p>
                    <div className="mt-2.5">
                      <SegmentedControl<'1' | '2' | '3' | '4'>
                        size="sm"
                        className="h-10"
                        value={String(Math.min(4, Math.max(1, maxConcurrent))) as '1' | '2' | '3' | '4'}
                        onChange={(v) => setMaxConcurrent(Number(v))}
                        options={[
                          { value: '1', label: '1' },
                          { value: '2', label: '2' },
                          { value: '3', label: '3' },
                          { value: '4', label: '4' },
                        ]}
                      />
                    </div>
                  </div>

                  <label className="block">
                    <span className="block text-[13.5px] font-semibold text-ink">
                      Min Peer Speed (KB/s)
                    </span>
                    <span className="mt-0.5 block text-[12px] text-ink-2">
                      0 = allow any speed
                    </span>
                    <input
                      type="number"
                      min={0}
                      step={50}
                      value={minSpeedKbps}
                      onChange={(e) => setMinSpeedKbps(Math.max(0, Number(e.target.value) || 0))}
                      className="mt-2.5 h-10 w-full rounded-xl border border-hairline bg-canvas px-3 font-mono-spec text-[13px] text-ink focus:border-accent/50 focus:outline-none"
                    />
                  </label>

                  <div>
                    <h3 className="text-[13.5px] font-semibold text-ink">Auto-Clear Done</h3>
                    <p className="mt-0.5 text-[12px] text-ink-2">Prune completed Deck rows.</p>
                    <div className="mt-2.5">
                      <SelectDropdown<number>
                        ariaLabel="Auto-clear completed downloads"
                        value={autoClearMins}
                        onChange={setAutoClearMins}
                        options={AUTO_CLEAR_OPTIONS}
                      />
                    </div>
                  </div>
                </div>

                {/* Quality & Selection Preferences */}
                <div className="space-y-4">
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    <ToggleRow
                      label="Prefer 24-Bit Hi-Res"
                      description="Target 24/96 studio masters when the swarm offers them."
                      checked={preferHires}
                      onChange={setPreferHires}
                    />
                    <ToggleRow
                      label="Allow Lossy Fallback"
                      description="Grab 320k MP3 when no lossless FLAC copy exists."
                      checked={allowLossy}
                      onChange={setAllowLossy}
                    />
                    <ToggleRow
                      label="Ask Source on Grab"
                      description="Open Pick Source instead of auto-selecting a peer."
                      checked={manualSource}
                      onChange={setManualSource}
                    />
                  </div>

                  <div>
                    <h3 className="text-[13.5px] font-semibold text-ink">Spectral Forensics Policy</h3>
                    <p className="mt-0.5 text-[12px] text-ink-2">
                      Smart mode accepts ~19.8 kHz FLAC masters with valid MD5 or peer consensus while blocking 128k transcodes and fake 24-bit upsamples.
                    </p>
                    <div className="mt-2">
                      <SegmentedControl<'smart' | 'strict'>
                        value={forensicsMode}
                        onChange={setForensicsMode}
                        options={[
                          { value: 'smart', label: 'Smart (Recommended)' },
                          { value: 'strict', label: 'Strict (Pause ~19.8k)' },
                        ]}
                      />
                    </div>
                  </div>
                </div>

                <div className="rounded-xl border border-hairline bg-desk/50 p-4 space-y-3">
                  <div>
                    <h3 className="text-[14px] font-semibold text-ink">Imported Filename Template</h3>
                    <p className="mt-0.5 text-[12px] text-ink-2">
                      Tokens: <span className="font-mono-spec text-ink">{'{track}'}</span>,{' '}
                      <span className="font-mono-spec text-ink">{'{title}'}</span>,{' '}
                      <span className="font-mono-spec text-ink">{'{artist}'}</span>,{' '}
                      <span className="font-mono-spec text-ink">{'{album}'}</span>
                    </p>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {FILENAME_PRESETS.map((p) => (
                      <button
                        key={p.value}
                        type="button"
                        onClick={() => setFilenameTemplate(p.value)}
                        className={`crate-press rounded-lg border px-2.5 py-1 text-[12px] ${
                          filenameTemplate === p.value
                            ? 'border-accent/40 bg-accent/12 font-medium text-accent'
                            : 'border-hairline bg-rail text-ink-2 hover:text-ink'
                        }`}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>

                  <div className="grid gap-2 sm:grid-cols-2">
                    <input
                      value={filenameTemplate}
                      onChange={(e) => setFilenameTemplate(e.target.value)}
                      placeholder="{track} - {title}"
                      className="h-10 rounded-xl border border-hairline bg-canvas px-3.5 font-mono-spec text-[13px] text-ink focus:border-accent/50 focus:outline-none"
                    />
                    <div
                      aria-label="Filename template preview"
                      className="flex h-10 items-center gap-2 rounded-xl border border-dashed border-hairline bg-rail/55 px-3.5 select-all"
                    >
                      <span className="shrink-0 font-mono-spec text-[10.5px] uppercase tracking-wider text-muted">
                        Preview
                      </span>
                      <span className="truncate font-mono-spec text-[12.5px] text-ink-2">
                        {renderTemplatePreview(filenameTemplate)}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-3">
                  {savedNotice === 'downloads' && (
                    <span className="inline-flex items-center gap-1 text-[12.5px] text-status-verified">
                      <Check className="h-3.5 w-3.5" /> Saved download settings
                    </span>
                  )}
                  <button
                    type="button"
                    disabled={patchMut.isPending || !downloadsDirty}
                    onClick={() =>
                      patchMut.mutate({
                        max_concurrent_downloads: maxConcurrent,
                        min_peer_speed_kbps: minSpeedKbps,
                        auto_clear_completed_mins: autoClearMins,
                        filename_template: filenameTemplate.trim() || '{track} - {title}',
                        prefer_hires_24bit: preferHires,
                        allow_lossy_fallback: allowLossy,
                        manual_source_selection: manualSource,
                        forensics_mode: forensicsMode,
                        _section: 'downloads',
                      })
                    }
                    className={`crate-press inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-[13px] font-medium transition-colors ${
                      downloadsDirty
                        ? 'bg-accent text-accent-ink hover:bg-accent/90 disabled:opacity-60'
                        : 'cursor-not-allowed border border-hairline bg-desk text-muted'
                    }`}
                  >
                    <Save className="h-3.5 w-3.5" />
                    Save Transfers &amp; Naming
                  </button>
                </div>

                {/* Blocked / Cooled-down Peers Manager */}
                <div className="border-t border-hairline pt-5 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h3 className="flex items-center gap-1.5 text-[14px] font-semibold text-ink">
                        <ShieldAlert className="h-4 w-4 text-status-lossy" />
                        Cooled-Down &amp; Flagged Peers ({historyPeers.length})
                      </h3>
                      <p className="text-[12px] text-ink-2">
                        Peers placed on 30-minute cooldown after rejections, stalls, or bad DSP.
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {(peerFilter === 'cooldown' ? activeCooldownPeers.length : historyPeers.length) > 0 && (
                        <button
                          type="button"
                          disabled={resetAllPeersMut.isPending}
                          onClick={() =>
                            resetAllPeersMut.mutate(peerFilter === 'cooldown' ? 'cooldown' : 'all')
                          }
                          className="crate-press inline-flex items-center gap-1 rounded-lg border border-status-warn/30 bg-status-warn/10 px-2.5 py-1 text-[12px] font-medium text-status-warn hover:bg-status-warn/18 disabled:opacity-50"
                        >
                          <RotateCcw className="h-3 w-3" />
                          {peerFilter === 'cooldown' ? 'Unblock All' : 'Reset All'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void refetchPeers()}
                        className="crate-press inline-flex items-center gap-1 rounded-lg border border-hairline bg-desk px-2.5 py-1 text-[12px] text-ink-2 hover:text-ink"
                      >
                        <RefreshCw className="h-3 w-3" />
                        Refresh
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <SegmentedControl<'cooldown' | 'history'>
                      size="sm"
                      value={peerFilter}
                      onChange={setPeerFilter}
                      options={[
                        {
                          value: 'cooldown',
                          label: 'Active Cooldown',
                          badge: activeCooldownPeers.length,
                        },
                        {
                          value: 'history',
                          label: 'History',
                          badge: historyPeers.length,
                        },
                      ]}
                    />

                    <div className="relative min-w-[180px] flex-1 sm:max-w-[240px]">
                      <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
                      <input
                        value={peerSearch}
                        onChange={(e) => setPeerSearch(e.target.value)}
                        placeholder="Search peers…"
                        className="h-9 w-full rounded-xl border border-hairline bg-canvas pr-7 pl-8 text-[12.5px] text-ink placeholder:text-muted focus:border-accent/50 focus:outline-none"
                      />
                      {peerSearch && (
                        <button
                          type="button"
                          onClick={() => setPeerSearch('')}
                          aria-label="Clear peer search"
                          className="absolute top-1/2 right-2 -translate-y-1/2 text-muted hover:text-ink"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {visiblePeers.length === 0 ? (
                    <p className="rounded-xl border border-hairline bg-desk/40 px-4 py-3 text-[12.5px] text-muted">
                      {peerSearch.trim()
                        ? `No peers matching "${peerSearch.trim()}".`
                        : peerFilter === 'cooldown'
                          ? 'No peers are currently on active cooldown.'
                          : 'No cooled-down or flagged peers recorded right now.'}
                    </p>
                  ) : (
                    <div className="max-h-56 divide-y divide-hairline overflow-y-auto rounded-xl border border-hairline bg-desk/50">
                      {visiblePeers.map((peer) => (
                        <div
                          key={peer.username}
                          className="flex items-center justify-between gap-3 px-3.5 py-2.5"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="truncate font-mono-spec text-[12.5px] font-medium text-ink">
                                {peer.username}
                              </span>
                              {peer.is_cooled_down && (
                                <span className="rounded border border-status-warn/30 bg-status-warn/10 px-1.5 py-0.5 text-[10.5px] font-medium text-status-warn">
                                  Cooldown
                                </span>
                              )}
                            </div>
                            <p className="mt-0.5 font-mono-spec text-[11px] text-muted">
                              ok:{peer.completed_count} · rej:{peer.reject_count} · stall:{peer.stall_count} · fake:{peer.fake_count}
                              {peer.avg_speed_bps > 0 ? ` · ${formatSpeed(peer.avg_speed_bps)}` : ''}
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={unblockPeerMut.isPending}
                            onClick={() => unblockPeerMut.mutate(peer.username)}
                            className="crate-press inline-flex shrink-0 items-center gap-1 rounded-lg border border-hairline bg-rail px-2.5 py-1 text-[12px] font-medium text-ink hover:bg-hover"
                          >
                            <RotateCcw className="h-3 w-3" />
                            Unblock
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* 3. SOULSEEK & SHARES */}
            {settingsTab === 'soulseek' && (
              <div className="space-y-5">
                {/* Live Daemon + UPnP Telemetry */}
                <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-hairline bg-desk p-4">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-2">
                      <HardwareLed tone={ledTone} />
                      <span className="text-[14px] font-semibold text-ink">
                        {slskd?.logged_in
                          ? 'Connected to Soulseek'
                          : slskd?.paused_by_user
                            ? 'Paused for Nicotine+'
                            : slskd?.running
                              ? 'Connecting…'
                              : 'Daemon Offline'}
                      </span>
                    </div>
                    <p className="text-[12px] text-ink-2">
                      {slskd?.shared_directories?.length
                        ? `Sharing ${slskd.shared_directories.length} director${slskd.shared_directories.length === 1 ? 'y' : 'ies'}`
                        : 'Configure credentials below to start slskd.'}
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <p
                        title={slskd?.upnp_error ?? undefined}
                        className={`font-mono-spec text-[11.5px] ${
                          !slskd?.upnp_enabled
                            ? 'text-muted'
                            : slskd?.upnp_mapped
                              ? 'text-sage'
                              : slskd?.upnp_error
                                ? 'text-amber'
                                : 'text-ink-2'
                        }`}
                      >
                        PORT {slskd?.listen_port ?? listenPort} ·{' '}
                        {!slskd?.upnp_enabled
                          ? 'UPnP: Disabled'
                          : slskd?.upnp_mapped
                            ? 'UPnP: Mapped'
                            : slskd?.upnp_error
                              ? 'UPnP unavailable — router did not respond'
                              : 'UPnP: Pending'}
                      </p>
                      {slskd?.upnp_enabled && !slskd?.upnp_mapped && slskd?.upnp_error && (
                        <button
                          type="button"
                          onClick={() => setShowUpnpDetails((v) => !v)}
                          className="text-[11px] text-muted underline decoration-hairline-strong underline-offset-2 hover:text-ink"
                        >
                          {showUpnpDetails ? 'Hide details' : 'Details'}
                        </button>
                      )}
                    </div>
                    {showUpnpDetails && slskd?.upnp_error && (
                      <p className="mt-1 rounded-lg border border-amber/25 bg-amber/8 px-2.5 py-1.5 font-mono-spec text-[11px] text-ink-2 break-all">
                        {slskd.upnp_error}
                      </p>
                    )}
                    {slskd?.error && (
                      <p className="mt-1 rounded-lg border border-status-warn/30 bg-status-warn/10 px-2.5 py-1.5 font-mono-spec text-[11.5px] text-status-warn break-all">
                        {slskd.error}
                      </p>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={pauseMut.isPending}
                    onClick={() => pauseMut.mutate()}
                    className="crate-press inline-flex items-center gap-1.5 rounded-xl border border-hairline bg-rail px-3.5 py-2 text-[12.5px] font-medium text-ink hover:bg-hover"
                  >
                    {slskd?.paused_by_user ? (
                      <>
                        <Play className="h-3.5 w-3.5 text-sage" />
                        Resume Daemon
                      </>
                    ) : (
                      <>
                        <Pause className="h-3.5 w-3.5 text-amber" />
                        Pause for Nicotine+
                      </>
                    )}
                  </button>
                </div>

                {/* Credentials & Port */}
                <div className="grid gap-3.5 sm:grid-cols-2">
                  <label className="block text-[12.5px]">
                    <span className="font-medium text-ink-2">Soulseek Username</span>
                    <input
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      className="mt-1.5 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-[13.5px] text-ink focus:border-accent/50 focus:outline-none"
                    />
                  </label>
                  <label className="block text-[12.5px]">
                    <span className="font-medium text-ink-2">
                      Password {settings?.has_soulseek_password ? '(stored)' : ''}
                    </span>
                    <input
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={settings?.has_soulseek_password ? '••••••••' : 'Enter password'}
                      className="mt-1.5 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2 text-[13.5px] text-ink focus:border-accent/50 focus:outline-none"
                    />
                  </label>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block text-[12.5px]">
                    <span className="font-medium text-ink-2">Listen Port</span>
                    <input
                      type="number"
                      value={listenPort}
                      onChange={(e) => setListenPort(Number(e.target.value) || 50300)}
                      className="mt-1.5 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2 font-mono-spec text-[13.5px] text-ink focus:border-accent/50 focus:outline-none"
                    />
                  </label>
                  <ToggleRow
                    label="Auto UPnP Port Forwarding"
                    description="Open listen port on your router for reachable peer transfers."
                    checked={upnp}
                    onChange={setUpnp}
                  />
                </div>

                {/* Excluded Share Folders */}
                <div className="rounded-xl border border-hairline bg-desk/50 p-4 space-y-3">
                  <div>
                    <h3 className="text-[13.5px] font-semibold text-ink">
                      Excluded Share Folders
                    </h3>
                    <p className="mt-0.5 text-[12px] text-ink-2">
                      Subfolders under your Music library omitted from your Soulseek slskd share list.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {excludedShares.length === 0 ? (
                      <span className="text-[12px] text-muted">No excluded share folders</span>
                    ) : (
                      excludedShares.map((dir) => (
                        <span
                          key={dir}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-hairline bg-rail px-2.5 py-1 font-mono-spec text-[12px] text-ink"
                        >
                          {dir}
                          <button
                            type="button"
                            onClick={() =>
                              setExcludedShares((prev) => prev.filter((x) => x !== dir))
                            }
                            className="text-muted hover:text-accent"
                            aria-label={`Remove ${dir}`}
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      ))
                    )}
                  </div>
                  <div className="flex gap-2">
                    <input
                      value={newShareInput}
                      onChange={(e) => setNewShareInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && newShareInput.trim()) {
                          e.preventDefault();
                          const v = newShareInput.trim();
                          if (!excludedShares.includes(v)) {
                            setExcludedShares((prev) => [...prev, v]);
                          }
                          setNewShareInput('');
                        }
                      }}
                      placeholder="Folder name (e.g. staging, Private)"
                      className="min-w-0 flex-1 rounded-xl border border-hairline bg-canvas px-3 py-1.5 text-[13px] text-ink focus:border-accent/50 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const v = newShareInput.trim();
                        if (v && !excludedShares.includes(v)) {
                          setExcludedShares((prev) => [...prev, v]);
                        }
                        setNewShareInput('');
                      }}
                      className="crate-press inline-flex items-center gap-1 rounded-xl border border-hairline bg-rail px-3 py-1.5 text-[12.5px] font-medium text-ink hover:bg-hover"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-3">
                  {savedNotice === 'soulseek' && (
                    <span className="inline-flex items-center gap-1 text-[12.5px] text-status-verified">
                      <Check className="h-3.5 w-3.5" /> Saved &amp; synced slskd
                    </span>
                  )}
                  <button
                    type="button"
                    disabled={patchMut.isPending || !soulseekDirty}
                    onClick={() =>
                      patchMut.mutate({
                        soulseek_username: username,
                        ...(password ? { soulseek_password: password } : {}),
                        listen_port: listenPort,
                        upnp_enabled: upnp,
                        excluded_share_dirs: excludedShares,
                        _section: 'soulseek',
                      })
                    }
                    className={`crate-press inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-[13px] font-medium transition-colors ${
                      soulseekDirty
                        ? 'bg-accent text-accent-ink hover:bg-accent/90 disabled:opacity-60'
                        : 'cursor-not-allowed border border-hairline bg-desk text-muted'
                    }`}
                  >
                    <Save className="h-3.5 w-3.5" />
                    Save Soulseek Settings
                  </button>
                </div>
              </div>
            )}

            {/* 4. PHONE & REMOTE */}
            {settingsTab === 'remote' && (
              <div className="space-y-5">
                <ToggleRow
                  label="Allow Caddy Remote Connections"
                  description="Require bearer token on proxied requests while keeping localhost zero-friction."
                  checked={remoteAccessEnabled}
                  onChange={(checked) => {
                    setRemoteAccessEnabled(checked);
                    patchMut.mutate({ remote_access_enabled: checked, _section: 'remote' });
                  }}
                />

                <div className="rounded-xl border border-hairline bg-desk/50 p-4 space-y-3">
                  <label className="block text-[12.5px]">
                    <span className="font-medium text-ink-2">Public Caddy HTTPS URL</span>
                    <div className="mt-1.5 flex gap-2">
                      <input
                        value={remotePublicUrl}
                        onChange={(e) => setRemotePublicUrl(e.target.value)}
                        placeholder="https://crate.yourdomain.com"
                        className="min-w-0 flex-1 rounded-xl border border-hairline bg-canvas px-3.5 py-2 font-mono-spec text-[13px] text-ink focus:border-accent/50 focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={patchMut.isPending || !remoteUrlDirty}
                        onClick={() =>
                          patchMut.mutate({
                            remote_public_url: remotePublicUrl.trim(),
                            _section: 'remote',
                          })
                        }
                        className={`crate-press inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-[12.5px] font-medium transition-colors ${
                          remoteUrlDirty
                            ? 'bg-accent text-accent-ink hover:bg-accent/90 disabled:opacity-60'
                            : 'cursor-not-allowed border border-hairline bg-desk text-muted'
                        }`}
                      >
                        <Save className="h-3.5 w-3.5" />
                        Save URL
                      </button>
                    </div>
                  </label>
                  {savedNotice === 'remote' && (
                    <p className="text-[12px] text-sage">Saved remote configuration</p>
                  )}
                </div>

                {/* Pairing QR + Token */}
                <div className="grid items-center gap-5 rounded-xl border border-hairline bg-desk/50 p-4 sm:grid-cols-[200px_1fr]">
                  <div className="mx-auto flex flex-col items-center justify-center rounded-xl bg-white p-3 sm:mx-0">
                    {qrSvg ? (
                      <div
                        className="h-44 w-44 [&>svg]:h-full [&>svg]:w-full"
                        dangerouslySetInnerHTML={{ __html: qrSvg }}
                      />
                    ) : (
                      <Loader2 className="h-6 w-6 animate-spin text-zinc-500" />
                    )}
                  </div>

                  <div className="min-w-0 space-y-3">
                    <div className="flex items-center gap-1.5 text-[13px] font-semibold text-ink">
                      <KeyRound className="h-4 w-4 text-brass" />
                      <span>Android Companion Pairing</span>
                    </div>
                    <p className="text-[12.5px] text-ink-2">
                      Scan this QR code from the Crate Android APK (or paste the pairing JSON).
                    </p>

                    <div className="flex items-center gap-2 rounded-xl border border-hairline bg-canvas px-3 py-2">
                      <span className="min-w-0 flex-1 truncate font-mono-spec text-[12px] text-ink">
                        {pairing
                          ? showToken
                            ? pairing.token
                            : '•'.repeat(24)
                          : 'Loading token…'}
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowToken((v) => !v)}
                        className="text-ink-2 hover:text-ink"
                        aria-label="Toggle token visibility"
                      >
                        {showToken ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                      </button>
                      {pairing && (
                        <button
                          type="button"
                          onClick={() => copyText('token', pairing.token)}
                          className="inline-flex items-center gap-1 text-[12px] font-medium text-accent"
                        >
                          <Copy className="h-3.5 w-3.5" />
                          {copiedKey === 'token' ? 'Copied' : 'Token'}
                        </button>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {pairingPayload && (
                        <button
                          type="button"
                          onClick={() => copyText('code', pairingPayload)}
                          className="crate-press inline-flex items-center gap-1.5 rounded-xl border border-hairline bg-rail px-3 py-1.5 text-[12px] font-medium text-ink hover:bg-hover"
                        >
                          <Copy className="h-3.5 w-3.5" />
                          {copiedKey === 'code' ? 'Copied JSON' : 'Copy Pairing JSON'}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={regenTokenMut.isPending}
                        onClick={() => regenTokenMut.mutate()}
                        className="crate-press inline-flex items-center gap-1.5 rounded-xl border border-status-lossy/30 bg-status-lossy/10 px-3 py-1.5 text-[12px] font-medium text-status-lossy hover:bg-status-lossy/18"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        Regenerate Token
                      </button>
                    </div>
                  </div>
                </div>

                {/* Caddyfile Snippet */}
                <div className="rounded-xl border border-hairline bg-desk/50 p-4">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[13px] font-semibold text-ink">Caddyfile Snippet</p>
                    <button
                      type="button"
                      onClick={() => copyText('caddy', caddySnippet)}
                      className="crate-press inline-flex items-center gap-1 text-[12px] font-medium text-accent"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      {copiedKey === 'caddy' ? 'Copied' : 'Copy snippet'}
                    </button>
                  </div>
                  <pre className="mt-2 overflow-x-auto rounded-xl border border-hairline bg-canvas p-3 font-mono-spec text-[12px] text-ink-2">
                    {caddySnippet}
                  </pre>
                </div>
              </div>
            )}

            {/* 5. LIBRARY & SYSTEM */}
            {settingsTab === 'system' && (
              <div className="space-y-5">
                <div className="rounded-xl border border-hairline bg-desk/50 p-4 space-y-3">
                  <h3 className="text-[14px] font-semibold text-ink">Music Library Location</h3>
                  <div className="flex flex-wrap gap-2">
                    <input
                      value={libraryPath}
                      onChange={(e) => setLibraryPath(e.target.value)}
                      className="min-w-0 flex-1 rounded-xl border border-hairline bg-canvas px-3.5 py-2 font-mono-spec text-[13px] text-ink focus:border-accent/50 focus:outline-none"
                    />
                    <button
                      type="button"
                      disabled={pickFolderMut.isPending}
                      onClick={() => pickFolderMut.mutate()}
                      className="crate-press inline-flex items-center gap-1.5 rounded-xl border border-hairline bg-rail px-3.5 py-2 text-[12.5px] font-medium text-ink hover:bg-hover"
                    >
                      <FolderOpen className="h-3.5 w-3.5 text-brass" />
                      Browse Folder…
                    </button>
                    <button
                      type="button"
                      disabled={patchMut.isPending || !libraryPathDirty}
                      onClick={() =>
                        patchMut.mutate({
                          library_path: libraryPath.trim(),
                          _section: 'system',
                        })
                      }
                      className={`crate-press inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-[12.5px] font-medium transition-colors ${
                        libraryPathDirty
                          ? 'bg-accent text-accent-ink hover:bg-accent/90 disabled:opacity-60'
                          : 'cursor-not-allowed border border-hairline bg-desk text-muted'
                      }`}
                    >
                      <Save className="h-3.5 w-3.5" />
                      Apply Path
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5 pt-1">
                    <button
                      type="button"
                      disabled={scanMut.isPending}
                      onClick={() => scanMut.mutate()}
                      className="crate-press inline-flex items-center gap-1.5 rounded-xl border border-hairline bg-rail px-3.5 py-2 text-[12.5px] font-medium text-ink hover:bg-hover"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${scanMut.isPending ? 'animate-spin' : ''}`} />
                      {scanMut.isPending ? 'Scanning Disk…' : 'Rescan Library Now'}
                    </button>
                    <button
                      type="button"
                      disabled={cleanupStagingMut.isPending}
                      onClick={() => cleanupStagingMut.mutate()}
                      className="crate-press inline-flex items-center gap-1.5 rounded-xl border border-hairline bg-rail px-3.5 py-2 text-[12.5px] font-medium text-ink-2 hover:bg-hover hover:text-ink"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Clean Download Staging
                    </button>
                    {stagingNotice && (
                      <span className="font-mono-spec text-[12px] text-sage">{stagingNotice}</span>
                    )}
                    {savedNotice === 'system' && (
                      <span className="inline-flex items-center gap-1 text-[12px] text-sage">
                        <Check className="h-3.5 w-3.5" /> Saved
                      </span>
                    )}
                  </div>
                </div>

                {/* Local-Only Folders */}
                <div className="rounded-xl border border-hairline bg-desk/50 p-4 space-y-3">
                  <div>
                    <h3 className="text-[14px] font-semibold text-ink">Local-Only / Ignored Folders</h3>
                    <p className="mt-0.5 text-[12px] text-ink-2">
                      Artists or folders matching these names never flag missing tracks (great for Vault, leaks &amp; DJ edits).
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {localOnlyFolders.length === 0 ? (
                      <span className="text-[12px] text-muted">None configured</span>
                    ) : (
                      localOnlyFolders.map((folder) => (
                        <span
                          key={folder}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-hairline bg-rail px-2.5 py-1 font-mono-spec text-[12px] text-ink"
                        >
                          {folder}
                          <button
                            type="button"
                            onClick={() => {
                              const next = localOnlyFolders.filter((x) => x !== folder);
                              setLocalOnlyFolders(next);
                              patchMut.mutate({ local_only_folders: next, _section: 'system' });
                            }}
                            className="text-muted hover:text-accent"
                            aria-label={`Remove ${folder}`}
                          >
                            <X className="h-3 w-3" />
                          </button>
                        </span>
                      ))
                    )}
                  </div>
                  <div className="flex gap-2">
                    <input
                      value={newLocalOnlyInput}
                      onChange={(e) => setNewLocalOnlyInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && newLocalOnlyInput.trim()) {
                          e.preventDefault();
                          const v = newLocalOnlyInput.trim();
                          if (!localOnlyFolders.includes(v)) {
                            const next = [...localOnlyFolders, v];
                            setLocalOnlyFolders(next);
                            patchMut.mutate({ local_only_folders: next, _section: 'system' });
                          }
                          setNewLocalOnlyInput('');
                        }
                      }}
                      placeholder="Folder / artist name (e.g. Vault, Bootlegs)"
                      className="min-w-0 flex-1 rounded-xl border border-hairline bg-canvas px-3 py-1.5 text-[13px] text-ink focus:border-accent/50 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const v = newLocalOnlyInput.trim();
                        if (v && !localOnlyFolders.includes(v)) {
                          const next = [...localOnlyFolders, v];
                          setLocalOnlyFolders(next);
                          patchMut.mutate({ local_only_folders: next, _section: 'system' });
                        }
                        setNewLocalOnlyInput('');
                      }}
                      className="crate-press inline-flex items-center gap-1 rounded-xl border border-hairline bg-rail px-3 py-1.5 text-[12.5px] font-medium text-ink hover:bg-hover"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Add
                    </button>
                  </div>
                </div>

                {/* Desktop Tray & Notifications */}
                <div className="grid gap-2.5 sm:grid-cols-2">
                  <ToggleRow
                    label="Launch on System Startup (Tray)"
                    description="Launch silently minimized in the tray with Axum & slskd running."
                    checked={launchAtStartup}
                    onChange={(checked) => {
                      setLaunchAtStartup(checked);
                      patchMut.mutate({ launch_at_startup: checked, _section: 'system' });
                    }}
                  />
                  <ToggleRow
                    label="Minimize to Tray on Close"
                    description="Clicking the window close button keeps Crate alive in the System Tray."
                    checked={minimizeToTray}
                    onChange={(checked) => {
                      setMinimizeToTray(checked);
                      patchMut.mutate({ minimize_to_tray_on_close: checked, _section: 'system' });
                    }}
                  />
                  <ToggleRow
                    label="Auto-Fetch LRCLIB Lyrics"
                    description="Save synced .lrc next to imported tracks if no .lrc or .elrc exists."
                    checked={fetchLyricsOnImport}
                    onChange={(checked) => {
                      setFetchLyricsOnImport(checked);
                      patchMut.mutate({ fetch_lyrics_on_import: checked, _section: 'system' });
                    }}
                  />
                  <ToggleRow
                    label="Desktop Notifications on Import"
                    description="Show a desktop notification when a downloaded track finishes verifying."
                    checked={desktopNotif}
                    onChange={(checked) => void handleNotificationToggle(checked)}
                  />
                </div>
              </div>
            )}

            {/* 6. UPDATES & HELP */}
            {settingsTab === 'updates' && (
              <div className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-hairline bg-desk p-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-[15px] font-semibold text-ink">Crate Desktop</span>
                      <button
                        type="button"
                        onClick={() => {
                          closeSettings();
                          openWhatsNew();
                        }}
                        className="rounded-md border border-hairline bg-rail px-2 py-0.5 font-mono-spec text-[11.5px] text-brass hover:border-brass/40"
                      >
                        v{displayVersion}
                      </button>
                    </div>
                    <p className="mt-0.5 text-[12px] text-ink-2">
                      GitHub Releases:{' '}
                      <span className="font-mono-spec text-ink">{GITHUB_REPO}</span>
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={updateChecking}
                      onClick={() => void checkUpdate()}
                      className="crate-press inline-flex items-center gap-1.5 rounded-xl border border-hairline bg-rail px-3.5 py-2 text-[12.5px] font-medium text-ink hover:bg-hover disabled:opacity-50"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${updateChecking ? 'animate-spin' : ''}`} />
                      {updateChecking ? 'Checking…' : 'Check for Updates'}
                    </button>

                    {updateInfo?.available && (
                      <button
                        type="button"
                        disabled={updateStage === 'downloading' || updateStage === 'installing'}
                        onClick={() => void installUpdate()}
                        className="crate-press inline-flex items-center gap-1.5 rounded-xl bg-accent px-4 py-2 text-[12.5px] font-medium text-accent-ink hover:bg-accent/90 disabled:opacity-60"
                      >
                        <ArrowDownToLine className="h-3.5 w-3.5" />
                        {updateStage === 'downloading'
                          ? `Downloading ${updatePercent}%…`
                          : updateStage === 'installing'
                            ? 'Restarting…'
                            : `Install v${updateInfo.version}`}
                      </button>
                    )}
                  </div>
                </div>

                {updateInfo?.available && (
                  <div className="rounded-xl border border-brass/35 bg-brass/10 p-4 text-[13px] text-ink">
                    <p className="font-semibold text-brass">
                      Crate v{updateInfo.version} is ready to install
                    </p>
                    {updateInfo.notes && (
                      <p className="mt-1 whitespace-pre-line text-[12.5px] text-ink-2">
                        {updateInfo.notes}
                      </p>
                    )}
                  </div>
                )}

                {updateError && (
                  <p className="rounded-xl border border-status-warn/30 bg-status-warn/10 px-4 py-2.5 text-[12.5px] text-status-warn">
                    {updateError}
                  </p>
                )}

                {updateStage === 'up_to_date' && !updateInfo?.available && (
                  <p className="text-[12.5px] text-sage">
                    You are running the latest version of Crate (v{displayVersion}).
                  </p>
                )}

                <ToggleRow
                  label="Auto-Check Updates on Launch"
                  description="Silently check once shortly after startup and show a non-blocking banner if a new release is available."
                  checked={autoCheckUpdates}
                  onChange={setAutoCheckUpdates}
                />

                {/* Walkthrough & Changelog */}
                <div className="grid gap-2.5 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => startTour(0)}
                    className="crate-press flex items-center gap-3 rounded-xl border border-hairline bg-desk p-3.5 text-left hover:border-hairline-strong hover:bg-hover"
                  >
                    <Sparkles className="h-5 w-5 shrink-0 text-ink-2" />
                    <div>
                      <p className="text-[13.5px] font-semibold text-ink">Start Quick Tour</p>
                      <p className="text-[12px] text-ink-2">
                        4-step interactive walkthrough of Desk, Dig, Shelf &amp; Deck.
                      </p>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={openWhatsNew}
                    className="crate-press flex items-center gap-3 rounded-xl border border-hairline bg-desk p-3.5 text-left hover:border-hairline-strong hover:bg-hover"
                  >
                    <BookOpen className="h-5 w-5 shrink-0 text-brass" />
                    <div>
                      <p className="text-[13.5px] font-semibold text-ink">View Full Changelog</p>
                      <p className="text-[12px] text-ink-2">
                        Read what changed across Crate v1.3.0, v1.2.0, v1.1.0 &amp; v1.0.1.
                      </p>
                    </div>
                  </button>
                </div>

                {/* Keyboard Shortcuts */}
                <div className="rounded-xl border border-hairline bg-desk/50 p-4">
                  <h3 className="text-[13.5px] font-semibold text-ink">Keyboard Shortcuts</h3>
                  <div className="mt-3 grid gap-2 sm:grid-cols-2">
                    {[
                      { keys: 'Ctrl + K', desc: 'Open Quick Command Palette' },
                      { keys: '/', desc: 'Jump to Dig Search' },
                      { keys: 'Space', desc: 'Play / Pause preview track' },
                      { keys: 'T', desc: 'Toggle Tape Deck console' },
                      { keys: 'Ctrl + / - / 0', desc: 'Zoom UI in, out, or reset' },
                      { keys: 'Esc', desc: 'Close active modal or drawer' },
                    ].map((s) => (
                      <div
                        key={s.keys}
                        className="flex items-center justify-between gap-2 rounded-lg border border-hairline bg-canvas/70 px-3 py-2"
                      >
                        <span className="text-[12.5px] text-ink-2">{s.desc}</span>
                        <kbd className="rounded border border-hairline bg-rail px-2 py-0.5 font-mono-spec text-[11px] text-ink">
                          {s.keys}
                        </kbd>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
