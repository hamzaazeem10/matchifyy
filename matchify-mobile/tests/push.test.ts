import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { session } from '@/auth/session';
import { disablePush, enablePush, onNewToken, postponePush, pushData, setUpPush, stopPush, syncPush } from '@/push/push';
import { answer, callsTo, offline, player, resetApi, sessionFor } from './support/api';

jest.mock('@/lib/config', () => ({ ...jest.requireActual('@/lib/config'), PUSH_BUILT_IN: true }));
const phone = jest.mocked(Notifications);
const allow = (granted: boolean, canAskAgain = true) => {
  phone.getPermissionsAsync.mockResolvedValue({ granted, canAskAgain } as never);
  phone.requestPermissionsAsync.mockResolvedValue({ granted, canAskAgain } as never);
};
const REGISTER = 'PUT /notifications/devices';

beforeEach(async () => {
  jest.clearAllMocks();
  resetApi();
  await AsyncStorage.clear();
  await session.start(sessionFor(1));
  phone.getDevicePushTokenAsync.mockResolvedValue({ type: 'android', data: 'fcm-token' } as never);
  answer(REGISTER, { json: { success: true } });
  answer('DELETE /notifications/devices/current', { json: { success: true } });
});

it('creates the channels the API sends to', async () => {
  await setUpPush();
  expect(phone.setNotificationChannelAsync.mock.calls.map((c) => c[0])).toEqual(['bookings', 'matches', 'suggestions', 'account']);
});

it('does not ask Android, or register, before the person says yes', async () => {
  allow(false);
  expect(await syncPush()).toBe('ask');
  expect(phone.requestPermissionsAsync).not.toHaveBeenCalled();
  expect(callsTo(REGISTER)).toHaveLength(0);
});

it('registers this phone’s Firebase token after a yes, and again at every start', async () => {
  allow(true);
  expect(await enablePush()).toBe('on');
  expect(await syncPush()).toBe('on');
  expect(callsTo(REGISTER).map((c) => c.body)).toEqual([{ token: 'fcm-token' }, { token: 'fcm-token' }]);
});

it('says so when Android blocks it for good, or the API can’t be reached', async () => {
  allow(false, false);
  expect(await enablePush()).toBe('blocked');
  allow(true);
  answer(REGISTER, offline);
  expect(await syncPush()).toBe('failed');
});

it('remembers "not now" and "off" for this account only', async () => {
  allow(true);
  expect(await postponePush()).toBe('off');
  expect(await syncPush()).toBe('off');
  expect(callsTo(REGISTER)).toHaveLength(0);
  await session.start(sessionFor('B', { ...player, id: '8' }));
  expect(await syncPush()).toBe('on');
});

it('turning it off tells the server first: if that fails it is still on', async () => {
  answer('DELETE /notifications/devices/current', offline);
  await expect(disablePush()).rejects.toBeDefined();
  allow(true);
  expect(await syncPush()).toBe('on');
});

it('the next person’s registration waits until the last token is dropped', async () => {
  allow(true);
  const order: string[] = [];
  phone.unregisterForNotificationsAsync.mockImplementation(async () => {
    await new Promise((r) => setTimeout(r, 10));
    order.push('dropped');
  });
  phone.getDevicePushTokenAsync.mockImplementation(async () => {
    order.push('token');
    return { type: 'android', data: 'new' } as never;
  });
  stopPush();
  await syncPush();
  expect(order).toEqual(['dropped', 'token']);
  expect(phone.dismissAllNotificationsAsync).toHaveBeenCalled();
});

it('sends a replaced token, unless push is off', async () => {
  phone.addPushTokenListener.mockReturnValue({ remove: jest.fn() } as never);
  onNewToken();
  const listener = phone.addPushTokenListener.mock.calls[0]![0] as (t: { data: string }) => void;
  listener({ data: 'replaced' });
  await new Promise((r) => setTimeout(r, 5));
  expect(callsTo(REGISTER)[0]!.body).toEqual({ token: 'replaced' });
  await postponePush();
  listener({ data: 'again' });
  await new Promise((r) => setTimeout(r, 5));
  expect(callsTo(REGISTER)).toHaveLength(1);
});

it('reads the link of a message whether or not the app was running', () => {
  const message = (content: object, trigger: object | null) => ({ request: { content, trigger } }) as never;
  expect(pushData(message({ data: { path: '/matches/5' } }, null)).path).toBe('/matches/5');
  expect(pushData(message({ data: {} }, { type: 'push', remoteMessage: { data: { path: '/wallet' } } })).path).toBe('/wallet');
  expect(pushData(message({ data: null }, null))).toEqual({});
});
