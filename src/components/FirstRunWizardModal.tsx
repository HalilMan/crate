import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Check, Folder, Server, Smartphone, X } from 'lucide-react';
import { api } from '../api/client';
import { useUiPrefsStore } from '../state/uiPrefs';
import { CrateMarkIcon } from './icons/CrateIcons';
import { SegmentedControl } from './SegmentedControl';

const WIZARD_DISMISS_KEY = 'crate.wizard.dismissed.v1';

export function FirstRunWizardModal() {
  const qc = useQueryClient();
  const openSettings = useUiPrefsStore((s) => s.openSettings);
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
    },
  });

  const dismiss = () => {
    try {
      localStorage.setItem(WIZARD_DISMISS_KEY, '1');
    } catch {
      // ignore
    }
    setDismissed(true);
  };

  if (!settings || dismissed || settings.soulseek_username.trim().length > 0) {
    return null;
  }

  return (
    <div className="crate-backdrop-in fixed inset-0 z-[85] flex items-center justify-center overflow-hidden bg-black/80 p-4 backdrop-blur-sm">
      <div className="crate-modal-in flex max-h-full min-h-0 w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-[#f3efe6]/[0.12] bg-[#151412] shadow-2xl">
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[#f3efe6]/[0.08] px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#f3efe6]/[0.10] bg-[#1b1917]">
              <CrateMarkIcon className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-[17px] font-semibold tracking-[-0.02em] text-[#f3efe6]">
                Welcome to Crate
              </h2>
              <p className="font-mono-spec text-[11.5px] uppercase text-[#a8a095]">
                STEP {step} OF 3 · FIRST-RUN BENCH SETUP
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={dismiss}
            className="rounded-lg p-1.5 text-[#a8a095] hover:bg-[#24211e] hover:text-[#f3efe6]"
            title="Skip setup"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto p-6 space-y-5">
          {step === 1 && (
            <div className="space-y-4">
              <div className="flex items-center gap-2.5 text-[#f3efe6]">
                <Folder className="h-4.5 w-4.5 text-[#d4a853]" />
                <p className="text-[15px] font-medium">1. Choose Your Music Library Folder</p>
              </div>
              <p className="text-[13px] text-[#a8a095]">
                Crate scans this folder read-only to index albums, track audio quality, and file new verified downloads into clean Artist / Album subfolders.
              </p>
              <input
                value={libraryPath}
                onChange={(e) => setLibraryPath(e.target.value)}
                placeholder="C:\Users\you\Music"
                className="w-full rounded-xl border border-[#f3efe6]/[0.10] bg-[#0e0d0c] px-3.5 py-2.5 font-mono-spec text-[13px] text-[#f3efe6] focus:border-[#e8482c]/50 focus:outline-none"
              />
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <div className="flex items-center gap-2.5 text-[#f3efe6]">
                <Server className="h-4.5 w-4.5 text-[#e8482c]" />
                <p className="text-[15px] font-medium">2. Soulseek Account &amp; Mastering Policy</p>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="block font-mono-spec text-[11.5px] uppercase text-[#a8a095]">
                  Soulseek Username
                  <input
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="your_slsk_user"
                    className="mt-1.5 w-full rounded-xl border border-[#f3efe6]/[0.10] bg-[#0e0d0c] px-3 py-2 text-[13.5px] normal-case text-[#f3efe6] focus:border-[#e8482c]/50 focus:outline-none"
                  />
                </label>
                <label className="block font-mono-spec text-[11.5px] uppercase text-[#a8a095]">
                  Soulseek Password
                  <input
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="mt-1.5 w-full rounded-xl border border-[#f3efe6]/[0.10] bg-[#0e0d0c] px-3 py-2 text-[13.5px] normal-case text-[#f3efe6] focus:border-[#e8482c]/50 focus:outline-none"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#f3efe6]/[0.08] bg-[#1b1917] p-3.5">
                <div>
                  <p className="text-[13.5px] font-medium text-[#f3efe6]">DSP Forensics Policy</p>
                  <p className="text-[12px] text-[#a8a095]">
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

              <label className="flex items-center gap-2.5 text-[13px] text-[#f3efe6]">
                <input
                  type="checkbox"
                  checked={fetchLyrics}
                  onChange={(e) => setFetchLyrics(e.target.checked)}
                  className="h-4 w-4 accent-[#e8482c]"
                />
                Auto-fetch synced .lrc lyrics via LRCLIB when importing tracks
              </label>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-4">
              <div className="flex items-center gap-2.5 text-[#f3efe6]">
                <Smartphone className="h-4.5 w-4.5 text-[#5ea87a]" />
                <p className="text-[15px] font-medium">3. Phone Companion via Caddy (Optional)</p>
              </div>
              <p className="text-[13px] text-[#a8a095]">
                Enter your public Caddy URL if you want to control Crate from the Android APK away from home. You can also configure this and scan the pairing QR anytime in Settings → Phone &amp; Remote.
              </p>
              <input
                value={remoteUrl}
                onChange={(e) => setRemoteUrl(e.target.value)}
                placeholder="https://crate.yourdomain.com (leave empty to skip)"
                className="w-full rounded-xl border border-[#f3efe6]/[0.10] bg-[#0e0d0c] px-3.5 py-2.5 text-[13.5px] text-[#f3efe6] focus:border-[#e8482c]/50 focus:outline-none"
              />
            </div>
          )}
        </div>

        <div className="flex shrink-0 items-center justify-between border-t border-[#f3efe6]/[0.08] px-6 py-4">
          <button
            type="button"
            onClick={dismiss}
            className="font-mono-spec text-[12px] uppercase text-[#6e675e] hover:text-[#a8a095]"
          >
            Skip for now
          </button>
          <div className="flex items-center gap-2">
            {step > 1 && (
              <button
                type="button"
                onClick={() => setStep((s) => (s === 3 ? 2 : 1))}
                className="crate-press rounded-xl border border-[#f3efe6]/[0.08] bg-[#1b1917] px-3.5 py-2 font-mono-spec text-[12px] uppercase text-[#f3efe6]"
              >
                Back
              </button>
            )}
            {step < 3 ? (
              <button
                type="button"
                onClick={() => setStep((s) => (s === 1 ? 2 : 3))}
                className="crate-press inline-flex items-center gap-1.5 rounded-xl bg-[#e8482c] px-4 py-2 font-mono-spec text-[12px] font-medium uppercase text-[#f3efe6]"
              >
                Next <ArrowRight className="h-3.5 w-3.5" />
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
                className="crate-press inline-flex items-center gap-1.5 rounded-xl bg-[#5ea87a] px-4 py-2 font-mono-spec text-[12px] font-medium uppercase text-[#0e0d0c]"
              >
                <Check className="h-3.5 w-3.5" />
                {finishMut.isPending ? 'Saving…' : 'Finish Setup'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
