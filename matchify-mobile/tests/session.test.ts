import { api } from '@/api/client';
import { ApiError } from '@/api/http';
import { auth } from '@/auth/actions';
import { session } from '@/auth/session';
import { answer, calls, callsTo, offline, player, resetApi, sessionFor } from './support/api';

const { __store: store } = jest.requireMock('expo-secure-store') as { __store: Map<string, string> };
const saved = () => JSON.parse(store.get('matchify.session') ?? 'null');
const bearer = (n: number | string) => `Bearer access-${n}`;

/** An API whose access token `good` is the only one it accepts. */
const meWants = (good: string) =>
  answer('GET /auth/me', (c) => (c.headers.Authorization === good ? { json: player } : { status: 401, json: { message: 'Token expired' } }));

/** The app as opened again later: the refresh token is saved, the access token is gone. */
async function reopenApp() {
  store.set('matchify.session', JSON.stringify({ refreshToken: 'refresh-1', user: player }));
  await session.restore();
}

beforeEach(async () => {
  resetApi();
  answer('POST /auth/logout', { json: { success: true } });
  await session.signOut();
  store.clear();
  calls.length = 0;
});

describe('signing in', () => {
  it('uses the website’s endpoint as a mobile client and stores the session', async () => {
    answer('POST /auth/login', { json: sessionFor(1) });
    await auth.login('ahmed@gmail.com', 'Matchday2026');
    expect(session.getState()).toMatchObject({ status: 'signedIn', user: { id: '7' } });
    expect(calls[0]).toMatchObject({ body: { email: 'ahmed@gmail.com', password: 'Matchday2026', remember: true }, credentials: 'omit' });
    expect(calls[0]!.headers['X-Matchify-Client']).toBe('mobile');
    expect(calls[0]!.headers['User-Agent']).toBe('MatchifyApp/1.0.0 (Android 15; Alis Pixel 8)');
    expect(saved()).toEqual({ refreshToken: 'refresh-1', user: player });
  });

  it('never stores the password or the access token', async () => {
    answer('POST /auth/login', { json: sessionFor(1) });
    await auth.login('ahmed@gmail.com', 'Matchday2026');
    const everything = [...store.values()].join();
    expect(everything).not.toContain('Matchday2026');
    expect(everything).not.toContain('access-1');
  });

  it('a wrong password leaves the person signed out, with the server’s message', async () => {
    answer('POST /auth/login', { status: 401, json: { message: 'Invalid email or password.' } });
    await expect(auth.login('a@gmail.com', 'nope')).rejects.toMatchObject({ message: 'Invalid email or password.' });
    expect(session.getState().status).toBe('signedOut');
    expect(store.size).toBe(0);
  });
});

describe('keeping the session', () => {
  it('opens signed in from the saved session, without needing the network', async () => {
    await reopenApp();
    expect(session.getState()).toMatchObject({ status: 'signedIn', user: { id: '7' } });
    expect(calls).toHaveLength(0);
  });

  it('is signed out when nothing is saved or the saved data is damaged', async () => {
    await session.restore();
    expect(session.getState().status).toBe('signedOut');
    store.set('matchify.session', '{broken');
    await session.restore();
    expect(session.getState()).toMatchObject({ status: 'signedOut', ended: false });
  });

  it('gets a new access token when needed and saves the new refresh token', async () => {
    await reopenApp();
    answer('POST /auth/refresh', { json: sessionFor(2) });
    meWants(bearer(2));
    await expect(api.get('/auth/me')).resolves.toEqual(player);
    expect(callsTo('POST /auth/refresh')[0]!.body).toEqual({ refresh_token: 'refresh-1' });
    expect(saved().refreshToken).toBe('refresh-2');
  });

  it('renews once for many requests at the same time: a refresh token works once', async () => {
    await session.start(sessionFor(1));
    answer('POST /auth/refresh', async () => {
      await new Promise((r) => setTimeout(r, 10));
      return { json: sessionFor(2) };
    });
    meWants(bearer(2));
    await Promise.all(Array.from({ length: 6 }, () => api.get('/auth/me')));
    expect(callsTo('POST /auth/refresh')).toHaveLength(1);
  });

  it('asks again with the same token when the answer to a refresh got lost', async () => {
    await reopenApp();
    let tries = 0;
    answer('POST /auth/refresh', () => (++tries === 1 ? offline() : { json: sessionFor(2) }));
    meWants(bearer(2));
    await api.get('/auth/me');
    expect(callsTo('POST /auth/refresh').map((c) => c.body.refresh_token)).toEqual(['refresh-1', 'refresh-1']);
  });

  it('repeats a refused request once only', async () => {
    await session.start(sessionFor(1));
    answer('POST /auth/refresh', { json: sessionFor(2) });
    meWants('nothing is good enough');
    await expect(api.get('/auth/me')).rejects.toMatchObject({ status: 401 });
    expect(callsTo('GET /auth/me')).toHaveLength(2);
  });
});

