import Constants from 'expo-constants';

const strip = (url: string) => url.trim().replace(/\/+$/, '');

/** Exported for tests. A released app must never send passwords or tokens over plain http. */
export function resolveApiUrl(value: string | undefined, isDev: boolean): string {
  const url = strip(value ?? '');
  if (isDev) return url || 'http://10.0.2.2:4000/api';
  if (!/^https:\/\/[^/]+/.test(url)) throw new Error('EXPO_PUBLIC_API_URL must be an https:// address in a release build.');
  return url;
}

export const API_URL = resolveApiUrl(process.env.EXPO_PUBLIC_API_URL, __DEV__);
export const WEB_URL = strip(process.env.EXPO_PUBLIC_WEB_URL ?? '') || API_URL.replace(/\/api$/, '');
export const APP_VERSION = Constants.expoConfig?.version ?? '1.0.0';
/** False when the app was built without a google-services.json: everything works except push. */
export const PUSH_BUILT_IN = Constants.expoConfig?.extra?.pushEnabled === true;
