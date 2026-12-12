/*
 * The app's own sign-in code against a real Matchify API. Skipped unless LIVE_API_URL is set:
 *   LIVE_API_URL=http://localhost:4000/api npx jest tests/live
 * Use a development API: it creates an account every time.
 */
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { AuthUser } from '@/api/types';

/** Jest for React Native replaces fetch with a stub; this one really asks. */
const realFetch = (address: string, init: { method: string; headers: Record<string, string>; body?: string }) =>
  new Promise((done, failed) => {
    const open = address.startsWith('https:') ? httpsRequest : httpRequest;
    const sent = open(address, { method: init.method, headers: init.headers }, (res) => {
      let text = '';
      res.setEncoding('utf8').on('data', (part: string) => (text += part));
      res.on('end', () => done({ status: res.statusCode, ok: res.statusCode! < 400, text: async () => text }));
    });
    sent.on('error', failed).end(init.body);
  });

const url = process.env.LIVE_API_URL;
const when = url ? describe : describe.skip;

when('against a real API', () => {
  beforeAll(() => void (globalThis.fetch = realFetch as unknown as typeof fetch));
  process.env.EXPO_PUBLIC_API_URL = url;
  const { auth } = require('@/auth/actions') as typeof import('@/auth/actions');
  const { session } = require('@/auth/session') as typeof import('@/auth/session');
  const { api } = require('@/api/client') as typeof import('@/api/client');
  const { __store: store } = jest.requireMock('expo-secure-store') as { __store: Map<string, string> };
  const saved = () => JSON.parse(store.get('matchify.session') ?? '{}').refreshToken as string | undefined;

  const n = String(Date.now()).slice(-7);
  const email = `app.live.${n}@gmail.com`;
  const person = { fullName: 'Live Test', email, phone: `0300${n}`, password: 'Matchday2026', role: 'player' };

  it('signs up and is signed in', async () => {
    await auth.register(person);
    expect(session.getState()).toMatchObject({ status: 'signedIn', user: { email, role: 'player', email_verified: false } });
  });

  it('refuses the same email again, on its field', async () => {
    await expect(auth.register({ ...person, phone: `0301${n}` })).rejects.toMatchObject({ status: 409, fromApi: true });
  });

  it('renews the session as after reopening the app, with a new refresh token each time', async () => {
    const before = saved();
    await session.restore();
    expect(await session.refresh()).toBe('ok');
    expect(saved()).toBeTruthy();
    expect(saved()).not.toBe(before);
    expect((await api.get<AuthUser>('/auth/me')).email).toBe(email);
  });

  it('shows this phone in the signed-in devices', async () => {
    const devices = await api.get<{ device: string; current: boolean }[]>('/auth/sessions');
    expect(devices).toHaveLength(1);
    expect(devices[0]).toMatchObject({ current: true });
    expect(devices[0]!.device).toMatch(/Pixel 8/);
  });

  it('registers for push, changes the password and stays signed in', async () => {
    await api.put('/notifications/devices', { token: `live-test-token-${n}-${'x'.repeat(120)}` });
    await auth.changePassword(person.password, 'Matchday2027');
    expect((await api.get<AuthUser>('/auth/me')).email).toBe(email);
  });

  it('signing out ends the session on the server', async () => {
    const token = saved()!;
    await auth.signOut();
    expect(store.size).toBe(0);
    const again = await fetch(`${url}/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Matchify-Client': 'mobile' },
      body: JSON.stringify({ refresh_token: token }),
    });
    expect(again.status).toBe(401);
  });

  it('signs in with the new password only', async () => {
    await expect(auth.login(email, person.password)).rejects.toMatchObject({ status: 401 });
    await auth.login(email, 'Matchday2027');
    expect(session.getState().status).toBe('signedIn');
    await auth.signOut();
  });
});
