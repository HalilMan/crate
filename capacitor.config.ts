import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.roblo.crate',
  appName: 'Crate',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
  android: {
    backgroundColor: '#09090b',
  },
  plugins: {
    SplashScreen: {
      backgroundColor: '#0e0d0c',
      androidScaleType: 'CENTER_INSIDE',
      androidSplashResourceName: 'splash',
      launchAutoHide: true,
      launchShowDuration: 350,
      launchFadeOutDuration: 180,
      showSpinner: false,
      splashFullScreen: false,
      splashImmersive: false,
    },
    StatusBar: {
      overlaysWebView: true,
      style: 'DARK',
    },
  },
};

export default config;
