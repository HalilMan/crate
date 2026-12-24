import { create } from 'zustand';
import { api } from '../api/client';
import { syncNativeThemeBar } from '../mobile/mobileNative';
import {
  buildPd1DynamicPalette,
  type PdDynamicColorMode,
  type PdThemeMode,
} from '../styles/pd1DynamicColor';

export const UI_ZOOM_STEPS = [90, 100, 110, 120, 130] as const;
export type UiZoom = (typeof UI_ZOOM_STEPS)[number];
export type ShelfViewMode = 'albums' | 'artists';
export type CardSize = 'compact' | 'comfortable' | 'large';
export type SettingsTab =
  | 'appearance'
  | 'sidebar'
  | 'library'
  | 'downloads'
  | 'soulseek'
  | 'remote'
  | 'audio'
  | 'system'
  | 'updates';
export type TapeDeckDensity = 'compact' | 'detailed';
export type SurfaceTheme = 'obsidian' | 'linen';
export type UiDensity = 'comfortable' | 'compact';
export type CollectionLayout = 'grid' | 'list';

export const DEFAULT_SIDEBAR_ORDER = [
  'home',
  'search',
  'library',
  'wanted',
  'mastering',
  'downloads',
] as const;
export type SidebarNavId = (typeof DEFAULT_SIDEBAR_ORDER)[number];

export type { PdDynamicColorMode };

export interface CuratedAccentSwatch {
  id: string;
  label: string;
  hex: string;
}

/**
 * Curated PD1-calibrated accent swatches shown in Appearance when Dynamic Color is Off.
 * Non-default swatches pass through `buildPd1DynamicPalette(..., 'accent')` so they are
 * OKLCH contrast-clamped (>= 4.5:1 WCAG AA) across both Obsidian and Paper themes.
 */
export const CURATED_ACCENT_SWATCHES: readonly CuratedAccentSwatch[] = [
  { id: 'crimson', label: 'Crimson', hex: '#E84855' },
  { id: 'cobalt', label: 'Cobalt', hex: '#4F7DF3' },
  { id: 'violet', label: 'Violet', hex: '#8B5CF6' },
  { id: 'emerald', label: 'Emerald', hex: '#22B07D' },
  { id: 'amber', label: 'Amber', hex: '#E69B35' },
  { id: 'orchid', label: 'Orchid', hex: '#E05297' },
] as const;

export type AccentSwatchId = (typeof CURATED_ACCENT_SWATCHES)[number]['id'];

export const SURFACE_THEMES: Array<{
  id: SurfaceTheme;
  label: string;
  tagline: string;
  canvas: string;
  rail: string;
  desk: string;
  ink: string;
  accent: string;
}> = [
  {
    id: 'obsidian',
    label: 'Obsidian',
    tagline: 'Calibrated dark studio',
    canvas: '#09090b',
    rail: '#111114',
    desk: '#18181d',
    ink: '#f7f7f8',
    accent: '#e84855',
  },
  {
    id: 'linen',
    label: 'Paper',
    tagline: 'Soft warm daylight paper',
    canvas: '#eae7e1',
    rail: '#e1ddd5',
    desk: '#f4f2ed',
    ink: '#141416',
    accent: '#d13444',
  },
];

