import { create } from 'zustand';
import { api } from '../api/client';
import { syncNativeThemeBar } from '../mobile/mobileNative';

export const UI_ZOOM_STEPS = [90, 100, 110, 120, 130] as const;
export type UiZoom = (typeof UI_ZOOM_STEPS)[number];
export type GrainLevel = 'off' | 'subtle' | 'tactile';
export type ShelfViewMode = 'albums' | 'artists';
export type CardSize = 'compact' | 'comfortable' | 'large';
export type SettingsTab =
  | 'appearance'
  | 'downloads'
  | 'soulseek'
  | 'remote'
  | 'system'
  | 'updates';
export type TapeDeckDensity = 'micro' | 'compact' | 'detailed';
export type SurfaceTheme = 'charcoal' | 'oled' | 'slate' | 'paper';
export type SpecFontStyle = 'soft_tech' | 'clean_sans' | 'classic_mono';
export type UiDensity = 'comfortable' | 'compact';

export const SURFACE_THEMES: Array<{
  id: SurfaceTheme;
  label: string;
  tagline: string;
  canvas: string;
  rail: string;
  desk: string;
  ink: string;
}> = [
  {
    id: 'charcoal',
    label: 'Warm Charcoal',
    tagline: 'Studio Braun vinyl bench',
    canvas: '#0e0d0c',
    rail: '#151412',
    desk: '#1b1917',
    ink: '#f3efe6',
  },
  {
    id: 'oled',
    label: 'Pure OLED',
    tagline: 'True black contrast',
    canvas: '#000000',
    rail: '#080808',
    desk: '#111111',
    ink: '#f5f2eb',
  },
  {
    id: 'slate',
    label: 'Slate Graphite',
    tagline: 'Cool control-room steel',
    canvas: '#111419',
    rail: '#171b22',
    desk: '#1e232c',
    ink: '#edf0f5',
  },
  {
    id: 'paper',
    label: 'Studio Paper',
    tagline: 'Daylight archival stock',
    canvas: '#f3efe6',
    rail: '#ebe5d8',
    desk: '#faf7f0',
    ink: '#181613',
  },
];

export const ACCENT_PRESETS: Array<{ id: string; label: string; hex: string }> = [
  { id: 'vermilion', label: 'Vermilion', hex: '#e8482c' },
  { id: 'brass', label: 'Brass Gold', hex: '#d4a853' },
  { id: 'sage', label: 'Studio Sage', hex: '#5ea87a' },
  { id: 'rose', label: 'Noctis Rose', hex: '#e0527a' },
  { id: 'cobalt', label: 'Cobalt', hex: '#4f86f7' },
  { id: 'lilac', label: 'Lilac', hex: '#9b7bf7' },
];

export const SPEC_FONT_OPTIONS: Array<{
  id: SpecFontStyle;
  label: string;
  description: string;
}> = [
  {
    id: 'soft_tech',
    label: 'Soft Tech (IBM Plex)',
    description: 'Clean technical metrics without harsh monospace weight',
  },
  {
    id: 'clean_sans',
    label: 'Clean Sans (Instrument)',
    description: 'Unified tabular Instrument Sans across all readouts',
  },
  {
    id: 'classic_mono',
    label: 'Classic Mono (JetBrains)',
    description: 'Traditional terminal-style JetBrains Mono telemetry',
  },
];

interface PersistedUiPrefs {
  theme: SurfaceTheme;
  accentColor: string;
  specFontStyle: SpecFontStyle;
  uiDensity: UiDensity;
  ambientGlow: boolean;
  uiZoom: UiZoom;
  grain: GrainLevel;
  defaultShelfView: ShelfViewMode;
  cardSize: CardSize;
  reduceMotion: boolean;
  tapeDeckDensity: TapeDeckDensity;
  tapeDeckPinned: boolean;
  tapeDeckExpanded: boolean;
  tapeDeckFollowActive: boolean;
  tapeDeckGroupByAlbum: boolean;
  autoCheckUpdates: boolean;
  skippedUpdateVersion: string | null;
}

