import { useEffect, useRef, useState } from 'react';
import { Camera as CapCamera, CameraResultType, CameraSource } from '@capacitor/camera';
import jsQR from 'jsqr';
import {
  Camera,
  Check,
  CircleNotch as Loader2,
  Image as ImageIcon,
  Key as KeyRound,
  QrCode,
  WifiHigh as Wifi,
  X,
} from '@phosphor-icons/react';
import { testRemoteConnection } from '../api/client';
import { CrateMarkIcon } from '../components/icons/CrateIcons';
import { normalizeBaseUrl, useConnectionStore } from '../state/connection';
import { hapticError, hapticSuccess, hapticTap } from './mobileNative';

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
    // Allow raw URL fallback if user scans a plain URL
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
  const [scanError, setScanError] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const stopCamera = () => {
    if (streamRef.current) {
      for (const t of streamRef.current.getTracks()) t.stop();
      streamRef.current = null;
    }
    setLiveScanOpen(false);
  };

  useEffect(() => {
    if (!liveScanOpen) return;
    let alive = true;
    let rafId = 0;
    const canvas = document.createElement('canvas');

    const start = async () => {
      setScanError(null);
      if (!navigator.mediaDevices?.getUserMedia) {
        setScanError('Live camera unavailable — use Scan Photo instead.');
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
                  hapticSuccess();
                  if (parsed.url) setUrlInput(parsed.url);
                  if (parsed.token) setTokenInput(parsed.token);
                  setStatusMsg({ tone: 'ok', text: 'QR code scanned — tap Test & Connect.' });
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
    hapticTap();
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
        hapticError();
        setScanError('No QR code detected in photo. Try clearer lighting or paste JSON.');
        return;
      }
      const parsed = parsePairingPayload(decoded);
      if (!parsed) {
        hapticError();
        setScanError('Scanned QR is not a Crate pairing code.');
        return;
      }
      hapticSuccess();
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
    hapticTap();
    setTesting(true);
    setStatusMsg(null);
    const res = await testRemoteConnection(urlInput, tokenInput);
    setTesting(false);
    if (res.ok) {
      hapticSuccess();
      setStatusMsg({
        tone: 'ok',
        text: `Connected to Crate ${res.version ? `v${res.version}` : ''} on PC`,
      });
    } else {
      hapticError();
      setStatusMsg({ tone: 'err', text: res.error ?? 'Connection failed' });
    }
  };

  const handleSave = async (requireOnline: boolean) => {
    const normalized = normalizeBaseUrl(urlInput);
    if (!normalized) {
      hapticError();
      setStatusMsg({ tone: 'err', text: 'Enter your Caddy URL (e.g. https://crate.domain.com)' });
      return;
    }
    setSaving(true);
    if (requireOnline) {
      const res = await testRemoteConnection(normalized, tokenInput);
      if (!res.ok) {
        setSaving(false);
        hapticError();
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
    hapticSuccess();
    setSaving(false);
    onCancel?.();
  };

  return (
    <div
      className={
        isModal
          ? 'space-y-4'
          : 'flex min-h-[100dvh] flex-col justify-between bg-canvas px-5 py-6 text-ink safe-top safe-bottom'
      }
    >
      <div className="mx-auto w-full max-w-md space-y-5">
        {!isModal && (
          <div className="flex items-center justify-between pt-2">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-hairline bg-rail">
                <CrateMarkIcon className="h-6 w-6" />
              </div>
              <div>
                <h1 className="text-[22px] font-semibold tracking-[-0.025em] text-ink">
                  Pair Crate Companion
                </h1>
                <p className="text-[11.5px] uppercase text-ink-2 font-medium">
                  CADDY REMOTE LINK · ANDROID
                </p>
              </div>
            </div>
          </div>
        )}

        <div className="rounded-2xl border border-hairline bg-rail p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <QrCode className="h-4.5 w-4.5 text-accent" />
              <p className="text-[14px] font-medium text-ink">Scan Desktop QR Code</p>
            </div>
            <span className="text-[11px] uppercase text-muted font-medium">
              SETTINGS → PHONE &amp; REMOTE
            </span>
          </div>

          {liveScanOpen ? (
            <div className="relative overflow-hidden rounded-xl border border-hairline-strong bg-canvas">
              <video
                ref={videoRef}
                playsInline
                muted
                className="aspect-square w-full object-cover"
              />
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="h-48 w-48 rounded-2xl border-2 border-accent shadow-[0_0_0_9999px_rgba(14,13,12,0.55)]" />
              </div>
              <button
                type="button"
                onClick={stopCamera}
                className="crate-press absolute right-3 top-3 flex h-9 w-9 items-center justify-center rounded-full bg-black/80 text-white"
                aria-label="Stop scanner"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  hapticTap();
                  setLiveScanOpen(true);
                }}
                className="crate-press flex items-center justify-center gap-2 rounded-xl bg-accent px-3 py-3 text-[12px] font-medium text-accent-ink"
              >
                <Camera className="h-4 w-4" /> Live Scan
              </button>
              <button
                type="button"
                onClick={handlePhotoScan}
                className="crate-press flex items-center justify-center gap-2 rounded-xl border border-hairline bg-desk px-3 py-3 text-[12px] text-ink"
              >
                <ImageIcon className="h-4 w-4 text-brass" /> Photo Scan
              </button>
            </div>
          )}

          {scanError && <p className="text-[12.5px] text-amber">{scanError}</p>}
        </div>

        <div className="rounded-2xl border border-hairline bg-rail p-4 space-y-3.5">
          <label className="block text-[11.5px] uppercase text-ink-2">
            Caddy HTTPS URL (or paste Pairing JSON)
            <input
              value={urlInput}
              onChange={(e) => applyPastedInput(e.target.value)}
              placeholder="https://crate.yourdomain.com"
              autoCapitalize="none"
              autoCorrect="off"
              className="mt-1.5 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-3 text-[14px] normal-case text-ink placeholder:text-muted focus:border-accent/60 focus:outline-none"
            />
          </label>

          <label className="block text-[11.5px] uppercase text-ink-2">
            <span className="inline-flex items-center gap-1.5">
              <KeyRound className="h-3.5 w-3.5 text-brass" /> Remote Access Token
            </span>
            <input
              value={tokenInput}
              onChange={(e) => setTokenInput(e.target.value)}
              placeholder="32-char token from Crate desktop"
              autoCapitalize="none"
              autoCorrect="off"
              className="mt-1.5 w-full rounded-xl border border-hairline bg-canvas px-3.5 py-3 font-mono-spec text-[13px] normal-case text-ink placeholder:text-muted focus:border-accent/60 focus:outline-none"
            />
          </label>

          {statusMsg && (
            <div
              className={`rounded-xl border px-3.5 py-2.5 text-[13px] ${
                statusMsg.tone === 'ok'
                  ? 'border-sage/35 bg-sage/10 text-sage'
                  : 'border-accent/35 bg-accent/10 text-accent'
              }`}
            >
              {statusMsg.text}
            </div>
          )}

          <div className="grid grid-cols-2 gap-2.5 pt-1">
            <button
              type="button"
              onClick={handleTest}
              disabled={testing || saving}
              className="crate-press flex items-center justify-center gap-1.5 rounded-xl border border-hairline bg-desk px-3 py-3 text-[12px] text-ink disabled:opacity-50"
            >
              {testing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wifi className="h-4 w-4" />}
              Test Link
            </button>
            <button
              type="button"
              onClick={() => void handleSave(true)}
              disabled={saving || testing}
              className="crate-press flex items-center justify-center gap-1.5 rounded-xl bg-accent px-3 py-3 text-[12px] font-medium text-accent-ink disabled:opacity-50"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
              Connect
            </button>
          </div>

          <button
            type="button"
            onClick={() => void handleSave(false)}
            disabled={saving || !urlInput.trim()}
            className="crate-press w-full rounded-xl border border-hairline bg-canvas py-2.5 text-[11.5px] text-ink-2 disabled:opacity-40"
          >
            Save &amp; Use Offline Queue While PC Sleeps
          </button>
        </div>
      </div>

      {!isModal && (
        <p className="pt-4 text-center text-[11px] uppercase text-muted font-medium">
          Direct LAN &amp; Caddy HTTPS Supported · Keys Stay On Device
        </p>
      )}
    </div>
  );
}
