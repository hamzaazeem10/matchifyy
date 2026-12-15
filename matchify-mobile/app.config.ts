import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ExpoConfig } from 'expo/config';

/** Permanent once the app is on Google Play, and it must match the Android app registered in Firebase. */
const PACKAGE = 'com.matchify.app';

const googleServices = process.env.GOOGLE_SERVICES_JSON ?? './google-services.json';
const hasFirebase = existsSync(resolve(__dirname, googleServices));
if (!hasFirebase) console.warn('google-services.json not found: building without push notifications (see README).');

// Links in Matchify emails (confirm email, reset password) open in the app when the website is on https.
const web = /^https:\/\/([^/:]+)/.exec(process.env.EXPO_PUBLIC_WEB_URL ?? '')?.[1];

const config: ExpoConfig = {
  name: 'Matchify',
  slug: 'matchify',
  scheme: 'matchify',
  version: '1.0.0',
  platforms: ['android'],
  orientation: 'portrait',
  icon: './assets/images/icon.png',
  // 'automatic' so the theme setting's "System" option can follow the phone; the app itself starts in light mode.
  userInterfaceStyle: 'automatic',
  backgroundColor: '#efeee7',
  android: {
    package: PACKAGE,
    versionCode: 1,
    // Nothing from this app belongs in a cloud backup: sign-in tokens can't be restored, and the rest is on the server.
    allowBackup: false,
    adaptiveIcon: {
      foregroundImage: './assets/images/adaptive-foreground.png',
      monochromeImage: './assets/images/adaptive-monochrome.png',
      backgroundColor: '#ffffff',
    },
    permissions: ['android.permission.INTERNET', 'android.permission.POST_NOTIFICATIONS', 'android.permission.ACCESS_COARSE_LOCATION'],
    blockedPermissions: ['android.permission.SYSTEM_ALERT_WINDOW', 'android.permission.READ_EXTERNAL_STORAGE', 'android.permission.WRITE_EXTERNAL_STORAGE', 'android.permission.ACCESS_FINE_LOCATION', 'android.permission.ACCESS_BACKGROUND_LOCATION', 'android.permission.CAMERA', 'android.permission.RECORD_AUDIO'],
    ...(hasFirebase ? { googleServicesFile: googleServices } : {}),
    ...(web
      ? {
          intentFilters: [
            {
              action: 'VIEW',
              autoVerify: true,
              data: ['/verify-email', '/reset-password'].map((path) => ({ scheme: 'https', host: web, path })),
              category: ['BROWSABLE', 'DEFAULT'],
            },
          ],
        }
      : {}),
  },
  plugins: [
    'expo-router',
    'expo-font',
    'expo-image',
    'expo-web-browser',
    'expo-status-bar',
    ['expo-secure-store', { configureAndroidBackup: false }],
    [
      'expo-splash-screen',
      { image: './assets/images/splash.png', imageWidth: 132, backgroundColor: '#efeee7', dark: { image: './assets/images/splash-dark.png', backgroundColor: '#0b0d07' } },
    ],
    // Receipts and QR codes come from the system photo picker, which needs no storage or camera permission.
    ['expo-image-picker', { photosPermission: 'Matchify uses your photos only for the receipt or QR code you choose.', cameraPermission: false, microphonePermission: false }],
    ['expo-location', { locationWhenInUsePermission: 'Matchify uses your location to find courts near you.', isAndroidBackgroundLocationEnabled: false }],
    ['expo-notifications', { icon: './assets/images/notification.png', color: '#e11d1d', defaultChannel: 'account' }],
  ],
  experiments: { typedRoutes: true },
  owner: 'hamzaazeems-team',
  extra: { pushEnabled: hasFirebase, eas: { projectId: 'b319ec03-e5ef-4cbe-86ed-e1c021292928' } },
};

export default config;