const STORAGE_KEY = 'crate.ui.prefs.v1';

const DEFAULT_PREFS: PersistedUiPrefs = {
  theme: 'charcoal',
  accentColor: '#e8482c',
  specFontStyle: 'soft_tech',
  uiDensity: 'comfortable',
  ambientGlow: true,
  uiZoom: 100,
  grain: 'subtle',
  defaultShelfView: 'albums',
  cardSize: 'comfortable',
  reduceMotion: false,
  tapeDeckDensity: 'compact',
  tapeDeckPinned: false,
  tapeDeckExpanded: false,
  tapeDeckFollowActive: true,
  tapeDeckGroupByAlbum: false,
  autoCheckUpdates: true,
  skippedUpdateVersion: null,
};

export function normalizeHexColor(value: string): string | null {
  const trimmed = value.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed.toLowerCase();
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    const [, r, g, b] = trimmed.toLowerCase();
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return null;
}

export function computeAccentInk(hex: string): '#181613' | '#ffffff' {
  const norm = normalizeHexColor(hex) ?? '#e8482c';
  const r = parseInt(norm.slice(1, 3), 16) / 255;
  const g = parseInt(norm.slice(3, 5), 16) / 255;
  const b = parseInt(norm.slice(5, 7), 16) / 255;
  const toLinear = (c: number) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  const luminance = 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
  return luminance > 0.38 ? '#181613' : '#ffffff';
}

function readStoredPrefs(): PersistedUiPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<PersistedUiPrefs>;
    const theme: SurfaceTheme =
      parsed.theme === 'charcoal' ||
      parsed.theme === 'oled' ||
      parsed.theme === 'slate' ||
      parsed.theme === 'paper'
        ? parsed.theme
        : DEFAULT_PREFS.theme;
    const accentColor = normalizeHexColor(parsed.accentColor ?? '') ?? DEFAULT_PREFS.accentColor;
    const specFontStyle: SpecFontStyle =
      parsed.specFontStyle === 'soft_tech' ||
      parsed.specFontStyle === 'clean_sans' ||
      parsed.specFontStyle === 'classic_mono'
        ? parsed.specFontStyle
        : DEFAULT_PREFS.specFontStyle;
    const uiDensity: UiDensity =
      parsed.uiDensity === 'compact' || parsed.uiDensity === 'comfortable'
        ? parsed.uiDensity
        : DEFAULT_PREFS.uiDensity;
    const uiZoom = UI_ZOOM_STEPS.includes(parsed.uiZoom as UiZoom)
      ? (parsed.uiZoom as UiZoom)
      : DEFAULT_PREFS.uiZoom;
    const grain: GrainLevel =
      parsed.grain === 'off' || parsed.grain === 'subtle' || parsed.grain === 'tactile'
        ? parsed.grain
        : DEFAULT_PREFS.grain;
    const defaultShelfView: ShelfViewMode =
      parsed.defaultShelfView === 'artists' || parsed.defaultShelfView === 'albums'
        ? parsed.defaultShelfView
        : DEFAULT_PREFS.defaultShelfView;
    const cardSize: CardSize =
      parsed.cardSize === 'compact' || parsed.cardSize === 'comfortable' || parsed.cardSize === 'large'
        ? parsed.cardSize
        : DEFAULT_PREFS.cardSize;
    const reduceMotion =
      typeof parsed.reduceMotion === 'boolean' ? parsed.reduceMotion : DEFAULT_PREFS.reduceMotion;
    const tapeDeckDensity: TapeDeckDensity =
      parsed.tapeDeckDensity === 'micro' ||
      parsed.tapeDeckDensity === 'compact' ||
      parsed.tapeDeckDensity === 'detailed'
        ? parsed.tapeDeckDensity
        : DEFAULT_PREFS.tapeDeckDensity;
    return {
      theme,
      accentColor,
      specFontStyle,
      uiDensity,
      ambientGlow:
        typeof parsed.ambientGlow === 'boolean' ? parsed.ambientGlow : DEFAULT_PREFS.ambientGlow,
      uiZoom,
      grain,
      defaultShelfView,
      cardSize,
      reduceMotion,
      tapeDeckDensity,
      tapeDeckPinned:
        typeof parsed.tapeDeckPinned === 'boolean'
          ? parsed.tapeDeckPinned
          : DEFAULT_PREFS.tapeDeckPinned,
      tapeDeckExpanded:
        typeof parsed.tapeDeckExpanded === 'boolean'
          ? parsed.tapeDeckExpanded
          : DEFAULT_PREFS.tapeDeckExpanded,
      tapeDeckFollowActive:
        typeof parsed.tapeDeckFollowActive === 'boolean'
          ? parsed.tapeDeckFollowActive
          : DEFAULT_PREFS.tapeDeckFollowActive,
      tapeDeckGroupByAlbum:
        typeof parsed.tapeDeckGroupByAlbum === 'boolean'
          ? parsed.tapeDeckGroupByAlbum
          : DEFAULT_PREFS.tapeDeckGroupByAlbum,
      autoCheckUpdates:
        typeof parsed.autoCheckUpdates === 'boolean'
          ? parsed.autoCheckUpdates
          : DEFAULT_PREFS.autoCheckUpdates,
      skippedUpdateVersion:
        typeof parsed.skippedUpdateVersion === 'string' && parsed.skippedUpdateVersion.trim()
          ? parsed.skippedUpdateVersion.trim()
          : null,
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

function writeStoredPrefs(prefs: PersistedUiPrefs) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage quota errors
  }
}

