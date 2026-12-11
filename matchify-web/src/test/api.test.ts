import { afterEach, describe, expect, it, vi } from 'vitest';
import { sessionStore } from '@/services/sessionStore';
import { api, ApiRequestError } from '@/services/api';

const respond = (status: number, body?: unknown) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const stubFetch = (res: Response) => {
  const fetchMock = vi.fn().mockResolvedValue(res);
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('API client', () => {
  it('sends the token, JSON headers, and only the query parameters that have a value', async () => {
    sessionStore.save({ user: { id: '1', full_name: 'Saad Ahmed', email: 's@gmail.com', role: 'player' }, token: 'abc123' }, true);
    const fetchMock = stubFetch(respond(200, { ok: true }));
    await api.get('/bookings', { params: { page: 2, search: undefined, onlyPaid: false } });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/bookings?page=2&onlyPaid=false'); // undefined is dropped, false is kept
    expect(init.method).toBe('GET');
    expect(init.headers).toMatchObject({ Authorization: 'Bearer abc123', 'Content-Type': 'application/json' });
  });

  it('sends no Authorization header when signed out', async () => {
    const fetchMock = stubFetch(respond(200, {}));
    await api.get('/public');
    expect(fetchMock.mock.calls[0][1].headers).not.toHaveProperty('Authorization');
  });

  it('serialises request bodies for each method', async () => {
    for (const [call, method] of [
      [() => api.post('/x', { a: 1 }), 'POST'],
      [() => api.put('/x', { a: 1 }), 'PUT'],
      [() => api.patch('/x', { a: 1 }), 'PATCH'],
    ] as const) {
      const fetchMock = stubFetch(respond(200, { done: true }));
      expect(await call()).toEqual({ done: true });
      expect(fetchMock.mock.calls[0][1]).toMatchObject({ method, body: '{"a":1}' });
    }
  });

  it('returns nothing, instead of crashing, for a 204 No Content (typical for DELETE)', async () => {
    stubFetch(new Response(null, { status: 204 }));
    await expect(api.delete('/bookings/1')).resolves.toBeUndefined();
    stubFetch(respond(200)); // an empty 200 body too
    await expect(api.get('/ping')).resolves.toBeUndefined();
  });

  it('turns an error response into an ApiRequestError carrying the server’s message and status', async () => {
    stubFetch(respond(409, { message: 'That slot was just booked by someone else.' }));
    await expect(api.post('/bookings', {})).rejects.toMatchObject({ name: 'ApiRequestError', message: 'That slot was just booked by someone else.', statusCode: 409 });
    await expect(api.post('/bookings', {})).rejects.toBeInstanceOf(ApiRequestError);
  });

  it('falls back to a generic message when the error body is not JSON', async () => {
    stubFetch(new Response('<html>Bad gateway</html>', { status: 502 }));
    await expect(api.get('/anything')).rejects.toMatchObject({ message: 'Request failed with status 502', statusCode: 502 });
  });
});
