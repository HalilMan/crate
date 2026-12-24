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
      backgroundColor: '#09090b',
      launchAutoHide: true,
      launchShowDuration: 450,
      showSpinner: false,
    },
    StatusBar: {
      style: 'DARK',
      backgroundColor: '#09090b',
    },
  },
};

export default config;
