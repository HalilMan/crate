import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Check, DeviceMobile, Folder, HardDrives, X } from '@phosphor-icons/react';
import { api } from '../api/client';
import { useUiPrefsStore } from '../state/uiPrefs';
import { CrateMarkIcon } from './icons/CrateIcons';
import { TOUR_SEEN_KEY } from './QuickTourOverlay';
import { SegmentedControl } from './SegmentedControl';

const WIZARD_DISMISS_KEY = 'crate.wizard.dismissed.v1';

export function FirstRunWizardModal() {
  const qc = useQueryClient();
  const openSettings = useUiPrefsStore((s) => s.openSettings);
  const startTour = useUiPrefsStore((s) => s.startTour);
  const { data: settings } = useQuery({
    queryKey: ['settings'],
    queryFn: api.getSettings,
  });

  const [dismissed, setDismissed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(WIZARD_DISMISS_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [libraryPath, setLibraryPath] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [forensicsMode, setForensicsMode] = useState<'smart' | 'strict'>('smart');
  const [fetchLyrics, setFetchLyrics] = useState(true);
  const [remoteUrl, setRemoteUrl] = useState('');

  useEffect(() => {
    if (!settings) return;
    if (!libraryPath) setLibraryPath(settings.library_path);
    if (!username) setUsername(settings.soulseek_username);
    setForensicsMode(settings.forensics_mode ?? 'smart');
    setFetchLyrics(settings.fetch_lyrics_on_import ?? true);
    if (!remoteUrl && settings.remote_public_url) setRemoteUrl(settings.remote_public_url);
  }, [settings, libraryPath, username, remoteUrl]);

  const finishMut = useMutation({
    mutationFn: () =>
      api.updateSettings({
        library_path: libraryPath.trim() || undefined,
        soulseek_username: username.trim(),
        ...(password ? { soulseek_password: password } : {}),
        forensics_mode: forensicsMode,
        fetch_lyrics_on_import: fetchLyrics,
        remote_public_url: remoteUrl.trim(),
      }),
    onSuccess: () => {
      try {
        localStorage.setItem(WIZARD_DISMISS_KEY, '1');
      } catch {
        // ignore
      }
      setDismissed(true);
      qc.invalidateQueries({ queryKey: ['settings'] });
      qc.invalidateQueries({ queryKey: ['slskd'] });
      qc.invalidateQueries({ queryKey: ['library'] });
      try {
        if (!remoteUrl.trim() && !localStorage.getItem(TOUR_SEEN_KEY)) {
          window.setTimeout(() => startTour(0), 250);
        }
      } catch {
        // ignore
      }
    },
  });

  const dismiss = () => {
    try {
      localStorage.setItem(WIZARD_DISMISS_KEY, '1');
    } catch {
      // ignore
    }
    setDismissed(true);
    try {
      if (!localStorage.getItem(TOUR_SEEN_KEY)) {
        window.setTimeout(() => startTour(0), 250);
      }
    } catch {
      // ignore
    }
  };

  if (!settings || dismissed || settings.soulseek_username.trim().length > 0) {
    return null;
  }

  return (
    <div className="crate-backdrop-in fixed inset-0 z-[85] flex items-center justify-center overflow-hidden bg-black/80 p-4 backdrop-blur-sm">
      <div className="crate-modal-in flex max-h-full min-h-0 w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-hairline-strong bg-rail shadow-2xl">
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-hairline px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-hairline bg-desk">
              <CrateMarkIcon className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-[17px] font-semibold tracking-[-0.02em] text-ink">
                Welcome to Crate
              </h2>
              <p className="text-[11.5px] uppercase text-ink-2 font-medium">
                STEP {step} OF 3 · FIRST-RUN BENCH SETUP
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={dismiss}
            className="rounded-lg p-1.5 text-ink-2 hover:bg-hover hover:text-ink"
            title="Skip setup"
          >
            <X size={18} weight="regular" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-6 space-y-5">
          {step === 1 && (
            <div className="space-y-4">
              <div className="flex items-center gap-2.5 text-ink">
                <Folder size={18} weight="regular" className="text-brass" />
                <p className="text-[15px] font-medium">1. Choose Your Music Library Folder</p>
              </div>
              <p className="text-[13px] text-ink-2">
                Crate scans this folder read-only to index albums, track audio quality, and file new verified downloads into clean Artist / Album subfolders.
              </p>
              <input
                value={libraryPath}
                onChange={(e) => setLibraryPath(e.target.value)}
                placeholder="C:\Users\you\Music"
                className="w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2.5 font-mono-spec text-[13px] text-ink focus:border-accent/50 focus:outline-none"
              />
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <div className="flex items-center gap-2.5 text-ink">
                <HardDrives size={18} weight="regular" className="text-accent" />
                <p className="text-[15px] font-medium">2. Soulseek Account &amp; Mastering Policy</p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block text-[11.5px] uppercase text-ink-2">
                  Soulseek Username
                  <input
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="your_slsk_user"
                    className="mt-1.5 w-full rounded-xl border border-hairline bg-canvas px-3 py-2 text-[13.5px] normal-case text-ink focus:border-accent/50 focus:outline-none"
                  />
                </label>
                <label className="block text-[11.5px] uppercase text-ink-2">
                  Soulseek Password
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="mt-1.5 w-full rounded-xl border border-hairline bg-canvas px-3 py-2 text-[13.5px] normal-case text-ink focus:border-accent/50 focus:outline-none"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-hairline bg-desk p-3.5">
                <div>
                  <p className="text-[13.5px] font-medium text-ink">DSP Forensics Policy</p>
                  <p className="text-[12px] text-ink-2">
                    Smart auto-accepts verified 19.8 kHz FLAC masters; Strict pauses for manual review.
                  </p>
                </div>
                <SegmentedControl<'smart' | 'strict'>
                  size="sm"
                  value={forensicsMode}
                  onChange={setForensicsMode}
                  options={[
                    { value: 'smart', label: 'Smart' },
                    { value: 'strict', label: 'Strict' },
                  ]}
                />
              </div>

              <label className="flex items-center gap-2.5 text-[13px] text-ink">
                <input
                  type="checkbox"
                  checked={fetchLyrics}
                  onChange={(e) => setFetchLyrics(e.target.checked)}
                  className="h-4 w-4 accent-accent"
                />
                Auto-fetch synced .lrc lyrics via LRCLIB when importing tracks
              </label>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-4">
              <div className="flex items-center gap-2.5 text-ink">
                <DeviceMobile size={18} weight="regular" className="text-sage" />
                <p className="text-[15px] font-medium">3. Phone Companion via Caddy (Optional)</p>
              </div>
              <p className="text-[13px] text-ink-2">
                Enter your public Caddy URL if you want to control Crate from the Android APK away from home. You can also configure this and scan the pairing QR anytime in Settings → Phone &amp; Remote.
              </p>
              <input
                value={remoteUrl}
                onChange={(e) => setRemoteUrl(e.target.value)}
                placeholder="https://crate.yourdomain.com (leave empty to skip)"
                className="w-full rounded-xl border border-hairline bg-canvas px-3.5 py-2.5 text-[13.5px] text-ink focus:border-accent/50 focus:outline-none"
              />
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center justify-between border-t border-hairline px-6 py-4">
          <button
            type="button"
            onClick={dismiss}
            className=" text-[12px] text-muted hover:text-ink-2"
          >
            Skip for now
          </button>
          <div className="flex items-center gap-2">
            {step > 1 && (
              <button
                type="button"
                onClick={() => setStep((s) => (s === 3 ? 2 : 1))}
                className="crate-press inline-flex h-[34px] items-center rounded-[6px] border border-hairline bg-desk px-3.5 text-[13px] font-medium text-ink hover:border-hairline-strong hover:bg-hover"
              >
                Back
              </button>
            )}
            {step < 3 ? (
              <button
                type="button"
                onClick={() => setStep((s) => (s === 1 ? 2 : 3))}
                className="crate-press inline-flex h-[34px] items-center gap-1.5 rounded-[6px] bg-accent px-4 text-[13px] font-medium text-accent-ink hover:bg-accent/90"
              >
                Next <ArrowRight size={15} weight="regular" />
              </button>
            ) : (
              <button
                type="button"
                disabled={finishMut.isPending}
                onClick={() => {
                  finishMut.mutate();
                  if (remoteUrl.trim()) {
                    window.setTimeout(() => openSettings('remote'), 300);
                  }
                }}
                className="crate-press inline-flex h-[34px] items-center gap-1.5 rounded-[6px] bg-sage px-4 text-[13px] font-medium text-canvas hover:bg-sage/90"
              >
                <Check size={15} weight="regular" />
                {finishMut.isPending ? 'Saving…' : 'Finish Setup'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
