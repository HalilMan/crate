import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.roblo.crate',
  appName: 'Crate',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
  },
  android: {
    backgroundColor: '#0e0d0c',
  },
  plugins: {
    SplashScreen: {
      backgroundColor: '#0e0d0c',
      launchAutoHide: true,
      launchShowDuration: 450,
      showSpinner: false,
    },
    StatusBar: {
      style: 'DARK',
      backgroundColor: '#0e0d0c',
    },
  },
};

export default config;