let lastAppliedZoom: number | null = null;
let lastNativeTheme: SurfaceTheme | null = null;

export function applyPrefsToRoot(prefs: PersistedUiPrefs) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.style.zoom = '';
  root.dataset.theme = prefs.theme;
  root.dataset.fontStyle = prefs.specFontStyle;
  root.dataset.density = prefs.uiDensity;
  root.dataset.grain = prefs.grain;
  root.dataset.reduceMotion = String(prefs.reduceMotion);

  const accent = normalizeHexColor(prefs.accentColor) ?? DEFAULT_PREFS.accentColor;
  root.style.setProperty('--crate-accent', accent);
  root.style.setProperty('--crate-accent-ink', computeAccentInk(accent));
  root.style.setProperty('--crate-vermilion', accent);

  if (lastNativeTheme !== prefs.theme) {
    lastNativeTheme = prefs.theme;
    void syncNativeThemeBar(prefs.theme);
  }

  const isTauri = Boolean((window as unknown as { __CRATE_TAURI__?: boolean }).__CRATE_TAURI__);
  if (isTauri) {
    root.style.fontSize = '';
    if (lastAppliedZoom !== prefs.uiZoom) {
      lastAppliedZoom = prefs.uiZoom;
      void api.setNativeZoom(prefs.uiZoom / 100).catch(() => {
        root.style.fontSize = `${(prefs.uiZoom / 100) * 16}px`;
      });
    }
  } else {
    root.style.fontSize = prefs.uiZoom === 100 ? '' : `${(prefs.uiZoom / 100) * 16}px`;
  }
}

export function applyInitialUiPrefs() {
  applyPrefsToRoot(readStoredPrefs());
}

export function gridColsForCardSize(size: CardSize): string {
  switch (size) {
    case 'compact':
      return 'grid-cols-2 gap-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6';
    case 'large':
      return 'grid-cols-2 gap-4 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4';
    default:
      return 'grid-cols-2 gap-3.5 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5';
  }
}

