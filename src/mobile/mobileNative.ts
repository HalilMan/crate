import { Capacitor } from '@capacitor/core';
import { Haptics, ImpactStyle, NotificationType } from '@capacitor/haptics';
import { LocalNotifications } from '@capacitor/local-notifications';
import { SplashScreen } from '@capacitor/splash-screen';
import { StatusBar, Style } from '@capacitor/status-bar';
import type { SurfaceTheme } from '../state/uiPrefs';

export async function syncNativeThemeBar(theme: SurfaceTheme): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  const bgMap: Record<SurfaceTheme, string> = {
    charcoal: '#0e0d0c',
    oled: '#000000',
    slate: '#0f1318',
    paper: '#f5f2eb',
  };
  try {
    await StatusBar.setStyle({ style: theme === 'paper' ? Style.Light : Style.Dark });
    await StatusBar.setBackgroundColor({ color: bgMap[theme] ?? '#0e0d0c' });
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
    await StatusBar.setBackgroundColor({ color: '#0e0d0c' });
    const storedTheme = (document.documentElement.dataset.theme as SurfaceTheme) || 'charcoal';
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

export function hapticTap(): void {
  if (!Capacitor.isNativePlatform()) return;
  void Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
}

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