interface PersistedUiPrefs {
  theme: SurfaceTheme;
  uiDensity: UiDensity;
  uiZoom: UiZoom;
  defaultShelfView: ShelfViewMode;
  libraryLayout: CollectionLayout;
  artistLayout: CollectionLayout;
  cardSize: CardSize;
  reduceMotion: boolean;
  dynamicColorMode: PdDynamicColorMode;
  accentSwatch: AccentSwatchId;
  studioTelemetry: boolean;
  sidebarCollapsed: boolean;
  sidebarWidth: number;
  sidebarExpandOnHover: boolean;
  sidebarOrder: SidebarNavId[];
  sidebarHidden: SidebarNavId[];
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
  theme: 'obsidian',
  uiDensity: 'comfortable',
  uiZoom: 100,
  defaultShelfView: 'albums',
  libraryLayout: 'grid',
  artistLayout: 'grid',
  cardSize: 'comfortable',
  reduceMotion: false,
  dynamicColorMode: 'accent',
  accentSwatch: 'crimson',
  studioTelemetry: false,
  sidebarCollapsed: false,
  sidebarWidth: 232,
  sidebarExpandOnHover: false,
  sidebarOrder: [...DEFAULT_SIDEBAR_ORDER],
  sidebarHidden: [],
  tapeDeckDensity: 'compact',
  tapeDeckPinned: false,
  tapeDeckExpanded: false,
  tapeDeckFollowActive: true,
  tapeDeckGroupByAlbum: false,
  autoCheckUpdates: true,
  skippedUpdateVersion: null,
};

function sanitizeSidebarOrder(raw: unknown): SidebarNavId[] {
  const valid = new Set<string>(DEFAULT_SIDEBAR_ORDER);
  const seen = new Set<SidebarNavId>();
  const out: SidebarNavId[] = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === 'string' && valid.has(item) && !seen.has(item as SidebarNavId)) {
        seen.add(item as SidebarNavId);
        out.push(item as SidebarNavId);
      }
    }
  }
  for (const fallback of DEFAULT_SIDEBAR_ORDER) {
    if (!seen.has(fallback)) out.push(fallback);
  }
  return out;
}

function sanitizeSidebarHidden(raw: unknown): SidebarNavId[] {
  const valid = new Set<string>(DEFAULT_SIDEBAR_ORDER);
  const seen = new Set<SidebarNavId>();
  const out: SidebarNavId[] = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (
        typeof item === 'string' &&
        item !== 'home' &&
        valid.has(item) &&
        !seen.has(item as SidebarNavId)
      ) {
        seen.add(item as SidebarNavId);
        out.push(item as SidebarNavId);
      }
    }
  }
  return out;
}

function migrateTheme(raw: unknown): SurfaceTheme {
  if (raw === 'obsidian' || raw === 'linen') return raw;
  if (raw === 'paper' || raw === 'light') return 'linen';
  // Migrate legacy 'midnight', 'slate', or 'dark' cleanly back to 'obsidian'
  return 'obsidian';
}