interface UiPrefsStore extends PersistedUiPrefs {
  settingsOpen: boolean;
  settingsTab: SettingsTab;
  commandPaletteOpen: boolean;
  tourOpen: boolean;
  tourStep: number;
  whatsNewOpen: boolean;
  setTheme: (theme: SurfaceTheme) => void;
  setAccentColor: (hex: string) => void;
  setSpecFontStyle: (style: SpecFontStyle) => void;
  setUiDensity: (density: UiDensity) => void;
  setAmbientGlow: (v: boolean) => void;
  setAutoCheckUpdates: (v: boolean) => void;
  setSkippedUpdateVersion: (ver: string | null) => void;
  setUiZoom: (zoom: UiZoom) => void;
  zoomIn: () => void;
  zoomOut: () => void;
  resetZoom: () => void;
  setGrain: (grain: GrainLevel) => void;
  setDefaultShelfView: (view: ShelfViewMode) => void;
  setCardSize: (size: CardSize) => void;
  setReduceMotion: (val: boolean) => void;
  setTapeDeckDensity: (d: TapeDeckDensity) => void;
  setTapeDeckPinned: (v: boolean) => void;
  setTapeDeckExpanded: (v: boolean) => void;
  setTapeDeckFollowActive: (v: boolean) => void;
  setTapeDeckGroupByAlbum: (v: boolean) => void;
  openSettings: (tab?: SettingsTab) => void;
  closeSettings: () => void;
  setSettingsTab: (tab: SettingsTab) => void;
  openCommandPalette: () => void;
  closeCommandPalette: () => void;
  toggleCommandPalette: () => void;
  startTour: (step?: number) => void;
  closeTour: () => void;
  setTourStep: (step: number) => void;
  openWhatsNew: () => void;
  closeWhatsNew: () => void;
}

const initial = readStoredPrefs();
applyPrefsToRoot(initial);

function persistUpdate(
  set: (partial: Partial<UiPrefsStore>) => void,
  get: () => UiPrefsStore,
  patch: Partial<PersistedUiPrefs>,
) {
  const cur = get();
  const next: PersistedUiPrefs = {
    theme: patch.theme ?? cur.theme,
    accentColor:
      patch.accentColor !== undefined
        ? normalizeHexColor(patch.accentColor) ?? cur.accentColor
        : cur.accentColor,
    specFontStyle: patch.specFontStyle ?? cur.specFontStyle,
    uiDensity: patch.uiDensity ?? cur.uiDensity,
    ambientGlow: patch.ambientGlow ?? cur.ambientGlow,
    uiZoom: patch.uiZoom ?? cur.uiZoom,
    grain: patch.grain ?? cur.grain,
    defaultShelfView: patch.defaultShelfView ?? cur.defaultShelfView,
    cardSize: patch.cardSize ?? cur.cardSize,
    reduceMotion: patch.reduceMotion ?? cur.reduceMotion,
    tapeDeckDensity: patch.tapeDeckDensity ?? cur.tapeDeckDensity,
    tapeDeckPinned: patch.tapeDeckPinned ?? cur.tapeDeckPinned,
    tapeDeckExpanded: patch.tapeDeckExpanded ?? cur.tapeDeckExpanded,
    tapeDeckFollowActive: patch.tapeDeckFollowActive ?? cur.tapeDeckFollowActive,
    tapeDeckGroupByAlbum: patch.tapeDeckGroupByAlbum ?? cur.tapeDeckGroupByAlbum,
    autoCheckUpdates: patch.autoCheckUpdates ?? cur.autoCheckUpdates,
    skippedUpdateVersion:
      patch.skippedUpdateVersion !== undefined
        ? patch.skippedUpdateVersion
        : cur.skippedUpdateVersion,
  };
  applyPrefsToRoot(next);
  writeStoredPrefs(next);
  set(next);
}

