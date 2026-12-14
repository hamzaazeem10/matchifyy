/* In-memory stand-ins for the parts of the phone the app talks to. */
process.env.EXPO_PUBLIC_API_URL = 'https://api.test/api';
process.env.EXPO_PUBLIC_WEB_URL = 'https://matchify.test';

jest.mock('expo-secure-store', () => {
  const store = new Map<string, string>();
  return {
    __store: store,
    getItemAsync: jest.fn(async (k: string) => store.get(k) ?? null),
    setItemAsync: jest.fn(async (k: string, v: string) => void store.set(k, v)),
    deleteItemAsync: jest.fn(async (k: string) => void store.delete(k)),
  };
});

jest.mock('@react-native-async-storage/async-storage', () => {
  const store = new Map<string, string>();
  return {
    __esModule: true,
    default: {
      getItem: jest.fn(async (k: string) => store.get(k) ?? null),
      setItem: jest.fn(async (k: string, v: string) => void store.set(k, v)),
      removeItem: jest.fn(async (k: string) => void store.delete(k)),
      clear: jest.fn(async () => store.clear()),
    },
  };
});

// Google's account chooser belongs to the phone; each test says how the person answered it.
jest.mock('@react-native-google-signin/google-signin', () => ({
  GoogleSignin: { configure: jest.fn(), hasPlayServices: jest.fn(async () => true), signOut: jest.fn(async () => null), signIn: jest.fn() },
  isErrorWithCode: (e: { code?: string }) => typeof e?.code === 'string',
  statusCodes: { SIGN_IN_CANCELLED: '12501', IN_PROGRESS: 'ASYNC_OP_IN_PROGRESS', PLAY_SERVICES_NOT_AVAILABLE: 'PLAY_SERVICES_NOT_AVAILABLE' },
}));

// The map is a web page; in a test only what goes in and comes out of it counts.
jest.mock('react-native-webview', () => {
  const { forwardRef, useImperativeHandle, createElement } = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  const injected = jest.fn();
  const WebView = forwardRef((props: object, ref: unknown) => {
    useImperativeHandle(ref, () => ({ injectJavaScript: injected }));
    return createElement(View, props);
  });
  return { WebView, __injected: injected };
});

jest.mock('expo-device', () => ({ osVersion: '15', modelName: 'Ali’s (Pixel) 8' }));

jest.mock('expo-notifications', () => ({
  AndroidImportance: { DEFAULT: 5, HIGH: 6 },
  setNotificationHandler: jest.fn(),
  setNotificationChannelAsync: jest.fn(async () => null),
  getPermissionsAsync: jest.fn(),
  requestPermissionsAsync: jest.fn(),
  getDevicePushTokenAsync: jest.fn(),
  unregisterForNotificationsAsync: jest.fn(async () => undefined),
  dismissAllNotificationsAsync: jest.fn(async () => undefined),
  addPushTokenListener: jest.fn(() => ({ remove: jest.fn() })),
}));

// Animations run on native code that isn't there in a test: the views stay, without the movement.
jest.mock('react-native-reanimated', () => {
  const { View } = jest.requireActual('react-native');
  const still: object = new Proxy({}, { get: () => () => still });
  return { __esModule: true, default: { View }, FadeInDown: still, FadeOutDown: still, ReduceMotion: { System: 'system' } };
});