function readStoredPrefs(): PersistedUiPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const theme = migrateTheme(parsed.theme);
    const uiDensity: UiDensity =
      parsed.uiDensity === 'compact' || parsed.uiDensity === 'comfortable'
        ? parsed.uiDensity
        : DEFAULT_PREFS.uiDensity;
    const uiZoom = UI_ZOOM_STEPS.includes(parsed.uiZoom as UiZoom)
      ? (parsed.uiZoom as UiZoom)
      : DEFAULT_PREFS.uiZoom;
    const defaultShelfView: ShelfViewMode =
      parsed.defaultShelfView === 'artists' || parsed.defaultShelfView === 'albums'
        ? parsed.defaultShelfView
        : DEFAULT_PREFS.defaultShelfView;
    const libraryLayout: CollectionLayout =
      parsed.libraryLayout === 'list' ? 'list' : 'grid';
    const artistLayout: CollectionLayout =
      parsed.artistLayout === 'list' ? 'list' : 'grid';
    const cardSize: CardSize =
      parsed.cardSize === 'compact' || parsed.cardSize === 'comfortable' || parsed.cardSize === 'large'
        ? parsed.cardSize
        : DEFAULT_PREFS.cardSize;
    const reduceMotion =
      typeof parsed.reduceMotion === 'boolean' ? parsed.reduceMotion : DEFAULT_PREFS.reduceMotion;
    const dynamicColorMode: PdDynamicColorMode =
      parsed.dynamicColorMode === 'off' ||
      parsed.dynamicColorMode === 'accent' ||
      parsed.dynamicColorMode === 'full-tint'
        ? parsed.dynamicColorMode
        : DEFAULT_PREFS.dynamicColorMode;
    const validSwatches = new Set(CURATED_ACCENT_SWATCHES.map((s) => s.id));
    const accentSwatch: AccentSwatchId =
      typeof parsed.accentSwatch === 'string' && validSwatches.has(parsed.accentSwatch)
        ? parsed.accentSwatch
        : DEFAULT_PREFS.accentSwatch;
    const studioTelemetry =
      typeof parsed.studioTelemetry === 'boolean'
        ? parsed.studioTelemetry
        : DEFAULT_PREFS.studioTelemetry;
    const sidebarCollapsed =
      typeof parsed.sidebarCollapsed === 'boolean'
        ? parsed.sidebarCollapsed
        : DEFAULT_PREFS.sidebarCollapsed;
    const rawSidebarWidth =
      typeof parsed.sidebarWidth === 'number' && Number.isFinite(parsed.sidebarWidth)
        ? Math.round(parsed.sidebarWidth)
        : DEFAULT_PREFS.sidebarWidth;
    const sidebarWidth = Math.max(180, Math.min(320, rawSidebarWidth));
    const sidebarExpandOnHover =
      typeof parsed.sidebarExpandOnHover === 'boolean'
        ? parsed.sidebarExpandOnHover
        : DEFAULT_PREFS.sidebarExpandOnHover;
    const sidebarOrder = sanitizeSidebarOrder(parsed.sidebarOrder);
    const sidebarHidden = sanitizeSidebarHidden(parsed.sidebarHidden);
    const tapeDeckDensity: TapeDeckDensity =
      parsed.tapeDeckDensity === 'detailed' ? 'detailed' : 'compact';
    return {
      theme,
      uiDensity,
      uiZoom,
      defaultShelfView,
      libraryLayout,
      artistLayout,
      cardSize,
      reduceMotion,
      dynamicColorMode,
      accentSwatch,
      studioTelemetry,
      sidebarCollapsed,
      sidebarWidth,
      sidebarExpandOnHover,
      sidebarOrder,
      sidebarHidden,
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
let playingDynamicSeed: string | null = null;
let viewDynamicSeed: string | null = null;

function effectiveDynamicSeed(): string | null {
  return viewDynamicSeed ?? playingDynamicSeed;
}

const DYNAMIC_VAR_KEYS = [
  '--pd-accent',
  '--pd-accent-ink',
  '--pd-surface-0',
  '--pd-surface-1',
  '--pd-surface-2',
  '--pd-surface-3',
] as const;

export function applyDynamicColorToRoot(
  seedHex: string | null,
  theme: SurfaceTheme,
  mode: PdDynamicColorMode,
  accentSwatch: AccentSwatchId = 'crimson',
) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  for (const key of DYNAMIC_VAR_KEYS) {
    root.style.removeProperty(key);
  }
  const pdTheme: PdThemeMode = theme === 'linen' ? 'light' : 'dark';
  const hasValidSeed = Boolean(seedHex && /^#?[0-9a-f]{3}([0-9a-f]{3})?$/i.test(seedHex.trim()));

  if (mode !== 'off' && hasValidSeed && seedHex) {
    const palette = buildPd1DynamicPalette(seedHex.trim(), pdTheme, mode);
    for (const [k, v] of Object.entries(palette.cssVars)) {
      if (typeof v === 'string') {
        root.style.setProperty(k, v);
      }
    }
    return;
  }

  // Fallback to curated static accent swatch (contrast-clamped) when Dynamic Color is Off or idle
  if (accentSwatch && accentSwatch !== 'crimson') {
    const swatch = CURATED_ACCENT_SWATCHES.find((s) => s.id === accentSwatch);
    if (swatch) {
      const palette = buildPd1DynamicPalette(swatch.hex, pdTheme, 'accent');
      for (const [k, v] of Object.entries(palette.cssVars)) {
        if (typeof v === 'string') {
          root.style.setProperty(k, v);
        }
      }
    }
  }
}

export function applyPrefsToRoot(prefs: PersistedUiPrefs) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const pdTheme: PdThemeMode = prefs.theme === 'linen' ? 'light' : 'dark';
  root.style.zoom = '';
  root.dataset.theme = prefs.theme;
  root.dataset.pdTheme = pdTheme;
  root.dataset.density = prefs.uiDensity;
  delete root.dataset.reduceMotion;
  root.dataset.pdReduceMotion = String(prefs.reduceMotion);
  root.dataset.studioTelemetry = String(prefs.studioTelemetry);

  // Clear any legacy inline accent overrides from v1 so PD1 palette owns accent
  root.style.removeProperty('--crate-accent');
  root.style.removeProperty('--crate-accent-ink');
  root.style.removeProperty('--crate-vermilion');

  applyDynamicColorToRoot(
    effectiveDynamicSeed(),
    prefs.theme,
    prefs.dynamicColorMode,
    prefs.accentSwatch,
  );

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
  dynamicColorSeed: string | null;
  settingsOpen: boolean;
  settingsTab: SettingsTab;
  commandPaletteOpen: boolean;
  tourOpen: boolean;
  tourStep: number;
  whatsNewOpen: boolean;
  setTheme: (theme: SurfaceTheme) => void;
  setUiDensity: (density: UiDensity) => void;
  setAutoCheckUpdates: (v: boolean) => void;
  setSkippedUpdateVersion: (ver: string | null) => void;
  setUiZoom: (zoom: UiZoom) => void;
  zoomIn: () => void;
  zoomOut: () => void;
  resetZoom: () => void;
  setDefaultShelfView: (view: ShelfViewMode) => void;
  setLibraryLayout: (layout: CollectionLayout) => void;
  setArtistLayout: (layout: CollectionLayout) => void;
  setCardSize: (size: CardSize) => void;
  setReduceMotion: (val: boolean) => void;
  setDynamicColorMode: (mode: PdDynamicColorMode) => void;
  setAccentSwatch: (swatch: AccentSwatchId) => void;
  setDynamicColorSeed: (seedHex: string | null, source?: 'playing' | 'view') => void;
  setStudioTelemetry: (val: boolean) => void;
  toggleStudioTelemetry: () => void;
  setSidebarCollapsed: (val: boolean) => void;
  toggleSidebarCollapsed: () => void;
  setSidebarWidth: (width: number) => void;
  setSidebarExpandOnHover: (val: boolean) => void;
  setSidebarOrder: (order: SidebarNavId[]) => void;
  moveSidebarItem: (id: SidebarNavId, dir: -1 | 1) => void;
  setSidebarItemVisible: (id: SidebarNavId, visible: boolean) => void;
  toggleSidebarItemVisibility: (id: SidebarNavId) => void;
  resetSidebarCustomization: () => void;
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
    uiDensity: patch.uiDensity ?? cur.uiDensity,
    uiZoom: patch.uiZoom ?? cur.uiZoom,
    defaultShelfView: patch.defaultShelfView ?? cur.defaultShelfView,
    libraryLayout: patch.libraryLayout ?? cur.libraryLayout,
    artistLayout: patch.artistLayout ?? cur.artistLayout,
    cardSize: patch.cardSize ?? cur.cardSize,
    reduceMotion: patch.reduceMotion ?? cur.reduceMotion,
    dynamicColorMode: patch.dynamicColorMode ?? cur.dynamicColorMode,
    accentSwatch: patch.accentSwatch ?? cur.accentSwatch,
    studioTelemetry: patch.studioTelemetry ?? cur.studioTelemetry,
    sidebarCollapsed: patch.sidebarCollapsed ?? cur.sidebarCollapsed,
    sidebarWidth: patch.sidebarWidth ?? cur.sidebarWidth,
    sidebarExpandOnHover: patch.sidebarExpandOnHover ?? cur.sidebarExpandOnHover,
    sidebarOrder: patch.sidebarOrder ?? cur.sidebarOrder,
    sidebarHidden: patch.sidebarHidden ?? cur.sidebarHidden,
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
  dynamicColorSeed: null,
  settingsOpen: false,
  settingsTab: 'appearance',
  commandPaletteOpen: false,
  tourOpen: false,
  tourStep: 0,
  whatsNewOpen: false,

  setTheme: (theme) => persistUpdate(set, get, { theme }),
  setUiDensity: (uiDensity) => persistUpdate(set, get, { uiDensity }),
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
  setDefaultShelfView: (defaultShelfView) => persistUpdate(set, get, { defaultShelfView }),
  setLibraryLayout: (libraryLayout) => persistUpdate(set, get, { libraryLayout }),
  setArtistLayout: (artistLayout) => persistUpdate(set, get, { artistLayout }),
  setCardSize: (cardSize) => persistUpdate(set, get, { cardSize }),
  setReduceMotion: (reduceMotion) => persistUpdate(set, get, { reduceMotion }),
  setDynamicColorMode: (dynamicColorMode) => persistUpdate(set, get, { dynamicColorMode }),
  setAccentSwatch: (accentSwatch) => persistUpdate(set, get, { accentSwatch }),
  setDynamicColorSeed: (seedHex, source = 'playing') => {
    if (source === 'view') {
      viewDynamicSeed = seedHex;
    } else {
      playingDynamicSeed = seedHex;
    }
    const effective = effectiveDynamicSeed();
    const { theme, dynamicColorMode, accentSwatch } = get();
    applyDynamicColorToRoot(effective, theme, dynamicColorMode, accentSwatch);
    set({ dynamicColorSeed: effective });
  },
  setStudioTelemetry: (studioTelemetry) => persistUpdate(set, get, { studioTelemetry }),
  toggleStudioTelemetry: () =>
    persistUpdate(set, get, { studioTelemetry: !get().studioTelemetry }),
  setSidebarCollapsed: (sidebarCollapsed) => persistUpdate(set, get, { sidebarCollapsed }),
  toggleSidebarCollapsed: () =>
    persistUpdate(set, get, { sidebarCollapsed: !get().sidebarCollapsed }),
  setSidebarWidth: (width) => {
    const clamped = Math.max(180, Math.min(320, Math.round(width)));
    persistUpdate(set, get, { sidebarWidth: clamped });
  },
  setSidebarExpandOnHover: (sidebarExpandOnHover) =>
    persistUpdate(set, get, { sidebarExpandOnHover }),
  setSidebarOrder: (order) =>
    persistUpdate(set, get, { sidebarOrder: sanitizeSidebarOrder(order) }),
  moveSidebarItem: (id, dir) => {
    const cur = [...get().sidebarOrder];
    const idx = cur.indexOf(id);
    if (idx < 0) return;
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= cur.length) return;
    const [moved] = cur.splice(idx, 1);
    cur.splice(nextIdx, 0, moved);
    persistUpdate(set, get, { sidebarOrder: cur });
  },
  setSidebarItemVisible: (id, visible) => {
    if (id === 'home') return;
    const hidden = new Set(get().sidebarHidden);
    if (visible) hidden.delete(id);
    else hidden.add(id);
    persistUpdate(set, get, { sidebarHidden: Array.from(hidden) });
  },
  toggleSidebarItemVisibility: (id) => {
    if (id === 'home') return;
    const hidden = new Set(get().sidebarHidden);
    if (hidden.has(id)) hidden.delete(id);
    else hidden.add(id);
    persistUpdate(set, get, { sidebarHidden: Array.from(hidden) });
  },
  resetSidebarCustomization: () =>
    persistUpdate(set, get, {
      sidebarOrder: [...DEFAULT_SIDEBAR_ORDER],
      sidebarHidden: [],
      sidebarCollapsed: false,
      sidebarWidth: DEFAULT_PREFS.sidebarWidth,
      sidebarExpandOnHover: false,
    }),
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
