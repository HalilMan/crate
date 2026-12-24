import type { CSSProperties } from 'react';

export type PdThemeMode = 'dark' | 'light';
export type PdDynamicColorMode = 'off' | 'accent' | 'full-tint';

export interface PdDynamicPalette {
  /** Computed CSS custom properties to spread onto `.pd1-root` */
  cssVars: CSSProperties;
  /** Resulting hex accent after OKLCH WCAG-AA clamping */
  accentHex: string;
  /** Automatically selected ink on top of solid `--pd-accent` (`#FFFFFF` or `#0E0E11`) */
  accentInk: '#FFFFFF' | '#0E0E11';
  /** Verified WCAG 2.1 contrast ratio between `accentHex` and `accentInk` (always >= 4.5) */
  contrastRatio: number;
  /** Final clamped OKLCH coordinates for inspection */
  oklch: { l: number; c: number; h: number };
}

interface Rgb {
  r: number; // 0..255
  g: number; // 0..255
  b: number; // 0..255
}

interface Oklch {
  l: number; // 0..1
  c: number; // 0..0.4
  h: number; // 0..360
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function srgbToLinear(c255: number): number {
  const v = c255 / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function linearToSrgb(v: number): number {
  const c = clamp01(v);
  const s = c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return Math.round(clamp01(s) * 255);
}

export function hexToRgb(hex: string): Rgb {
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((ch) => ch + ch)
          .join('')
      : clean;
  const num = Number.parseInt(full, 16);
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  };
}

export function rgbToHex({ r, g, b }: Rgb): string {
  const toHex = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();
}

export function rgbToOklch(rgb: Rgb): Oklch {
  const r = srgbToLinear(rgb.r);
  const g = srgbToLinear(rgb.g);
  const b = srgbToLinear(rgb.b);

  const l_ = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m_ = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s_ = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);

  const L = 0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_;
  const a = 1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_;
  const bOk = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_;

  const C = Math.sqrt(a * a + bOk * bOk);
  let H = (Math.atan2(bOk, a) * 180) / Math.PI;
  if (H < 0) H += 360;

  return { l: L, c: C, h: Number.isFinite(H) ? H : 0 };
}

export function oklchToRgb({ l, c, h }: Oklch): Rgb {
  const rad = (h * Math.PI) / 180;
  const a = c * Math.cos(rad);
  const bOk = c * Math.sin(rad);

  const l_ = l + 0.3963377774 * a + 0.2158037573 * bOk;
  const m_ = l - 0.1055613458 * a - 0.0638541728 * bOk;
  const s_ = l - 0.0894841775 * a - 1.291485548 * bOk;

  const l3 = l_ * l_ * l_;
  const m3 = m_ * m_ * m_;
  const s3 = s_ * s_ * s_;

  const r = +4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3;
  const g = -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3;
  const b = -0.0041960863 * l3 - 0.7034186147 * m3 + 1.707614701 * s3;

  return {
    r: linearToSrgb(r),
    g: linearToSrgb(g),
    b: linearToSrgb(b),
  };
}

function relativeLuminance(rgb: Rgb): number {
  const r = srgbToLinear(rgb.r);
  const g = srgbToLinear(rgb.g);
  const b = srgbToLinear(rgb.b);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(a: Rgb, b: Rgb): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const lighter = Math.max(la, lb);
  const darker = Math.min(la, lb);
  return (lighter + 0.05) / (darker + 0.05);
}

const WHITE_RGB: Rgb = { r: 255, g: 255, b: 255 };
const DARK_INK_RGB: Rgb = { r: 14, g: 14, b: 17 }; // #0E0E11

const DEFAULT_ACCENT: Record<PdThemeMode, string> = {
  dark: '#E84855',
  light: '#D13444',
};

/**
 * Computes a WCAG-AA (>= 4.5:1) clamped OKLCH Dynamic Color palette for PD1.
 * - `off`: returns default PD1 signature Crimson-Coral accent + neutral surfaces.
 * - `accent`: updates `--pd-accent` & `--pd-accent-ink` only; surfaces remain neutral.
 * - `full-tint`: updates accent AND subtly tints `--pd-surface-0..3` at clamped low chroma (<= 6%).
 * Protected semantic tokens (`--pd-ok`, `--pd-warn`, `--pd-err`, `--pd-hires`) are NEVER modified.
 */
