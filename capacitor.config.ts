import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.rollcall.attendance',
  appName: 'RollCall',
  webDir: 'dist',
  server: {
    // Load bundled local assets strictly offline via Capacitor's local origin
    androidScheme: 'https',
    cleartext: false,
  },
  android: {
    backgroundColor: '#1a110f',
    allowMixedContent: false,
    webContentsDebuggingEnabled: false,
  },
};

export default config;
