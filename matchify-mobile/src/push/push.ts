import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { api } from '@/api/client';
import { session } from '@/auth/session';
import { PUSH_BUILT_IN } from '@/lib/config';

/*
 * Push notifications through Firebase Cloud Messaging. The phone gets a device token from Firebase and registers it
 * with the Matchify API, which sends to it (matchify-backend/src/notifications/push.ts).
 */

/** The API puts one of these ids on every message (channelOf). People can mute each one in Android's settings. */
const CHANNELS = [
  { id: 'bookings', name: 'Bookings and payments', importance: Notifications.AndroidImportance.HIGH },
  { id: 'matches', name: 'Matches, teams and tournaments', importance: Notifications.AndroidImportance.HIGH },
  { id: 'suggestions', name: 'Suggestions', importance: Notifications.AndroidImportance.DEFAULT },
  { id: 'account', name: 'Account and security', importance: Notifications.AndroidImportance.HIGH },
];

/** Remembered on this phone, per account: push was turned off in the app, or the question was put off. */
const choiceKey = () => `matchify.push.${session.getState().user?.id ?? ''}`;

/** A sign-out still dropping the old token; a new registration waits for it, or it would lose its token too. */
let stopping: Promise<unknown> = Promise.resolve();

/**
 * on       registered
 * ask      not asked yet
 * off      turned off in the app, or "not now"
 * blocked  refused in Android; only Android's settings can change it
 * missing  this build has no Firebase configuration
 * failed   allowed, but Firebase or the API couldn't be reached; tried again when the app is next opened
 */
export type PushStatus = 'on' | 'ask' | 'off' | 'blocked' | 'missing' | 'failed';

export async function setUpPush(): Promise<void> {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
  });
  // Channels must exist before the permission question and before the first message.
  await Promise.all(
    CHANNELS.map(({ id, name, importance }) => Notifications.setNotificationChannelAsync(id, { name, importance, lightColor: '#b4471e' })),
  );
}

async function register(): Promise<PushStatus> {
  try {
    await stopping;
    const { data } = await Notifications.getDevicePushTokenAsync();
    await api.put('/notifications/devices', { token: String(data) });
    return 'on';
  } catch {
    return 'failed';
  }
}

/** Where things stand, registering this phone again if it should be on (tokens change; sessions too). */
export async function syncPush(): Promise<PushStatus> {
  if (!PUSH_BUILT_IN) return 'missing';
  const [choice, permission] = await Promise.all([AsyncStorage.getItem(choiceKey()).catch(() => null), Notifications.getPermissionsAsync()]);
  if (choice === 'off') return 'off';
  if (permission.granted) return register();
  return permission.canAskAgain ? 'ask' : 'blocked';
}

/** The person said yes in the app: now Android asks. */
export async function enablePush(): Promise<PushStatus> {
  if (!PUSH_BUILT_IN) return 'missing';
  await AsyncStorage.removeItem(choiceKey()).catch(() => undefined);
  const permission = await Notifications.requestPermissionsAsync();
  if (permission.granted) return register();
  return permission.canAskAgain ? 'ask' : 'blocked';
}

export async function disablePush(): Promise<PushStatus> {
  await api.delete('/notifications/devices/current');
  await AsyncStorage.setItem(choiceKey(), 'off').catch(() => undefined);
  return 'off';
}

/** "Not now" on the question in the app. Nothing is registered yet, so there is nothing to undo. */
export async function postponePush(): Promise<PushStatus> {
  await AsyncStorage.setItem(choiceKey(), 'off').catch(() => undefined);
  return 'off';
}

/**
 * On signing out. The server stops sending once the session has ended; this also drops the token on the phone, for a
 * sign-out the server only hears about later.
 */
export function stopPush(): void {
  if (!PUSH_BUILT_IN) return;
  stopping = Notifications.unregisterForNotificationsAsync().catch(() => undefined);
  void Notifications.dismissAllNotificationsAsync().catch(() => undefined);
}

/** Firebase replaced the token while the app is open. */
export function onNewToken(): () => void {
  if (!PUSH_BUILT_IN) return () => undefined;
  const subscription = Notifications.addPushTokenListener(({ data }) => {
    if (session.getState().status !== 'signedIn') return;
    void AsyncStorage.getItem(choiceKey())
      .then((choice) => (choice === 'off' ? undefined : api.put('/notifications/devices', { token: String(data) })))
      .catch(() => undefined);
  });
  return () => subscription.remove();
}

/** What the API attached to a message. Android hands it over differently when the app wasn't running. */
export function pushData(notification: Notifications.Notification): Record<string, unknown> {
  const { content, trigger } = notification.request;
  if (content.data && typeof content.data.path === 'string') return content.data;
  const remote = trigger && 'remoteMessage' in trigger ? trigger.remoteMessage?.data : undefined;
  return remote ?? content.data ?? {};
}