describe('when a session can’t be renewed', () => {
  it.each([
    ['no connection', offline],
    ['a server error', () => ({ status: 500, json: { message: 'Oops' } })],
    ['too many requests', () => ({ status: 429, json: { message: 'Slow down' } })],
    ['a Wi-Fi login page', () => ({ status: 200, text: '<html>Sign in to Wi-Fi</html>' })],
    ['a proxy’s 401 page', () => ({ status: 401, text: '<html>Proxy</html>' })],
  ])('%s never signs anyone out', async (_name, handler) => {
    await reopenApp();
    answer('POST /auth/refresh', handler);
    await expect(api.get('/auth/me')).rejects.toBeInstanceOf(ApiError);
    expect(session.getState().status).toBe('signedIn');
    expect(saved().refreshToken).toBe('refresh-1');
  });

  it('signs out, says why and wipes the phone when the server ended the session', async () => {
    await reopenApp();
    answer('POST /auth/refresh', { status: 401, json: { message: 'Session expired.' } });
    await expect(api.get('/auth/me')).rejects.toMatchObject({ status: 401 });
    expect(session.getState()).toEqual({ status: 'signedOut', user: null, ended: true });
    expect(store.has('matchify.session')).toBe(false);
  });
});

describe('signing out', () => {
  it('clears the phone and ends the session on the server', async () => {
    await session.start(sessionFor(1));
    await auth.signOut();
    expect(session.getState()).toEqual({ status: 'signedOut', user: null, ended: false });
    expect(session.accessToken()).toBeNull();
    expect(store.size).toBe(0);
    expect(callsTo('POST /auth/logout')[0]!.body).toEqual({ refresh_token: 'refresh-1' });
  });

  it('works offline, and tells the server later', async () => {
    await session.start(sessionFor(1));
    answer('POST /auth/logout', offline);
    await auth.signOut();
    expect(session.getState().status).toBe('signedOut');
    expect(store.has('matchify.session')).toBe(false);
    answer('POST /auth/logout', { json: { success: true } });
    await session.flushRevocations();
    expect(callsTo('POST /auth/logout')).toHaveLength(2);
    expect(store.size).toBe(0);
  });

  it('does not keep asking about a token the server refuses', async () => {
    await session.start(sessionFor(1));
    answer('POST /auth/logout', { status: 400, json: { message: 'Bad token' } });
    await auth.signOut();
    expect(store.size).toBe(0);
  });

  it('ignores a refresh that was under way', async () => {
    await reopenApp();
    let respond!: () => void;
    answer('POST /auth/refresh', () => new Promise((r) => (respond = () => r({ json: sessionFor(2) }))));
    const request = api.get('/auth/me').catch((e: unknown) => e);
    await new Promise((r) => setTimeout(r, 0));
    await auth.signOut();
    respond();
    expect(await request).toMatchObject({ status: 401 });
    expect(session.getState().status).toBe('signedOut');
    expect(store.has('matchify.session')).toBe(false);
  });

  it('never repeats one person’s request as the next person on the phone', async () => {
    await session.start(sessionFor(1));
    answer('POST /bookings', async () => {
      await session.start(sessionFor('B', { ...player, id: '8' }));
      return { status: 401, json: { message: 'Token expired' } };
    });
    await expect(api.post('/bookings', { slot: 1 })).rejects.toMatchObject({ status: 401 });
    expect(callsTo('POST /bookings')).toHaveLength(1);
  });
});

describe('email confirmation', () => {
  it('asks the server who is confirmed instead of assuming it is the person signed in', async () => {
    await session.start(sessionFor(1, { ...player, email_verified: false }));
    answer('POST /auth/verify-email', { json: { message: 'Confirmed.' } });
    answer('GET /auth/me', { json: { ...player, email_verified: false } });
    await auth.verifyEmail('someone-elses-token');
    expect(session.getState().user?.email_verified).toBe(false);
    answer('GET /auth/me', { json: player });
    await auth.reloadUser();
    expect(session.getState().user?.email_verified).toBe(true);
    expect(saved().user.email_verified).toBe(true);
  });
});
