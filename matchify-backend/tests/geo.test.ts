// Address search through OpenStreetMap Nominatim, proxied by the API. fetch is replaced by a fake: no request ever
// reaches the real service from the tests.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetGeoState } from '../src/geo/routes.js';
import { app, pool, register, request } from './helpers.js';

const place = (name: string, lat: string, lon: string, address: Record<string, string> = {}) => ({ display_name: name, lat, lon, address });
let fetchMock: ReturnType<typeof vi.fn>;
const realFetch = globalThis.fetch;

beforeEach(() => {
  resetGeoState();
  fetchMock = vi.fn();
  globalThis.fetch = fetchMock as unknown as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});
afterAll(async () => {
  await pool.end();
});

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as Response;

describe('GET /api/geo/search', () => {
  it('returns trimmed results in Pakistan, identifies itself, and caches repeated searches', async () => {
    const user = await register();
    fetchMock.mockResolvedValue(ok([place('F-7 Markaz, Islamabad, Pakistan', '33.7215012', '73.0560044', { suburb: 'F-7', city: 'Islamabad' }), { display_name: 'broken' }]));
    const auth = { Authorization: `Bearer ${user.token}` };
    const r = await request(app).get('/api/geo/search').query({ q: 'F-7 Markaz' }).set(auth);
    expect(r.status).toBe(200);
    expect(r.body).toEqual({
      results: [{ label: 'F-7 Markaz, Islamabad, Pakistan', lat: 33.721501, lng: 73.056004, area: 'F-7', city: 'Islamabad' }],
      attribution: '© OpenStreetMap contributors',
    });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toMatch(/^https:\/\/nominatim\.openstreetmap\.org\/search\?/);
    expect(String(url)).toMatch(/countrycodes=pk/);
    expect((init as RequestInit).headers).toMatchObject({ 'User-Agent': expect.stringMatching(/^Matchify\/1\.0 \(/) });
    // Same search again (any letter case): served from the cache.
    await request(app).get('/api/geo/search').query({ q: 'f-7 markaz' }).set(auth);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('needs a signed-in user and a real query', async () => {
    expect((await request(app).get('/api/geo/search').query({ q: 'Blue Area' })).status).toBe(401);
    const user = await register();
    expect((await request(app).get('/api/geo/search').query({ q: 'ab' }).set('Authorization', `Bearer ${user.token}`)).status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('a service outage is a clear 503, never a crash', async () => {
    const user = await register();
    fetchMock.mockRejectedValue(new Error('network down'));
    const r = await request(app).get('/api/geo/search').query({ q: 'G-11 Markaz' }).set('Authorization', `Bearer ${user.token}`);
    expect(r.status).toBe(503);
    expect(r.body.message).toMatch(/place the pin on the map/);
  });

  it('sends at most one request per second to the service', async () => {
    const user = await register();
    fetchMock.mockResolvedValue(ok([]));
    const auth = { Authorization: `Bearer ${user.token}` };
    const started = Date.now();
    await Promise.all([request(app).get('/api/geo/search').query({ q: 'first place' }).set(auth), request(app).get('/api/geo/search').query({ q: 'second place' }).set(auth)]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(Date.now() - started).toBeGreaterThanOrEqual(950);
  });
});

describe('GET /api/geo/reverse', () => {
  it('returns the address at a point, and validates coordinates', async () => {
    const user = await register();
    const auth = { Authorization: `Bearer ${user.token}` };
    fetchMock.mockResolvedValue(ok(place('Street 21, F-7/2, Islamabad', '33.72', '73.05', { neighbourhood: 'F-7/2', city: 'Islamabad' })));
    const r = await request(app).get('/api/geo/reverse').query({ lat: 33.72, lng: 73.05 }).set(auth);
    expect(r.status).toBe(200);
    expect(r.body.result).toMatchObject({ label: 'Street 21, F-7/2, Islamabad', area: 'F-7/2', city: 'Islamabad' });
    expect(String(fetchMock.mock.calls[0]![0])).toMatch(/\/reverse\?.*lat=33\.72.*lon=73\.05/);
    expect((await request(app).get('/api/geo/reverse').query({ lat: 120, lng: 73 }).set(auth)).status).toBe(400);
  });
});
