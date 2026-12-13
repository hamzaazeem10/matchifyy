import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, ApiRequestError } from '@/services/api';
import { sessionStore } from '@/services/sessionStore';

const respond = (status: number, body?: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const user = { id: '7', full_name: 'Saad Ahmed', email: 'saad@matchify.pk', role: 'player' as const };

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
});

describe('session storage', () => {
  it('sends the token of a session that is not remembered (kept in sessionStorage)', async () => {
    sessionStore.save({ user, token: 'tab-only-token' }, false);
    const fetchMock = vi.fn().mockResolvedValue(respond(200, {}));
    vi.stubGlobal('fetch', fetchMock);

    await api.get('/users/me');
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer tab-only-token');
    expect(fetchMock.mock.calls[0][1].credentials).toBe('include');
    expect(localStorage.getItem('matchify_token')).toBeNull();
  });

  it('keeps a refreshed token in memory only, and the profile where the session is', () => {
    sessionStore.save({ user, token: 'old' }, false);
    sessionStore.replace('new', { ...user, full_name: 'Saad A.' });
    expect(sessionStore.get()).toEqual({ user: { ...user, full_name: 'Saad A.' }, token: 'new' });
    expect(localStorage.getItem('matchify_session')).toBeNull();
    // The token never reaches Web Storage, where an injected script could read it.
    expect(sessionStorage.getItem('matchify_token')).toBeNull();
    expect(sessionStorage.getItem('matchify_session')).not.toContain('new');
  });

  it('moves a token left in storage by an older version into memory, and drops it once signed out elsewhere', () => {
    sessionStore.clear(); // nothing in memory from an earlier test
    localStorage.setItem('matchify_session', JSON.stringify({ user, token: 'legacy' }));
    expect(sessionStore.getToken()).toBe('legacy');
    expect(localStorage.getItem('matchify_session')).not.toContain('legacy');
    localStorage.clear(); // e.g. signed out in another tab
    expect(sessionStore.getToken()).toBeNull();
  });
});

describe('expired access token', () => {
  it('refreshes once and retries the original request', async () => {
    sessionStore.save({ user, token: 'expired' }, true);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(respond(401, { message: 'Your session has ended.' }))
      .mockResolvedValueOnce(respond(200, { token: 'fresh', user }))
      .mockResolvedValueOnce(respond(200, { ok: true }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(api.get('/bookings')).resolves.toEqual({ ok: true });

    expect(fetchMock.mock.calls[1][0]).toBe('/api/auth/refresh');
    expect(fetchMock.mock.calls[1][1]).toMatchObject({ method: 'POST', credentials: 'include' });
    expect(fetchMock.mock.calls[2][1].headers.Authorization).toBe('Bearer fresh');
    expect(sessionStore.getToken()).toBe('fresh');
  });

  it('shares one refresh between requests that fail at the same time', async () => {
    sessionStore.save({ user, token: 'expired' }, true);
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      if (url === '/api/auth/refresh') return respond(200, { token: 'fresh', user });
      const auth = (init.headers as Record<string, string>).Authorization;
      return auth === 'Bearer fresh' ? respond(200, { url }) : respond(401, {});
    });
    vi.stubGlobal('fetch', fetchMock);

    await Promise.all([api.get('/a'), api.get('/b'), api.get('/c')]);
    expect(fetchMock.mock.calls.filter(([url]) => url === '/api/auth/refresh')).toHaveLength(1);
  });

  it('ends the session and tells the app when the refresh is refused', async () => {
    sessionStore.save({ user, token: 'expired' }, true);
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce(respond(401, { message: 'Your session has ended. Please sign in again.' }))
        .mockResolvedValueOnce(respond(401, { message: 'Your session has ended. Please sign in again.' }))
    );
    const onExpired = vi.fn();
    const stop = sessionStore.onExpired(onExpired);

    const error = await api.get('/bookings').catch((e: unknown) => e);
    stop();

    expect(error).toBeInstanceOf(ApiRequestError);
    expect((error as ApiRequestError).statusCode).toBe(401);
    expect(onExpired).toHaveBeenCalledTimes(1);
    expect(sessionStore.get()).toBeNull();
    expect(sessionStore.consumeExpiredFlag()).toBe(true);
    expect(sessionStore.consumeExpiredFlag()).toBe(false); // shown once
  });

  it('does not try to refresh after a failed sign-in', async () => {
    sessionStore.save({ user, token: 'some-token' }, true);
    const fetchMock = vi.fn().mockResolvedValue(respond(401, { message: 'Invalid email or password.' }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(api.post('/auth/login', {})).rejects.toThrow('Invalid email or password.');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sessionStore.get()).not.toBeNull();
  });

  it('does not try to refresh when signed out', async () => {
    const fetchMock = vi.fn().mockResolvedValue(respond(401, {}));
    vi.stubGlobal('fetch', fetchMock);
    await expect(api.get('/users/me')).rejects.toBeInstanceOf(ApiRequestError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('after a reload (signed in, no access token in memory yet)', () => {
  /** A profile in storage but no token in memory: what the app has right after the page reloads. */
  function reloaded() {
    sessionStore.clear();
    localStorage.setItem('matchify_session', JSON.stringify({ user }));
  }

  it('signs out and sends the person to sign-in when the server has ended the session', async () => {
    reloaded();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(respond(401, { message: 'Your session has ended. Please sign in again.' })) // refresh
      .mockResolvedValueOnce(respond(401, { message: 'Your session has ended. Please sign in again.' })); // request
    vi.stubGlobal('fetch', fetchMock);
    const onExpired = vi.fn();
    const stop = sessionStore.onExpired(onExpired);

    await expect(api.get('/users/me')).rejects.toBeInstanceOf(ApiRequestError);
    stop();

    expect(fetchMock.mock.calls[0][0]).toBe('/api/auth/refresh');
    expect(onExpired).toHaveBeenCalledTimes(1);
    expect(sessionStore.get()).toBeNull();
    expect(sessionStore.consumeExpiredFlag()).toBe(true);
  });

  it('keeps the session when the server simply can’t be reached', async () => {
    reloaded();
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    const onExpired = vi.fn();
    const stop = sessionStore.onExpired(onExpired);

    await expect(api.get('/users/me')).rejects.toThrow();
    stop();

    expect(onExpired).not.toHaveBeenCalled();
    expect(sessionStore.get()?.user).toEqual(user);
  });
});

