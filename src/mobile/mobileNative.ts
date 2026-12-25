import { Capacitor, registerPlugin } from '@capacitor/core';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';
import { LocalNotifications } from '@capacitor/local-notifications';
import { SplashScreen } from '@capacitor/splash-screen';
import { StatusBar, Style } from '@capacitor/status-bar';
import type { SurfaceTheme } from '../state/uiPrefs';

export type MobileAppIconId = 'icon1' | 'icon2' | 'icon3' | 'icon4';

export const MOBILE_APP_ICON_OPTIONS: readonly {
  id: MobileAppIconId;
  label: string;
  shortLabel: string;
  src: string;
}[] = [
  { id: 'icon1', label: 'Classic Crimson', shortLabel: 'Classic', src: '/app-icons/icon1.png' },
  { id: 'icon2', label: 'Obsidian Silver', shortLabel: 'Obsidian', src: '/app-icons/icon2.png' },
  { id: 'icon3', label: 'Bone & Oxblood', shortLabel: 'Bone', src: '/app-icons/icon3.png' },
  { id: 'icon4', label: 'Aubergine', shortLabel: 'Aubergine', src: '/app-icons/icon4.png' },
] as const;

interface AppIconNativePlugin {
  getIcon(): Promise<{ icon: string }>;
  setIcon(options: { icon: MobileAppIconId }): Promise<{ icon: string; changed?: boolean }>;
}

const AppIconNative = registerPlugin<AppIconNativePlugin>('AppIcon');
const MOBILE_APP_ICON_STORAGE_KEY = 'crate.mobile.appIcon.v1';

function normalizeMobileAppIcon(raw: unknown): MobileAppIconId {
  if (typeof raw === 'string') {
    const clean = raw.trim().toLowerCase().replace('-', '');
    if (clean === 'icon1' || clean === 'icon2' || clean === 'icon3' || clean === 'icon4') {
      return clean;
    }
  }
  return 'icon1';
}

export function readStoredMobileAppIcon(): MobileAppIconId {
  try {
    return normalizeMobileAppIcon(localStorage.getItem(MOBILE_APP_ICON_STORAGE_KEY));
  } catch {
    return 'icon1';
  }
}

export async function getMobileAppIcon(): Promise<MobileAppIconId> {
  const stored = readStoredMobileAppIcon();
  if (!Capacitor.isNativePlatform()) return stored;
  try {
    const res = await AppIconNative.getIcon();
    const active = normalizeMobileAppIcon(res?.icon);
    try {
      localStorage.setItem(MOBILE_APP_ICON_STORAGE_KEY, active);
    } catch {
      // ignore
    }
    return active;
  } catch {
    return stored;
  }
}

export async function setMobileAppIcon(
  icon: MobileAppIconId,
): Promise<{ icon: MobileAppIconId; nativeApplied: boolean }> {
  const clean = normalizeMobileAppIcon(icon);
  try {
    localStorage.setItem(MOBILE_APP_ICON_STORAGE_KEY, clean);
  } catch {
    // ignore
  }
  if (!Capacitor.isNativePlatform()) {
    return { icon: clean, nativeApplied: false };
  }
  try {
    await AppIconNative.setIcon({ icon: clean });
    return { icon: clean, nativeApplied: true };
  } catch {
    return { icon: clean, nativeApplied: false };
  }
}

export async function syncNativeThemeBar(theme: SurfaceTheme): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await StatusBar.setOverlaysWebView({ overlay: true });
    await StatusBar.setStyle({ style: theme === 'linen' ? Style.Light : Style.Dark });
  } catch {
    // ignore on unsupported WebViews
  }
}

let nativeConfigured = false;
let notificationsAllowed = false;
let notifSeq = 100;

export async function initMobileNative(): Promise<void> {
  if (!Capacitor.isNativePlatform() || nativeConfigured) return;
  nativeConfigured = true;
  try {
    const storedTheme = (document.documentElement.dataset.theme as SurfaceTheme) || 'obsidian';
    await syncNativeThemeBar(storedTheme);
  } catch {
    // ignore on unsupported WebViews
  }
  try {
    await SplashScreen.hide();
  } catch {
    // ignore
  }
  try {
    const check = await LocalNotifications.checkPermissions();
    if (check.display === 'granted') {
      notificationsAllowed = true;
    } else if (check.display === 'prompt') {
      const req = await LocalNotifications.requestPermissions();
      notificationsAllowed = req.display === 'granted';
    }
  } catch {
    // ignore
  }
}

/** PD1 Sane Haptics: use ONLY for pull-to-refresh threshold. */
export function hapticTap(): void {
  if (!Capacitor.isNativePlatform()) return;
  void Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
}

/** PD1 Sane Haptics: use ONLY for download queued confirmation and destructive action confirmation. */
export function hapticMedium(): void {
  if (!Capacitor.isNativePlatform()) return;
  void Haptics.impact({ style: ImpactStyle.Medium }).catch(() => {});
}

export function hapticSuccess(): void {
  if (!Capacitor.isNativePlatform()) return;
  void Haptics.notification({ type: NotificationType.Success }).catch(() => {});
}

export function hapticError(): void {
  if (!Capacitor.isNativePlatform()) return;
  void Haptics.notification({ type: NotificationType.Error }).catch(() => {});
}

async function ensureNotifyPermission(): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false;
  if (notificationsAllowed) return true;
  try {
    const check = await LocalNotifications.checkPermissions();
    if (check.display === 'granted') {
      notificationsAllowed = true;
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

export async function notifyMobile(title: string, body: string): Promise<void> {
  if (!(await ensureNotifyPermission())) return;
  try {
    notifSeq = (notifSeq + 1) % 900000;
    await LocalNotifications.schedule({
      notifications: [
        {
          id: notifSeq + 1000,
          title,
          body,
          schedule: { at: new Date(Date.now() + 150) },
          smallIcon: 'ic_launcher',
        },
      ],
    });
  } catch {
    // ignore notification failures
  }
}
