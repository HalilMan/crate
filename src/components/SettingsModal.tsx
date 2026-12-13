import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import QRCode from 'qrcode';
import {
  ArrowDownToLine,
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Save,
  Server,
  Smartphone,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import { APP_VERSION, GITHUB_REPO, useUpdaterStore } from '../state/updater';
import {
  UI_ZOOM_STEPS,
  useUiPrefsStore,
  type CardSize,
  type GrainLevel,
  type SettingsTab,
  type ShelfViewMode,
} from '../state/uiPrefs';
import { HardwareLed, RotaryDialIcon } from './icons/CrateIcons';
import { SegmentedControl } from './SegmentedControl';

export function SettingsModal() {
  const qc = useQueryClient();
  const {
    settingsOpen,
    settingsTab,
    closeSettings,
    setSettingsTab,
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

  const {
    checking: updateChecking,
    info: updateInfo,
    stage: updateStage,
    percent: updatePercent,
    installError: updateError,
    checkDesktop: checkUpdate,
    installDesktop: installUpdate,
  } = useUpdaterStore();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [listenPort, setListenPort] = useState(50300);
  const [upnp, setUpnp] = useState(true);
  const [allowLossy, setAllowLossy] = useState(true);
  const [preferHires, setPreferHires] = useState(true);
  const [manualSource, setManualSource] = useState(false);
  const [forensicsMode, setForensicsMode] = useState<'smart' | 'strict'>('smart');
  const [fetchLyricsOnImport, setFetchLyricsOnImport] = useState(true);
  const [launchAtStartup, setLaunchAtStartup] = useState(false);
  const [remotePublicUrl, setRemotePublicUrl] = useState('');
  const [remoteAccessEnabled, setRemoteAccessEnabled] = useState(true);
  const [showToken, setShowToken] = useState(false);
  const [qrSvg, setQrSvg] = useState('');
  const [savedNotice, setSavedNotice] = useState(false);
  const [remoteSavedNotice, setRemoteSavedNotice] = useState(false);
  const [copiedKey, setCopiedKey] = useState<'caddy' | 'code' | 'token' | null>(null);

  useEffect(() => {
    if (!settings) return;
    setUsername(settings.soulseek_username);
    setListenPort(settings.listen_port);
    setUpnp(settings.upnp_enabled);
    setAllowLossy(settings.allow_lossy_fallback);
    setPreferHires(settings.prefer_hires_24bit);
    setManualSource(settings.manual_source_selection);
    setForensicsMode(settings.forensics_mode === 'strict' ? 'strict' : 'smart');
    setFetchLyricsOnImport(settings.fetch_lyrics_on_import ?? true);
    setLaunchAtStartup(settings.launch_at_startup);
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
      color: { dark: '#0e0d0c', light: '#f3efe6' },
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

  const saveMut = useMutation({
    mutationFn: () =>
      api.updateSettings({
        soulseek_username: username,
        ...(password ? { soulseek_password: password } : {}),
        listen_port: listenPort,
        upnp_enabled: upnp,
        allow_lossy_fallback: allowLossy,
        prefer_hires_24bit: preferHires,
        manual_source_selection: manualSource,
        forensics_mode: forensicsMode,
        fetch_lyrics_on_import: fetchLyricsOnImport,
      }),
    onSuccess: () => {
      setPassword('');
      setSavedNotice(true);
      window.setTimeout(() => setSavedNotice(false), 2000);
      qc.invalidateQueries({ queryKey: ['settings'] });
      qc.invalidateQueries({ queryKey: ['slskd'] });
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

  const startupMut = useMutation({
    mutationFn: (launch_at_startup: boolean) => api.updateSettings({ launch_at_startup }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['settings'] }),
  });

  const remoteSaveMut = useMutation({
    mutationFn: (patch: { remote_public_url?: string; remote_access_enabled?: boolean }) =>
      api.updateSettings(patch),
    onSuccess: () => {
      setRemoteSavedNotice(true);
      window.setTimeout(() => setRemoteSavedNotice(false), 2000);
      qc.invalidateQueries({ queryKey: ['settings'] });
      qc.invalidateQueries({ queryKey: ['remote-pairing'] });
    },
  });

  const regenTokenMut = useMutation({
    mutationFn: api.regenerateRemoteToken,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['remote-pairing'] });
    },
  });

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

  return (
    <div
      onClick={closeSettings}
      className="crate-backdrop-in fixed inset-0 z-[70] flex items-center justify-center overflow-hidden bg-black/75 p-4 sm:p-6 backdrop-blur-sm"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="crate-modal-in flex max-h-full min-h-0 w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[#f3efe6]/[0.12] bg-[#151412] shadow-2xl"
      >
        {/* Header */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-[#f3efe6]/[0.08] px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#f3efe6]/[0.08] bg-[#1b1917] text-[#e8482c]">
              <RotaryDialIcon className="h-4.5 w-4.5" />
            </div>
            <div>
              <h2 className="text-[18px] font-semibold tracking-[-0.02em] text-[#f3efe6]">
                Crate Settings
              </h2>
              <p className="font-mono-spec text-[12px] text-[#6e675e]">
                PREFERENCES, SOULSEEK DAEMON &amp; CADDY
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <SegmentedControl<SettingsTab>
              size="sm"
              value={settingsTab}
              onChange={setSettingsTab}
              options={[
                { value: 'appearance', label: 'Appearance' },
                { value: 'soulseek', label: 'Soulseek' },
                { value: 'remote', label: 'Phone & Remote' },
                { value: 'archive', label: 'Archive' },
                { value: 'updates', label: 'Updates' },
              ]}
            />
            <button
              type="button"
              onClick={closeSettings}
              className="crate-press rounded-lg p-1.5 text-[#a8a095] hover:bg-[#24211e] hover:text-[#f3efe6]"
              aria-label="Close settings"
            >
              <X className="h-4.5 w-4.5" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="min-h-0 flex-1 overflow-y-auto p-6">
          {settingsTab === 'appearance' && (
            <div className="space-y-6">
              <div>
                <div className="flex items-baseline justify-between gap-2">
                  <div>
                    <p className="text-[14.5px] font-medium text-[#f3efe6]">UI Zoom</p>
                    <p className="text-[13px] text-[#a8a095]">
                      Scales text, rows, and cards cleanly across monitors (also Ctrl+ / Ctrl- / Ctrl+0).
                    </p>
                  </div>
                  <span className="font-mono-spec text-[12.5px] text-[#d4a853]">{uiZoom}%</span>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  {UI_ZOOM_STEPS.map((step) => (
                    <button
                      key={step}
                      type="button"
                      onClick={() => setUiZoom(step)}
                      className={`crate-press rounded-xl border px-3.5 py-2 font-mono-spec text-[12.5px] transition-colors duration-150 ${
                        uiZoom === step
                          ? 'border-[#e8482c]/50 bg-[#e8482c]/15 text-[#f3efe6]'
                          : 'border-[#f3efe6]/[0.08] bg-[#1b1917] text-[#a8a095] hover:text-[#f3efe6]'
                      }`}
                    >
                      {step}%
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid gap-5 border-t border-[#f3efe6]/[0.08] pt-5 sm:grid-cols-2">
                <div>
                  <p className="text-[14.5px] font-medium text-[#f3efe6]">Background Grain</p>
                  <p className="mb-2.5 text-[12.5px] text-[#a8a095]">
                    Anodized surface micro-texture overlay.
                  </p>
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

                <div>
                  <p className="text-[14.5px] font-medium text-[#f3efe6]">Default Shelf View</p>
                  <p className="mb-2.5 text-[12.5px] text-[#a8a095]">
                    Initial layout when opening Shelf → Collection.
                  </p>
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

              <div className="grid gap-5 border-t border-[#f3efe6]/[0.08] pt-5 sm:grid-cols-2">
                <div>
                  <p className="text-[14.5px] font-medium text-[#f3efe6]">Cover Card Size</p>
                  <p className="mb-2.5 text-[12.5px] text-[#a8a095]">
                    Grid density across Shelf, Artist, and Dig views.
                  </p>
                  <SegmentedControl<CardSize>
                    size="sm"
                    value={cardSize}
                    onChange={setCardSize}
                    options={[
                      { value: 'compact', label: 'Compact' },
                      { value: 'comfortable', label: 'Comfortable' },
                      { value: 'large', label: 'Large' },
                    ]}
                  />
                </div>

                <div className="flex items-start justify-between gap-3 rounded-xl border border-[#f3efe6]/[0.08] bg-[#1b1917] p-4">
                  <div>
                    <p className="text-[14px] font-medium text-[#f3efe6]">Reduce Motion</p>
                    <p className="mt-0.5 text-[12.5px] text-[#a8a095]">
                      Disables view fades, card lifts, and spring detents.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={reduceMotion}
                    onChange={(e) => setReduceMotion(e.target.checked)}
                    className="mt-1 h-4 w-4 accent-[#e8482c]"
                  />
                </div>
              </div>

              <div className="flex items-start justify-between gap-3 rounded-xl border border-[#f3efe6]/[0.08] bg-[#1b1917] p-4">
                <div>
                  <p className="text-[14px] font-medium text-[#f3efe6]">
                    Start Crate silently in System Tray when Windows starts
                  </p>
                  <p className="mt-0.5 text-[12.5px] text-[#a8a095]">
                    Boots Crate with --minimized so Caddy, mobile sync, and Soulseek stay ready in the background.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={launchAtStartup}
                  disabled={startupMut.isPending}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setLaunchAtStartup(next);
                    startupMut.mutate(next);
                  }}
                  className="mt-1 h-4 w-4 accent-[#e8482c]"
                />
              </div>
            </div>
          )}

          {settingsTab === 'soulseek' && (
            <div className="space-y-5">
              <div className="rounded-xl border border-[#f3efe6]/[0.08] bg-[#1b1917] p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <Server className="h-4.5 w-4.5 text-[#e8482c]" />
                    <div>
                      <div className="flex items-center gap-2">
                        <HardwareLed tone={ledTone} />
                        <p className="text-[14.5px] font-medium text-[#f3efe6]">
                          Soulseek Daemon (slskd)
                        </p>
                      </div>
                      <p className="mt-0.5 font-mono-spec text-[12px] text-[#a8a095]">
                        {!slskd?.installed
                          ? 'SLSKD.EXE NOT FOUND'
                          : slskd.paused_by_user
                            ? 'PAUSED (SAFE TO OPEN NICOTINE+)'
                            : slskd.logged_in
                              ? `CONNECTED · PORT ${slskd.listen_port}`
                              : slskd.running
                                ? 'RUNNING (WAITING FOR LOGIN)'
                                : 'STOPPED'}
                      </p>
                      <p
                        className={`mt-0.5 font-mono-spec text-[12px] ${
                          !slskd?.upnp_enabled
                            ? 'text-[#6e675e]'
                            : slskd.upnp_mapped
                              ? 'text-[#5ea87a]'
                              : slskd.upnp_error
                                ? 'text-[#d98a36]'
                                : 'text-[#a8a095]'
                        }`}
                      >
                        {!slskd?.upnp_enabled
                          ? 'UPNP DISABLED'
                          : slskd.upnp_mapped
                            ? `UPNP PORT ${slskd.listen_port} MAPPED`
                            : slskd.upnp_error
                              ? `UPNP FAILED: ${slskd.upnp_error}`
                              : 'UPNP MAPPING PENDING…'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => pauseMut.mutate()}
                    disabled={pauseMut.isPending}
                    className={`crate-press inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 font-mono-spec text-[12px] uppercase ${
                      slskd?.paused_by_user
                        ? 'bg-[#5ea87a] text-[#0e0d0c] hover:brightness-110'
                        : 'border border-[#f3efe6]/[0.08] bg-[#151412] text-[#f3efe6] hover:bg-[#24211e]'
                    }`}
                  >
                    {slskd?.paused_by_user ? (
                      <>
                        <Play className="h-3.5 w-3.5" /> Resume Engine
                      </>
                    ) : (
                      <>
                        <Pause className="h-3.5 w-3.5" /> Pause for Nicotine+
                      </>
                    )}
                  </button>
                </div>
                {slskd?.error && <p className="mt-2.5 text-[12.5px] text-[#e8482c]">{slskd.error}</p>}
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block font-mono-spec text-[12px] uppercase text-[#a8a095]">
                  Soulseek Username
                  <input
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-[#f3efe6]/[0.08] bg-[#0e0d0c] px-3 py-2 text-[14px] normal-case text-[#f3efe6] focus:border-[#e8482c]/50 focus:outline-none"
                  />
                </label>
                <label className="block font-mono-spec text-[12px] uppercase text-[#a8a095]">
                  Soulseek Password {settings?.has_soulseek_password ? '(SAVED)' : ''}
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={settings?.has_soulseek_password ? '••••••••' : 'Enter password'}
                    className="mt-1.5 w-full rounded-xl border border-[#f3efe6]/[0.08] bg-[#0e0d0c] px-3 py-2 text-[14px] normal-case text-[#f3efe6] focus:border-[#e8482c]/50 focus:outline-none"
                  />
                </label>
                <label className="block font-mono-spec text-[12px] uppercase text-[#a8a095]">
                  Listen Port (TCP Forwarded)
                  <input
                    type="number"
                    value={listenPort}
                    onChange={(e) => setListenPort(Number(e.target.value))}
                    className="mt-1.5 w-full rounded-xl border border-[#f3efe6]/[0.08] bg-[#0e0d0c] px-3 py-2 font-mono-spec text-[14px] text-[#f3efe6] focus:border-[#e8482c]/50 focus:outline-none"
                  />
                </label>
              </div>

              <div className="space-y-2.5 text-[13.5px] text-[#f3efe6]">
                <label className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={upnp}
                    onChange={(e) => setUpnp(e.target.checked)}
                    className="h-4 w-4 accent-[#e8482c]"
                  />
                  Enable UPnP automatic port forwarding
                </label>
                <label className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={preferHires}
                    onChange={(e) => setPreferHires(e.target.checked)}
                    className="h-4 w-4 accent-[#e8482c]"
                  />
                  Prefer verified 24-bit Hi-Res masters when confirmed by swarm
                </label>
                <label className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={allowLossy}
                    onChange={(e) => setAllowLossy(e.target.checked)}
                    className="h-4 w-4 accent-[#e8482c]"
                  />
                  Allow 320k/lossy fallback only when zero lossless exists
                </label>
                <label className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={manualSource}
                    onChange={(e) => setManualSource(e.target.checked)}
                    className="h-4 w-4 accent-[#e8482c]"
                  />
                  Ask me which peer to download (Pick Source instead of auto-picking fastest peer)
                </label>
                <label className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={fetchLyricsOnImport}
                    onChange={(e) => setFetchLyricsOnImport(e.target.checked)}
                    className="h-4 w-4 accent-[#e8482c]"
                  />
                  Auto-fetch synced .lrc lyrics via LRCLIB on import (never overwrites existing .lrc / .elrc)
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#f3efe6]/[0.08] bg-[#1b1917] p-3.5">
                <div>
                  <p className="font-mono-spec text-[12px] uppercase text-[#f3efe6]">
                    Forensics Policy (~19.8 kHz Cutoff)
                  </p>
                  <p className="mt-0.5 text-[12px] text-[#a8a095]">
                    {forensicsMode === 'smart'
                      ? 'Smart: Auto-import verified FLACs with ~19.8 kHz roll-off (MD5 valid or swarm consensus); still blocks 128k fakes & padded 24-bit.'
                      : 'Strict: Pause ~19.8 kHz cutoffs as Suspect for manual 1-click review.'}
                  </p>
                </div>
                <SegmentedControl<'smart' | 'strict'>
                  size="sm"
                  value={forensicsMode}
                  onChange={setForensicsMode}
                  options={[
                    { value: 'smart', label: 'Smart (Recommended)' },
                    { value: 'strict', label: 'Strict' },
                  ]}
                />
              </div>

              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => saveMut.mutate()}
                  disabled={saveMut.isPending}
                  className="crate-press inline-flex items-center gap-2 rounded-xl bg-[#e8482c] px-4 py-2 font-mono-spec text-[12px] font-medium uppercase text-[#f3efe6] hover:bg-[#d63b20] disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" />
                  {saveMut.isPending ? 'Saving…' : 'Save & Apply'}
                </button>
                {savedNotice && (
                  <span className="inline-flex items-center gap-1 font-mono-spec text-[12px] text-[#5ea87a]">
                    <Check className="h-3.5 w-3.5" /> Settings saved
                  </span>
                )}
              </div>
            </div>
          )}

          {settingsTab === 'remote' && (
            <div className="space-y-5">
              <div className="flex items-start justify-between gap-4 rounded-xl border border-[#f3efe6]/[0.08] bg-[#1b1917] p-4">
                <div className="flex items-start gap-3">
                  <Smartphone className="mt-0.5 h-5 w-5 shrink-0 text-[#e8482c]" />
                  <div>
                    <p className="text-[14.5px] font-medium text-[#f3efe6]">
                      Remote Companion Access (Caddy + Android APK)
                    </p>
                    <p className="mt-0.5 text-[12.5px] text-[#a8a095]">
                      Loopback requests on this PC bypass auth automatically. Any request arriving via Caddy requires the pairing token below.
                    </p>
                  </div>
                </div>
                <label className="flex shrink-0 items-center gap-2 font-mono-spec text-[12px] uppercase text-[#f3efe6]">
                  <input
                    type="checkbox"
                    checked={remoteAccessEnabled}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setRemoteAccessEnabled(next);
                      remoteSaveMut.mutate({ remote_access_enabled: next });
                    }}
                    className="h-4 w-4 accent-[#e8482c]"
                  />
                  Enabled
                </label>
              </div>

              <div className="rounded-xl border border-[#f3efe6]/[0.08] bg-[#1b1917] p-4">
                <label className="block font-mono-spec text-[12px] uppercase text-[#a8a095]">
                  Caddy Public URL
                  <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                    <input
                      value={remotePublicUrl}
                      onChange={(e) => setRemotePublicUrl(e.target.value)}
                      placeholder="https://crate.yourdomain.com"
                      className="min-w-0 flex-1 rounded-xl border border-[#f3efe6]/[0.08] bg-[#0e0d0c] px-3.5 py-2 text-[14px] normal-case text-[#f3efe6] placeholder:text-[#6e675e] focus:border-[#e8482c]/50 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => remoteSaveMut.mutate({ remote_public_url: remotePublicUrl })}
                      disabled={remoteSaveMut.isPending}
                      className="crate-press inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#e8482c] px-4 py-2 font-mono-spec text-[12px] font-medium uppercase text-[#f3efe6] hover:bg-[#d63b20] disabled:opacity-50"
                    >
                      <Save className="h-3.5 w-3.5" />
                      {remoteSaveMut.isPending ? 'Saving…' : 'Save URL'}
                    </button>
                  </div>
                </label>
                {remoteSavedNotice && (
                  <p className="mt-2 inline-flex items-center gap-1 font-mono-spec text-[12px] text-[#5ea87a]">
                    <Check className="h-3.5 w-3.5" /> Remote URL updated &amp; CORS refreshed
                  </p>
                )}
              </div>

              <div className="grid gap-4 sm:grid-cols-[240px_minmax(0,1fr)]">
                <div className="flex flex-col items-center justify-center rounded-xl border border-[#f3efe6]/[0.08] bg-[#1b1917] p-4">
                  {qrSvg ? (
                    <div
                      className="overflow-hidden rounded-xl bg-[#f3efe6] p-2 shadow-inner [&>svg]:h-48 [&>svg]:w-48"
                      dangerouslySetInnerHTML={{ __html: qrSvg }}
                    />
                  ) : (
                    <div className="flex h-48 w-48 items-center justify-center rounded-xl bg-[#0e0d0c] text-center font-mono-spec text-[12px] text-[#6e675e]">
                      Loading pairing QR…
                    </div>
                  )}
                  <p className="mt-2.5 text-center font-mono-spec text-[11.5px] uppercase text-[#a8a095]">
                    Scan in Crate Android
                  </p>
                  {!effectiveRemoteUrl && (
                    <p className="mt-1 text-center text-[11.5px] text-[#d98a36]">
                      Set your Caddy HTTPS URL above before scanning away from home.
                    </p>
                  )}
                </div>

                <div className="space-y-3 rounded-xl border border-[#f3efe6]/[0.08] bg-[#1b1917] p-4">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-mono-spec text-[12px] uppercase text-[#a8a095]">
                        <KeyRound className="h-3.5 w-3.5 text-[#d4a853]" /> Access Token
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setShowToken((v) => !v)}
                          className="crate-press rounded-lg border border-[#f3efe6]/[0.08] bg-[#151412] px-2 py-1 font-mono-spec text-[11px] uppercase text-[#a8a095] hover:text-[#f3efe6]"
                        >
                          {showToken ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => pairing?.token && copyText('token', pairing.token)}
                          disabled={!pairing?.token}
                          className="crate-press inline-flex items-center gap-1 rounded-lg border border-[#f3efe6]/[0.08] bg-[#151412] px-2.5 py-1 font-mono-spec text-[11px] uppercase text-[#f3efe6] hover:bg-[#24211e]"
                        >
                          {copiedKey === 'token' ? (
                            <Check className="h-3 w-3 text-[#5ea87a]" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                          {copiedKey === 'token' ? 'Copied' : 'Copy'}
                        </button>
                      </div>
                    </div>
                    <p className="mt-1.5 truncate rounded-lg border border-[#f3efe6]/[0.08] bg-[#0e0d0c] px-3 py-2 font-mono-spec text-[12.5px] text-[#f3efe6]">
                      {pairing?.token
                        ? showToken
                          ? pairing.token
                          : `${pairing.token.slice(0, 6)}••••••••••••••••••••${pairing.token.slice(-4)}`
                        : '—'}
                    </p>
                  </div>

                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono-spec text-[12px] uppercase text-[#a8a095]">
                        Pairing Payload (JSON)
                      </span>
                      <button
                        type="button"
                        onClick={() => pairingPayload && copyText('code', pairingPayload)}
                        disabled={!pairingPayload}
                        className="crate-press inline-flex items-center gap-1 rounded-lg border border-[#f3efe6]/[0.08] bg-[#151412] px-2.5 py-1 font-mono-spec text-[11px] uppercase text-[#f3efe6] hover:bg-[#24211e]"
                      >
                        {copiedKey === 'code' ? (
                          <Check className="h-3 w-3 text-[#5ea87a]" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                        {copiedKey === 'code' ? 'Copied' : 'Copy Pairing Code'}
                      </button>
                    </div>
                    <p className="mt-1.5 truncate rounded-lg border border-[#f3efe6]/[0.08] bg-[#0e0d0c] px-3 py-2 font-mono-spec text-[12px] text-[#a8a095]">
                      {pairingPayload || 'Loading…'}
                    </p>
                  </div>

                  <div className="flex items-center justify-between gap-2 border-t border-[#f3efe6]/[0.08] pt-3">
                    <p className="text-[12px] text-[#6e675e]">
                      Rotating the token immediately disconnects existing paired phones.
                    </p>
                    <button
                      type="button"
                      onClick={() => regenTokenMut.mutate()}
                      disabled={regenTokenMut.isPending}
                      className="crate-press shrink-0 rounded-xl border border-[#e8482c]/40 bg-[#e8482c]/10 px-3 py-1.5 font-mono-spec text-[11.5px] uppercase text-[#e8482c] hover:bg-[#e8482c]/20"
                    >
                      {regenTokenMut.isPending ? 'Rotating…' : 'Regenerate Token'}
                    </button>
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-[#f3efe6]/[0.08] bg-[#1b1917] p-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-[14.5px] font-medium text-[#f3efe6]">Caddyfile Reverse Proxy</p>
                    <p className="text-[12.5px] text-[#a8a095]">
                      Caddy v2 automatically proxies WebSockets (/ws) and sets X-Forwarded-For for auth enforcement.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyText('caddy', caddySnippet)}
                    className="crate-press inline-flex items-center gap-1.5 rounded-lg border border-[#f3efe6]/[0.08] bg-[#151412] px-3 py-1.5 font-mono-spec text-[12px] uppercase text-[#f3efe6] hover:bg-[#24211e]"
                  >
                    {copiedKey === 'caddy' ? (
                      <Check className="h-3.5 w-3.5 text-[#5ea87a]" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    {copiedKey === 'caddy' ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <pre className="mt-3 overflow-x-auto rounded-xl border border-[#f3efe6]/[0.08] bg-[#0e0d0c] p-3.5 font-mono-spec text-[12.5px] text-[#f3efe6]">
                  {caddySnippet}
                </pre>
              </div>
            </div>
          )}

          {settingsTab === 'archive' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#f3efe6]/[0.08] bg-[#1b1917] p-4">
                <div>
                  <p className="font-mono-spec text-[12px] uppercase text-[#6e675e]">
                    Indexed Music Folder (Read-Only Scan)
                  </p>
                  <p className="mt-1 font-mono-spec text-[13.5px] text-[#f3efe6]">
                    {settings?.library_path ?? 'Music'}
                  </p>
                  <p className="mt-0.5 text-[12.5px] text-[#a8a095]">
                    Existing folders and tags are never modified or renamed during scans.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => scanMut.mutate()}
                  disabled={scanMut.isPending}
                  className="crate-press inline-flex items-center gap-1.5 rounded-xl border border-[#f3efe6]/[0.08] bg-[#151412] px-3.5 py-2 font-mono-spec text-[12px] uppercase text-[#f3efe6] hover:bg-[#24211e]"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${scanMut.isPending ? 'animate-spin text-[#e8482c]' : ''}`} />
                  Rescan Disk
                </button>
              </div>

              {(settings?.excluded_share_dirs.length || settings?.local_only_folders.length) ? (
                <div className="rounded-xl border border-[#f3efe6]/[0.08] bg-[#1b1917] p-4 space-y-3">
                  {settings.excluded_share_dirs.length > 0 && (
                    <div>
                      <p className="font-mono-spec text-[12px] uppercase text-[#6e675e]">
                        Excluded from Soulseek Share
                      </p>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {settings.excluded_share_dirs.map((d) => (
                          <span
                            key={d}
                            className="rounded-md border border-[#f3efe6]/[0.08] bg-[#151412] px-2.5 py-0.5 font-mono-spec text-[12px] text-[#a8a095]"
                          >
                            {d}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                  {settings.local_only_folders.length > 0 && (
                    <div>
                      <p className="font-mono-spec text-[12px] uppercase text-[#6e675e]">
                        Default Ignored Folders
                      </p>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {settings.local_only_folders.map((d) => (
                          <span
                            key={d}
                            className="rounded-md border border-[#f3efe6]/[0.08] bg-[#151412] px-2.5 py-0.5 font-mono-spec text-[12px] text-[#a8a095]"
                          >
                            {d}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ) : null}

              <div className="rounded-xl border border-[#f3efe6]/[0.08] bg-[#1b1917] p-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <p className="text-[14.5px] font-medium text-[#f3efe6]">
                      Caddy Reverse Proxy (Mobile &amp; LAN Access)
                    </p>
                    <p className="text-[12.5px] text-[#a8a095]">
                      Expose Crate cleanly behind Caddy alongside Noctis.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => copyText('caddy', caddySnippet)}
                    className="crate-press inline-flex items-center gap-1.5 rounded-lg border border-[#f3efe6]/[0.08] bg-[#151412] px-3 py-1.5 font-mono-spec text-[12px] uppercase text-[#f3efe6] hover:bg-[#24211e]"
                  >
                    {copiedKey === 'caddy' ? (
                      <Check className="h-3.5 w-3.5 text-[#5ea87a]" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                    {copiedKey === 'caddy' ? 'Copied' : 'Copy'}
                  </button>
                </div>
                <pre className="mt-3 overflow-x-auto rounded-xl border border-[#f3efe6]/[0.08] bg-[#0e0d0c] p-3.5 font-mono-spec text-[12.5px] text-[#f3efe6]">
                  {caddySnippet}
                </pre>
              </div>
            </div>
          )}

          {settingsTab === 'updates' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#f3efe6]/[0.08] bg-[#1b1917] p-4">
                <div>
                  <p className="font-mono-spec text-[11.5px] uppercase text-[#6e675e]">
                    Crate Desktop · {GITHUB_REPO}
                  </p>
                  <p className="mt-0.5 text-[18px] font-semibold tracking-[-0.02em] text-[#f3efe6]">
                    Version v{updateInfo?.current_version ?? APP_VERSION}
                  </p>
                  <p className="mt-0.5 text-[12.5px] text-[#a8a095]">
                    {updateInfo?.available && updateInfo.version
                      ? `New release v${updateInfo.version} is ready to install.`
                      : updateStage === 'up_to_date'
                        ? 'You are running the latest signed GitHub release.'
                        : 'Signed updates are delivered directly via GitHub Releases.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void checkUpdate()}
                  disabled={updateChecking || updateStage === 'downloading' || updateStage === 'installing'}
                  className="crate-press inline-flex items-center gap-1.5 rounded-xl border border-[#f3efe6]/[0.08] bg-[#151412] px-3.5 py-2 font-mono-spec text-[12px] uppercase text-[#f3efe6] hover:bg-[#24211e] disabled:opacity-50"
                >
                  {updateChecking ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[#e8482c]" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5" />
                  )}
                  Check for Updates
                </button>
              </div>

              {updateInfo?.available && updateInfo.version && (
                <div className="space-y-3 rounded-xl border border-[#d4a853]/35 bg-[#1b1917] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-mono-spec text-[12px] font-medium uppercase text-[#d4a853]">
                        Update Available · v{updateInfo.version}
                      </p>
                      {updateInfo.pub_date && (
                        <p className="font-mono-spec text-[11px] text-[#6e675e]">
                          Published {updateInfo.pub_date}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => void installUpdate()}
                      disabled={updateStage === 'downloading' || updateStage === 'installing'}
                      className="crate-press inline-flex items-center gap-1.5 rounded-xl bg-[#e8482c] px-4 py-2 font-mono-spec text-[12px] font-medium uppercase text-[#f3efe6] hover:bg-[#d63b20] disabled:opacity-50"
                    >
                      {updateStage === 'downloading' || updateStage === 'installing' ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <ArrowDownToLine className="h-3.5 w-3.5" />
                      )}
                      {updateStage === 'downloading'
                        ? `Downloading ${Math.round(updatePercent)}%`
                        : updateStage === 'installing'
                          ? 'Installing & Restarting…'
                          : 'Install & Restart'}
                    </button>
                  </div>

                  {(updateStage === 'downloading' || updateStage === 'installing') && (
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#0e0d0c]">
                      <div
                        className="h-full rounded-full bg-[#e8482c] transition-all duration-150"
                        style={{ width: `${Math.max(5, Math.round(updatePercent))}%` }}
                      />
                    </div>
                  )}

                  {updateInfo.notes && (
                    <pre className="max-h-48 overflow-y-auto whitespace-pre-wrap rounded-xl border border-[#f3efe6]/[0.08] bg-[#0e0d0c] p-3 text-[12.5px] text-[#a8a095]">
                      {updateInfo.notes}
                    </pre>
                  )}
                </div>
              )}

              {updateError && (
                <p className="rounded-xl border border-[#e8482c]/30 bg-[#e8482c]/10 px-3.5 py-2.5 text-[12.5px] text-[#e8482c]">
                  {updateError}
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