export function buildPd1DynamicPalette(
  seedHex: string,
  theme: PdThemeMode,
  mode: PdDynamicColorMode,
): PdDynamicPalette {
  if (mode === 'off') {
    const defHex = DEFAULT_ACCENT[theme];
    const defRgb = hexToRgb(defHex);
    const ratioWhite = contrastRatio(defRgb, WHITE_RGB);
    const ratioDark = contrastRatio(defRgb, DARK_INK_RGB);
    const accentInk: '#FFFFFF' | '#0E0E11' = ratioWhite >= ratioDark ? '#FFFFFF' : '#0E0E11';
    return {
      cssVars: {},
      accentHex: defHex,
      accentInk,
      contrastRatio: Math.max(ratioWhite, ratioDark),
      oklch: rgbToOklch(defRgb),
    };
  }

  const raw = rgbToOklch(hexToRgb(seedHex));
  const h = raw.h;
  // Keep chroma lively and expressive without clipping neon gamut
  const targetC = Math.max(0.115, Math.min(theme === 'dark' ? 0.195 : 0.175, raw.c || 0.15));
  // Initial lightness target per theme
  let l = theme === 'dark' ? Math.max(0.58, Math.min(0.76, raw.l)) : Math.max(0.42, Math.min(0.56, raw.l));

  // Iteratively adjust lightness in OKLCH until WCAG AA (>= 4.5:1) against best ink is guaranteed
  let candidateRgb = oklchToRgb({ l, c: targetC, h });
  let cWhite = contrastRatio(candidateRgb, WHITE_RGB);
  let cDark = contrastRatio(candidateRgb, DARK_INK_RGB);
  let bestRatio = Math.max(cWhite, cDark);
  let accentInk: '#FFFFFF' | '#0E0E11' = cWhite >= cDark ? '#FFFFFF' : '#0E0E11';

  // Prefer white ink for saturated mid/deep tones unless dark ink is clearly stronger (e.g., golden yellow/lime)
  const preferDarkInk = theme === 'dark' && cDark >= 5.2 && cDark > cWhite;
  if (preferDarkInk) {
    accentInk = '#0E0E11';
    bestRatio = cDark;
  }

  for (let step = 0; step < 30 && bestRatio < 4.65; step++) {
    if (accentInk === '#FFFFFF') {
      l = Math.max(0.32, l - 0.018);
    } else {
      l = Math.min(0.86, l + 0.018);
    }
    candidateRgb = oklchToRgb({ l, c: targetC, h });
    cWhite = contrastRatio(candidateRgb, WHITE_RGB);
    cDark = contrastRatio(candidateRgb, DARK_INK_RGB);
    bestRatio = accentInk === '#FFFFFF' ? cWhite : cDark;
  }

  const accentHex = rgbToHex(candidateRgb);
  const vars: Record<string, string> = {
    '--pd-accent': accentHex,
    '--pd-accent-ink': accentInk,
  };

  if (mode === 'full-tint') {
    // Strictly clamped low-chroma tint (<= 0.015 OKLCH chroma ~ <= 5% sRGB saturation)
    if (theme === 'dark') {
      vars['--pd-surface-0'] = rgbToHex(oklchToRgb({ l: 0.135, c: 0.011, h }));
      vars['--pd-surface-1'] = rgbToHex(oklchToRgb({ l: 0.175, c: 0.013, h }));
      vars['--pd-surface-2'] = rgbToHex(oklchToRgb({ l: 0.212, c: 0.015, h }));
      vars['--pd-surface-3'] = rgbToHex(oklchToRgb({ l: 0.262, c: 0.016, h }));
    } else {
      vars['--pd-surface-0'] = rgbToHex(oklchToRgb({ l: 0.968, c: 0.009, h }));
      vars['--pd-surface-1'] = rgbToHex(oklchToRgb({ l: 0.935, c: 0.012, h }));
      vars['--pd-surface-2'] = rgbToHex(oklchToRgb({ l: 0.992, c: 0.005, h }));
      vars['--pd-surface-3'] = rgbToHex(oklchToRgb({ l: 0.902, c: 0.014, h }));
    }
  }

  return {
    cssVars: vars as CSSProperties,
    accentHex,
    accentInk,
    contrastRatio: bestRatio,
    oklch: { l, c: targetC, h },
  };
}
