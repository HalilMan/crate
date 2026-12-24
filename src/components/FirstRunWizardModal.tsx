import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/client';
import { useUiPrefsStore } from '../state/uiPrefs';
import { Button, Card, Icon, Input, Modal, Segmented, ToggleRow } from '../ui';
import { TOUR_SEEN_KEY } from './QuickTourOverlay';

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
  const [showRemoteUrl, setShowRemoteUrl] = useState(false);

  const pickFolderMut = useMutation({
    mutationFn: api.pickLibraryFolder,
    onSuccess: (res) => {
      if (res.path) setLibraryPath(res.path);
    },
  });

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

  const open = Boolean(settings && !dismissed && settings.soulseek_username.trim().length === 0);

  return (
    <Modal
      open={open}
      onClose={dismiss}
      title="Welcome to Crate"
      subtitle={`Step ${step} of 3 · First-run setup`}
      maxWidth="md"
      footer={
        <div className="flex w-full items-center justify-between gap-2">
          <Button size="md" variant="ghost" onClick={dismiss}>
            Skip for now
          </Button>
          <div className="flex items-center gap-2">
            {step > 1 && (
              <Button
                size="md"
                variant="secondary"
                onClick={() => setStep((s) => (s === 3 ? 2 : 1))}
              >
                Back
              </Button>
            )}
            {step < 3 ? (
              <Button
                size="md"
                variant="primary"
                iconRight="arrow_forward"
                onClick={() => setStep((s) => (s === 1 ? 2 : 3))}
              >
                Next
              </Button>
            ) : (
              <Button
                size="md"
                variant="primary"
                icon="check"
                loading={finishMut.isPending}
                onClick={() => {
                  finishMut.mutate();
                  if (remoteUrl.trim()) {
                    window.setTimeout(() => openSettings('remote'), 300);
                  }
                }}
              >
                Finish Setup
              </Button>
            )}
          </div>
        </div>
      }
    >
      <div key={step} className="pd-view-enter space-y-5">
        {step === 1 && (
          <div className="space-y-4">
            <div className="flex items-center gap-2.5 text-[var(--pd-ink-1)]">
              <Icon name="folder_open" size={20} className="text-[var(--pd-accent)]" />
              <p className="pd-body-md font-semibold">1. Choose Your Music Library Folder</p>
            </div>
            <p className="pd-body-sm text-[var(--pd-ink-2)]">
              Crate scans this folder read-only to index albums, track audio quality, and file new verified downloads into clean Artist / Album subfolders.
            </p>
            <div className="flex items-center gap-2">
              <Input
                size="md"
                value={libraryPath}
                onChange={(e) => setLibraryPath(e.target.value)}
                placeholder="C:\Users\you\Music"
                className="min-w-0 flex-1 font-mono text-[13px]"
              />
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
          </div>
        )}

        {step === 2 && (
          <div className="space-y-4">
            <div className="flex items-center gap-2.5 text-[var(--pd-ink-1)]">
              <Icon name="dns" size={20} className="text-[var(--pd-accent)]" />
              <p className="pd-body-md font-semibold">2. Soulseek Account &amp; Mastering Policy</p>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <p className="pd-caption mb-1.5 text-[var(--pd-ink-2)]">Soulseek Username</p>
                <Input
                  size="md"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="your_slsk_user"
                />
              </div>
              <div>
                <p className="pd-caption mb-1.5 text-[var(--pd-ink-2)]">Soulseek Password</p>
                <Input
                  size="md"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                />
              </div>
            </div>

            <Card radius="lg" padding="md" surface="surface-1">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="pd-body-sm font-semibold text-[var(--pd-ink-1)]">
                    DSP Forensics Policy
                  </p>
                  <p className="pd-caption text-[var(--pd-ink-2)]">
                    Smart auto-accepts verified 19.8 kHz FLAC masters; Strict pauses for review.
                  </p>
                </div>
                <Segmented<'smart' | 'strict'>
                  size="sm"
                  value={forensicsMode}
                  onChange={setForensicsMode}
                  options={[
                    { value: 'smart', label: 'Smart' },
                    { value: 'strict', label: 'Strict' },
                  ]}
                />
              </div>
            </Card>

            <ToggleRow
              title="Auto-fetch synced .lrc lyrics"
              description="Save synchronized lyrics via LRCLIB when importing new tracks."
              checked={fetchLyrics}
              onChange={setFetchLyrics}
            />
          </div>
        )}

        {step === 3 && (
          <div className="space-y-4">
            <div className="flex items-center gap-2.5 text-[var(--pd-ink-1)]">
              <Icon name="smartphone" size={20} className="text-[var(--pd-ok)]" />
              <p className="pd-body-md font-semibold">3. Ready to Dig</p>
            </div>
            <p className="pd-body-sm text-[var(--pd-ink-2)]">
              Your library and Soulseek settings are ready. You can pair the Android companion app anytime later in Settings → Phone &amp; Remote.
            </p>
            <Card radius="lg" padding="none" surface="surface-1" className="overflow-hidden">
              <button
                type="button"
                aria-expanded={showRemoteUrl || remoteUrl.trim().length > 0}
                onClick={() => setShowRemoteUrl((v) => !v)}
                className="flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-[var(--pd-surface-2)]"
              >
                <div className="min-w-0">
                  <p className="pd-body-sm font-semibold text-[var(--pd-ink-1)]">
                    Configure Caddy URL now (Optional)
                  </p>
                  <p className="pd-caption text-[var(--pd-ink-3)]">
                    Only needed if you want remote Android access away from home.
                  </p>
                </div>
                <Icon
                  name="expand_more"
                  size={20}
                  className={`shrink-0 text-[var(--pd-ink-2)] transition-transform duration-200 ${
                    showRemoteUrl || remoteUrl.trim().length > 0 ? 'rotate-180' : 'rotate-0'
                  }`}
                />
              </button>
              <div
                style={{
                  transition: 'grid-template-rows var(--pd-dur-decel) var(--pd-ease-decel)',
                }}
                className={`grid ${
                  showRemoteUrl || remoteUrl.trim().length > 0
                    ? 'grid-rows-[1fr]'
                    : 'grid-rows-[0fr]'
                }`}
              >
                <div className="overflow-hidden">
                  <div
                    style={{ borderTop: '1px solid var(--pd-hairline)' }}
                    className="px-4 py-3"
                  >
                    <Input
                      size="md"
                      value={remoteUrl}
                      onChange={(e) => setRemoteUrl(e.target.value)}
                      placeholder="https://crate.yourdomain.com (leave empty to skip)"
                    />
                  </div>
                </div>
              </div>
            </Card>
          </div>
        )}
      </div>
    </Modal>
  );
}