export const useUiPrefsStore = create<UiPrefsStore>((set, get) => ({
  ...initial,
  settingsOpen: false,
  settingsTab: 'appearance',
  commandPaletteOpen: false,
  tourOpen: false,
  tourStep: 0,
  whatsNewOpen: false,

  setTheme: (theme) => persistUpdate(set, get, { theme }),
  setAccentColor: (accentColor) => persistUpdate(set, get, { accentColor }),
  setSpecFontStyle: (specFontStyle) => persistUpdate(set, get, { specFontStyle }),
  setUiDensity: (uiDensity) => persistUpdate(set, get, { uiDensity }),
  setAmbientGlow: (ambientGlow) => persistUpdate(set, get, { ambientGlow }),
  setAutoCheckUpdates: (autoCheckUpdates) => persistUpdate(set, get, { autoCheckUpdates }),
  setSkippedUpdateVersion: (skippedUpdateVersion) =>
    persistUpdate(set, get, { skippedUpdateVersion }),
  setUiZoom: (uiZoom) => persistUpdate(set, get, { uiZoom }),
  zoomIn: () => {
    const idx = UI_ZOOM_STEPS.indexOf(get().uiZoom);
    const next = UI_ZOOM_STEPS[Math.min(UI_ZOOM_STEPS.length - 1, idx + 1)] ?? 130;
    persistUpdate(set, get, { uiZoom: next });
  },
  zoomOut: () => {
    const idx = UI_ZOOM_STEPS.indexOf(get().uiZoom);
    const next = UI_ZOOM_STEPS[Math.max(0, idx - 1)] ?? 90;
    persistUpdate(set, get, { uiZoom: next });
  },
  resetZoom: () => persistUpdate(set, get, { uiZoom: 100 }),
  setGrain: (grain) => persistUpdate(set, get, { grain }),
  setDefaultShelfView: (defaultShelfView) => persistUpdate(set, get, { defaultShelfView }),
  setCardSize: (cardSize) => persistUpdate(set, get, { cardSize }),
  setReduceMotion: (reduceMotion) => persistUpdate(set, get, { reduceMotion }),
  setTapeDeckDensity: (tapeDeckDensity) => persistUpdate(set, get, { tapeDeckDensity }),
  setTapeDeckPinned: (tapeDeckPinned) => persistUpdate(set, get, { tapeDeckPinned }),
  setTapeDeckExpanded: (tapeDeckExpanded) => persistUpdate(set, get, { tapeDeckExpanded }),
  setTapeDeckFollowActive: (tapeDeckFollowActive) =>
    persistUpdate(set, get, { tapeDeckFollowActive }),
  setTapeDeckGroupByAlbum: (tapeDeckGroupByAlbum) =>
    persistUpdate(set, get, { tapeDeckGroupByAlbum }),

  openSettings: (tab) =>
    set((s) => ({
      settingsOpen: true,
      settingsTab: tab ?? s.settingsTab,
      commandPaletteOpen: false,
    })),
  closeSettings: () => set({ settingsOpen: false }),
  setSettingsTab: (settingsTab) => set({ settingsTab }),

  openCommandPalette: () => set({ commandPaletteOpen: true, settingsOpen: false }),
  closeCommandPalette: () => set({ commandPaletteOpen: false }),
  toggleCommandPalette: () =>
    set((s) => ({
      commandPaletteOpen: !s.commandPaletteOpen,
      settingsOpen: false,
    })),

  startTour: (step = 0) =>
    set({
      tourOpen: true,
      tourStep: step,
      settingsOpen: false,
      commandPaletteOpen: false,
    }),
  closeTour: () => set({ tourOpen: false, tourStep: 0 }),
  setTourStep: (tourStep) => set({ tourStep }),

  openWhatsNew: () =>
    set({ whatsNewOpen: true, settingsOpen: false, commandPaletteOpen: false }),
  closeWhatsNew: () => set({ whatsNewOpen: false }),
}));
