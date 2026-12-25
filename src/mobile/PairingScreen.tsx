import { useEffect, useRef, useState } from 'react';
import { Camera as CapCamera, CameraResultType, CameraSource } from '@capacitor/camera';
import jsQR from 'jsqr';
import { testRemoteConnection } from '../api/client';
import { normalizeBaseUrl, useConnectionStore } from '../state/connection';
import { Button, Card, Icon, IconButton, Input } from '../ui';

function parsePairingPayload(raw: string): { url?: string; token?: string } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = JSON.parse(trimmed) as { url?: unknown; token?: unknown };
    if (parsed && (typeof parsed.url === 'string' || typeof parsed.token === 'string')) {
      return {
        url: typeof parsed.url === 'string' ? parsed.url.trim() : undefined,
        token: typeof parsed.token === 'string' ? parsed.token.trim() : undefined,
      };
    }
  } catch {
    if (/^https?:\/\//i.test(trimmed)) {
      return { url: trimmed };
    }
  }
  return null;
}

async function decodeQrFromImageDataUrl(dataUrl: string): Promise<string | null> {
  return new Promise((resolve) => {
    const img = new window.Image();
    img.onload = () => {
      const maxDim = 1024;
      const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) return resolve(null);
      ctx.drawImage(img, 0, 0, w, h);
      const imageData = ctx.getImageData(0, 0, w, h);
      const code = jsQR(imageData.data, w, h);
      resolve(code?.data ?? null);
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

export function PairingScreen({
  onCancel,
  isModal = false,
}: {
  onCancel?: () => void;
  isModal?: boolean;
}) {
  const { serverBaseUrl, authToken, setConnection, setPcStatus } = useConnectionStore();

  const [urlInput, setUrlInput] = useState(serverBaseUrl || '');
  const [tokenInput, setTokenInput] = useState(authToken || '');
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const [liveScanOpen, setLiveScanOpen] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const stopCamera = () => {
    if (streamRef.current) {
      for (const t of streamRef.current.getTracks()) t.stop();
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraReady(false);
    setLiveScanOpen(false);
  };

  useEffect(() => {
    if (!liveScanOpen) return;
    let alive = true;
    let rafId = 0;
    const canvas = document.createElement('canvas');

    const start = async () => {
      setCameraReady(false);
      setScanError(null);
      if (!navigator.mediaDevices?.getUserMedia) {
        setScanError('Live camera unavailable — use Photo Scan instead.');
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        if (!alive) {
          for (const t of stream.getTracks()) t.stop();
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }

        const tick = () => {
          if (!alive) return;
          const v = videoRef.current;
          if (v && v.readyState >= 2 && v.videoWidth > 0 && v.videoHeight > 0) {
            setCameraReady(true);
            const w = Math.min(720, v.videoWidth);
            const h = Math.round((v.videoHeight / v.videoWidth) * w);
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            if (ctx) {
              ctx.drawImage(v, 0, 0, w, h);
              const imgData = ctx.getImageData(0, 0, w, h);
              const qr = jsQR(imgData.data, w, h);
              if (qr?.data) {
                const parsed = parsePairingPayload(qr.data);
                if (parsed) {
                  if (parsed.url) setUrlInput(parsed.url);
                  if (parsed.token) setTokenInput(parsed.token);
                  setStatusMsg({ tone: 'ok', text: 'QR code scanned — tap Connect.' });
                  stopCamera();
                  return;
                }
              }
            }
          }
          rafId = window.requestAnimationFrame(tick);
        };
        rafId = window.requestAnimationFrame(tick);
      } catch {
        setScanError('Camera permission denied or unavailable — use Photo Scan or paste below.');
      }
    };

    void start();

    return () => {
      alive = false;
      if (rafId) window.cancelAnimationFrame(rafId);
      if (streamRef.current) {
        for (const t of streamRef.current.getTracks()) t.stop();
        streamRef.current = null;
      }
    };
  }, [liveScanOpen]);

  const handlePhotoScan = async () => {
    setScanError(null);
    try {
      const photo = await CapCamera.getPhoto({
        quality: 85,
        allowEditing: false,
        resultType: CameraResultType.DataUrl,
        source: CameraSource.Camera,
      });
      if (!photo.dataUrl) return;
      const decoded = await decodeQrFromImageDataUrl(photo.dataUrl);
      if (!decoded) {
        setScanError('No QR code detected in photo. Try clearer lighting or paste JSON.');
        return;
      }
      const parsed = parsePairingPayload(decoded);
      if (!parsed) {
        setScanError('Scanned QR is not a Crate pairing code.');
        return;
      }
      if (parsed.url) setUrlInput(parsed.url);
      if (parsed.token) setTokenInput(parsed.token);
      setStatusMsg({ tone: 'ok', text: 'QR code decoded — ready to connect.' });
    } catch {
      // user cancelled camera
    }
  };

  const applyPastedInput = (val: string) => {
    const parsed = parsePairingPayload(val);
    if (parsed && parsed.url && parsed.token) {
      setUrlInput(parsed.url);
      setTokenInput(parsed.token);
      setStatusMsg({ tone: 'ok', text: 'Pairing JSON detected and filled.' });
      return;
    }
    setUrlInput(val);
  };

  const handleTest = async () => {
    setTesting(true);
    setStatusMsg(null);
    const res = await testRemoteConnection(urlInput, tokenInput);
    setTesting(false);
    if (res.ok) {
      setStatusMsg({
        tone: 'ok',
        text: `Connected to Crate ${res.version ? `v${res.version}` : ''} on PC`,
      });
    } else {
      setStatusMsg({ tone: 'err', text: res.error ?? 'Connection failed' });
    }
  };

  const handleSave = async (requireOnline: boolean) => {
    const normalized = normalizeBaseUrl(urlInput);
    if (!normalized) {
      setStatusMsg({ tone: 'err', text: 'Enter your Caddy URL (e.g. https://crate.domain.com)' });
      return;
    }
    setSaving(true);
    if (requireOnline) {
      const res = await testRemoteConnection(normalized, tokenInput);
      if (!res.ok) {
        setSaving(false);
        setStatusMsg({
          tone: 'err',
          text: `${res.error ?? 'PC offline'} — you can still tap "Save Offline Mode" below.`,
        });
        return;
      }
      await setConnection(normalized, tokenInput);
      setPcStatus('online', res.version ?? null);
    } else {
      await setConnection(normalized, tokenInput);
      setPcStatus('offline');
    }
    setSaving(false);
    onCancel?.();
  };

  const content = (
    <div
      className={
        isModal
          ? 'space-y-4'
          : 'flex min-h-full flex-col justify-between px-4 py-6'
      }
    >
      <div className="mx-auto w-full max-w-md space-y-6">
        {!isModal && (
          <div className="flex items-center gap-3.5 pt-2">
            <img
              src="/app-icons/icon1.png"
              alt="Crate"
              className="h-12 w-12 rounded-[14px] object-cover"
            />
            <div>
              <h1 className="pd-display-md text-[var(--pd-ink-1)]">Pair Crate Companion</h1>
              <p className="pd-caption text-[var(--pd-ink-2)]">Caddy Remote Link · Android</p>
            </div>
          </div>
        )}

        <Card radius="xl" padding="md" className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Icon name="qr_code_scanner" size={22} className="text-[var(--pd-accent)]" />
              <p className="pd-body-md font-medium text-[var(--pd-ink-1)]">Scan Desktop QR Code</p>
            </div>
            <span className="pd-caption text-[var(--pd-ink-3)]">Settings → Phone</span>
          </div>

          {liveScanOpen ? (
            <div
              style={{
                borderRadius: 'var(--r-md)',
                border: '1px solid var(--pd-hairline-strong)',
              }}
              className="relative overflow-hidden bg-[var(--pd-surface-0)]"
            >
              <video
                ref={videoRef}
                playsInline
                muted
                controls={false}
                disablePictureInPicture
                onPlaying={() => {
                  const v = videoRef.current;
                  if (v && v.videoWidth > 0 && v.videoHeight > 0) {
                    setCameraReady(true);
                  }
                }}
                onLoadedData={() => {
                  const v = videoRef.current;
                  if (v && v.videoWidth > 0 && v.videoHeight > 0) {
                    setCameraReady(true);
                  }
                }}
                className={
                  cameraReady
                    ? 'aspect-square w-full object-cover opacity-100 transition-opacity duration-200'
                    : 'aspect-square w-full object-cover opacity-0'
                }
              />
              {!cameraReady && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 bg-[var(--pd-surface-1)] px-6 text-center">
                  <div
                    style={{
                      borderRadius: 'var(--r-pill)',
                      backgroundColor: 'var(--pd-surface-2)',
                    }}
                    className="flex h-12 w-12 items-center justify-center text-[var(--pd-ink-2)]"
                  >
                    <Icon name={scanError ? 'videocam_off' : 'photo_camera'} size={24} />
                  </div>
                  <p className="pd-body-sm font-medium text-[var(--pd-ink-1)]">
                    {scanError ? 'Camera unavailable' : 'Starting camera...'}
                  </p>
                  <p className="pd-caption text-[var(--pd-ink-2)]">
                    {scanError
                      ? 'Use Photo Scan or paste your pairing details below.'
                      : 'Allow camera access to scan'}
                  </p>
                </div>
              )}
              {cameraReady && (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                  <div
                    style={{
                      borderRadius: 'var(--r-lg)',
                      border: '2px solid var(--pd-accent)',
                    }}
                    className="h-48 w-48 shadow-[0_0_0_9999px_rgba(9,9,11,0.55)]"
                  />
                </div>
              )}
              <IconButton
                icon="close"
                size="lg"
                variant="secondary"
                pill
                onClick={stopCamera}
                label="Stop scanner"
                className="absolute right-3 top-3"
              />
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2.5">
              <Button
                variant="primary"
                size="lg"
                icon="photo_camera"
                fullWidth
                onClick={() => setLiveScanOpen(true)}
              >
                Live Scan
              </Button>
              <Button
                variant="secondary"
                size="lg"
                icon="image"
                fullWidth
                onClick={() => void handlePhotoScan()}
              >
                Photo Scan
              </Button>
            </div>
          )}

          {scanError && <p className="pd-caption text-[var(--pd-warn)]">{scanError}</p>}
        </Card>

        <Card radius="xl" padding="md" className="space-y-4">
          <label className="block space-y-1.5">
            <span className="pd-caption text-[var(--pd-ink-2)]">
              Caddy HTTPS URL (or paste Pairing JSON)
            </span>
            <Input
              size="lg"
              value={urlInput}
              onChange={(e) => applyPastedInput(e.target.value)}
              placeholder="https://crate.yourdomain.com"
              autoCapitalize="none"
              autoCorrect="off"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="pd-caption inline-flex items-center gap-1.5 text-[var(--pd-ink-2)]">
              <Icon name="key" size={16} /> Remote Access Token
            </span>
            <Input
              size="lg"
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
              placeholder="32-char token from Crate desktop"
              autoCapitalize="none"
              autoCorrect="off"
            />
          </label>

          {statusMsg && (
            <div
              style={{
                borderRadius: 'var(--r-md)',
                backgroundColor:
                  statusMsg.tone === 'ok'
                    ? 'color-mix(in srgb, var(--pd-ok) 12%, transparent)'
                    : 'color-mix(in srgb, var(--pd-err) 12%, transparent)',
                color: statusMsg.tone === 'ok' ? 'var(--pd-ok)' : 'var(--pd-err)',
              }}
              className="pd-body-sm px-3.5 py-2.5"
            >
              {statusMsg.text}
            </div>
          )}

          <div className="grid grid-cols-2 gap-2.5 pt-1">
            <Button
              variant="secondary"
              size="lg"
              icon="wifi"
              loading={testing}
              disabled={saving}
              fullWidth
              onClick={() => void handleTest()}
            >
              Test Link
            </Button>
            <Button
              variant="primary"
              size="lg"
              icon="check"
              loading={saving}
              disabled={testing}
              fullWidth
              onClick={() => void handleSave(true)}
            >
              Connect
            </Button>
          </div>

          <Button
            variant="ghost"
            size="lg"
            fullWidth
            disabled={saving || !urlInput.trim()}
            onClick={() => void handleSave(false)}
          >
            Save &amp; Use Offline Queue While PC Sleeps
          </Button>
        </Card>
      </div>

      {!isModal && (
        <p className="pd-caption pt-6 text-center text-[var(--pd-ink-3)]">
          Direct LAN &amp; Caddy HTTPS Supported · Keys Stay On Device
        </p>
      )}
    </div>
  );

  if (isModal) return content;

  return (
    <div
      style={{
        paddingTop: 'var(--p1a-safe-top)',
        paddingBottom: 'var(--p1a-safe-bottom)',
      }}
      className="h-[100dvh] w-full overflow-y-auto overflow-x-hidden bg-[var(--pd-surface-0)] text-[var(--pd-ink-1)]"
    >
      {content}
    </div>
  );
}
