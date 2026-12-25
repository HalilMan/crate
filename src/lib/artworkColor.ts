import { useEffect, useState } from 'react';

const colorCache = new Map<string, string>();

/** Convert an `"r, g, b"` triplet from `useAmbientArtworkColor` to `#RRGGBB`. */
export function rgbTripletToHex(rgb: string | null): string | null {
  if (!rgb) return null;
  const parts = rgb.split(',').map((p) => Number.parseInt(p.trim(), 10));
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null;
  const toHex = (n: number) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, '0');
  return `#${toHex(parts[0])}${toHex(parts[1])}${toHex(parts[2])}`.toUpperCase();
}

/**
 * Builds a borderless ambient gradient for Home Highlights cards from an extracted
 * `"r, g, b"` cover triplet, with calm contrast-clamped dark/light fallbacks.
 */
export function buildHighlightCardGradient(
  rgb: string | null,
  isLight: boolean,
  fallbackToneVar: string,
): string {
  if (rgb) {
    if (isLight) {
      return `linear-gradient(145deg, color-mix(in srgb, rgb(${rgb}) 24%, var(--pd-surface-2)) 0%, color-mix(in srgb, rgb(${rgb}) 8%, var(--pd-surface-2)) 100%)`;
    }
    return `linear-gradient(145deg, color-mix(in srgb, rgb(${rgb}) 48%, #131318) 0%, color-mix(in srgb, rgb(${rgb}) 16%, #111115) 100%)`;
  }
  if (isLight) {
    return `linear-gradient(145deg, color-mix(in srgb, ${fallbackToneVar} 16%, var(--pd-surface-2)) 0%, color-mix(in srgb, ${fallbackToneVar} 5%, var(--pd-surface-2)) 100%)`;
  }
  return `linear-gradient(145deg, color-mix(in srgb, ${fallbackToneVar} 34%, #16161c) 0%, #121216 100%)`;
}

/**
 * Extracts a muted, warm-hi-fi dominant accent "r, g, b" from cover art via a tiny offscreen canvas.
 * Falls back safely to null when cross-origin or unsupported.
 */
export function useAmbientArtworkColor(src?: string | null): string | null {
  const [rgb, setRgb] = useState<string | null>(() => (src ? (colorCache.get(src) ?? null) : null));

  useEffect(() => {
    if (!src) {
      setRgb(null);
      return;
    }
    const cached = colorCache.get(src);
    if (cached) {
      setRgb(cached);
      return;
    }

    let cancelled = false;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';

    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        const size = 24;
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, size, size);
        const data = ctx.getImageData(0, 0, size, size).data;

        let rSum = 0;
        let gSum = 0;
        let bSum = 0;
        let weightSum = 0;

        for (let i = 0; i < data.length; i += 4) {
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          const a = data[i + 3];
          if (a < 128) continue;

          const max = Math.max(r, g, b);
          const min = Math.min(r, g, b);
          const luma = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
          // Ignore near-pure black/white and boost rich midtones slightly
          if (luma < 0.08 || luma > 0.92) continue;
          const chroma = (max - min) / 255;
          const w = 0.35 + chroma * 1.65;
          rSum += r * w;
          gSum += g * w;
          bSum += b * w;
          weightSum += w;
        }

        if (weightSum <= 0) return;

        let avgR = rSum / weightSum;
        let avgG = gSum / weightSum;
        let avgB = bSum / weightSum;

        // Clamp luminance/saturation to keep the Braun × Vinyl wash tasteful, never neon
        const mean = (avgR + avgG + avgB) / 3;
        const satCap = 0.78;
        avgR = mean + (avgR - mean) * satCap;
        avgG = mean + (avgG - mean) * satCap;
        avgB = mean + (avgB - mean) * satCap;

        const out = `${Math.round(Math.max(48, Math.min(220, avgR)))}, ${Math.round(
          Math.max(44, Math.min(212, avgG)),
        )}, ${Math.round(Math.max(40, Math.min(205, avgB)))}`;

        colorCache.set(src, out);
        if (!cancelled) setRgb(out);
      } catch {
        // Cross-origin image tainted canvas; silently keep fallback
      }
    };

    img.onerror = () => {
      // keep fallback
    };

    img.src = src;
    return () => {
      cancelled = true;
    };
  }, [src]);

  return rgb;
}
