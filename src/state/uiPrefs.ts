import { create } from 'zustand';
import { api } from '../api/client';

export const UI_ZOOM_STEPS = [90, 100, 110, 120, 130] as const;
export type UiZoom = (typeof UI_ZOOM_STEPS)[number];
export type GrainLevel = 'off' | 'subtle' | 'tactile';
export type ShelfViewMode = 'albums' | 'artists';
export type CardSize = 'compact' | 'comfortable' | 'large';
export type SettingsTab = 'appearance' | 'soulseek' | 'remote' | 'archive' | 'updates';
export type TapeDeckDensity = 'micro' | 'compact' | 'detailed';

interface PersistedUiPrefs {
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
}

const STORAGE_KEY = 'crate.ui.prefs.v1';

const DEFAULT_PREFS: PersistedUiPrefs = {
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
};

function readStoredPrefs(): PersistedUiPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<PersistedUiPrefs>;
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

export function applyPrefsToRoot(prefs: PersistedUiPrefs) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.style.zoom = '';
  root.dataset.grain = prefs.grain;
  root.dataset.reduceMotion = String(prefs.reduceMotion);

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
}));
