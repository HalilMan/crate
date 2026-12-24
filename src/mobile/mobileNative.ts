import { Capacitor } from '@capacitor/core';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';
import { LocalNotifications } from '@capacitor/local-notifications';
import { SplashScreen } from '@capacitor/splash-screen';
import { StatusBar, Style } from '@capacitor/status-bar';
import type { SurfaceTheme } from '../state/uiPrefs';

export async function syncNativeThemeBar(theme: SurfaceTheme): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  const bgMap: Record<SurfaceTheme, string> = {
    obsidian: '#09090b',
    midnight: '#0b0e14',
    linen: '#f6f5f2',
  };
  try {
    await StatusBar.setStyle({ style: theme === 'linen' ? Style.Light : Style.Dark });
    await StatusBar.setBackgroundColor({ color: bgMap[theme] ?? '#09090b' });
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
    await StatusBar.setStyle({ style: Style.Dark });
    await StatusBar.setBackgroundColor({ color: '#09090b' });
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
