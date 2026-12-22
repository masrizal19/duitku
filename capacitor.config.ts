import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'id.my.mkverse.duitku',
  appName: 'DUITKU',
  webDir: 'dist',
  server: {
    // Bundled dist/ di dalam APK agar plugin native (FCM & LocalNotifications) stabil & cepat,
    // sementara seluruh data keuangan tetap terhubung langsung ke https://api-duitku.mkverse.my.id/api.
    androidScheme: 'https',
    cleartext: false,
    allowNavigation: ['api-duitku.mkverse.my.id', 'duitku.mkverse.my.id'],
    // Jika ingin remote live-reload dari domain web (opsional, bukan untuk production offline):
    // url: 'https://duitku.mkverse.my.id',
  },
  android: {
    allowMixedContent: false,
    backgroundColor: '#fdf7ff',
    buildOptions: {
      keystorePath: undefined,
      releaseType: 'APK',
    },
  },
  plugins: {
    PushNotifications: {
      presentationOptions: ['badge', 'sound', 'alert'],
    },
    LocalNotifications: {
      smallIcon: 'ic_stat_duitku',
      iconColor: '#d3f75f',
    },
  },
};

export default config;
