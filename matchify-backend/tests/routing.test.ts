// Road routes from a player to a venue (src/geo/routing.ts): OSRM for cars, Valhalla's motorcycle profile for bikes.
// fetch is replaced by a fake: these tests never reach a routing server. They check the request each engine is sent,
// how answers are shaped, that a bike answer only ever comes from the motorcycle profile (never the car route), caching,
// the one-request-per-second queue, privacy and failures. Local test database only.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { config } from '../src/config.js';
import { decodePolyline, resetRoutingState } from '../src/geo/routing.js';
import { app, pool, register, request, uniqueUser } from './helpers.js';

type Session = Awaited<ReturnType<typeof register>>;
const as = (s: Session) => ({ Authorization: `Bearer ${s.token}` });
const cfg = config as unknown as Record<string, unknown>;
const realFetch = globalThis.fetch;
let fetchMock: ReturnType<typeof vi.fn>;
let visible = '';
let noPin = '';
let hidden = '';
let owner: Session;

async function venue(owner: Session, admin: Session, name: string, approve = true): Promise<string> {
  const g = await request(app).post('/api/grounds').set(as(owner)).send({ name, description: 'Route test', address: 'Main Road', city: 'F-7, Islamabad', phone: '051 1112222', email: 'route@matchify.test', sportIds: ['sport_futsal'], status: 'active' });
  await request(app).post('/api/courts').set(as(owner)).send({ facilityId: g.body.id, name: 'Pitch 1', sportId: 'sport_futsal', courtType: 'Turf', isIndoor: 'indoor', capacity: '10', pricePerHour: '2500', description: '', status: 'active' });
  if (approve) expect((await request(app).patch(`/api/admin/facilities/${g.body.id}/review`).set(as(admin)).send({ decision: 'approved' })).status).toBe(200);
  return g.body.id as string;
}

beforeAll(async () => {
  let admin: Session;
  [owner, admin] = await Promise.all([register(uniqueUser({ role: 'ground_owner' })), register(uniqueUser())]);
  await pool.query(`INSERT INTO user_roles (user_id, role_id) SELECT $1, role_id FROM roles WHERE role_name = 'Admin'`, [admin.user.id]);
  visible = await venue(owner, admin, 'Route Arena');
  noPin = await venue(owner, admin, 'Pinless Arena');
  hidden = await venue(owner, admin, 'Unapproved Arena', false);
  await pool.query('UPDATE grounds SET latitude = 33.7215, longitude = 73.0560 WHERE ground_id = ANY($1)', [[visible, hidden]]);
  await pool.query('UPDATE grounds SET latitude = NULL, longitude = NULL WHERE ground_id = $1', [noPin]);
});
beforeEach(() => {
  resetRoutingState();
  fetchMock = vi.fn();
  globalThis.fetch = fetchMock as unknown as typeof fetch;
});
const defaults = { ROUTING: 'on', OSRM_URL: 'https://router.project-osrm.org', VALHALLA_URL: 'https://valhalla1.openstreetmap.de' };
afterEach(() => {
  globalThis.fetch = realFetch;
  Object.assign(cfg, defaults);
});
afterAll(async () => {
  await pool.end();
});

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as Response;
const osrmOk = (distance = 5234.6, duration = 611.2) =>
  ok({ code: 'Ok', routes: [{ distance, duration, geometry: { coordinates: [[73.05, 33.69], [73.0560, 33.7215]] } }] });
const from = { fromLat: '33.690012345', fromLng: '73.050098765' };
const route = (q: Record<string, string>) => request(app).get('/api/geo/route').query(q);

// A fake answer for each engine, by URL.
const valhallaOk = (km = 4.812, seconds = 540.4) =>
  ok({ trip: { status: 0, summary: { length: km, time: seconds }, legs: [{ shape: '_izlhA~rlgdF_{geC~ywl@_kwzCn`{nI' }] } });
function engines(osrm: () => unknown = osrmOk, valhalla: () => unknown = valhallaOk) {
  fetchMock.mockImplementation(async (url: string) => (String(url).includes('valhalla') ? valhalla() : osrm()));
}

describe('GET /api/geo/route: car by OSRM', () => {
  it('gives the car road distance and time, open to guests, with the path as [lat, lng]', async () => {
    engines();
    const r = await route({ facility: visible, mode: 'car', ...from });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({
      mode: 'car', provider: 'osrm', distanceMeters: 5235, durationSeconds: 611, traffic: false,
      path: [[33.69, 73.05], [33.7215, 73.056]], destination: { lat: 33.7215, lng: 73.056 },
      attribution: 'Route © OSRM, map data © OpenStreetMap contributors',
    });
    const [url, init] = fetchMock.mock.calls[0]! as [string, RequestInit];
    // The start point is rounded to about 11 m before it leaves Matchify; the venue's pin comes from the database.
    expect(url).toContain('https://router.project-osrm.org/route/v1/driving/73.0501,33.69;73.056,33.7215?');
    expect(url).not.toContain('73.050098765');
    // Public-server policy: an identifying User-Agent, no keys.
    expect(init.headers).toMatchObject({ 'User-Agent': expect.stringMatching(/^Matchify\/1\.0 \(/) });
    expect(JSON.stringify(init)).not.toMatch(/key/i);
  });

  it('nearby start points within the rounding share one cached answer', async () => {
    engines();
    await route({ facility: visible, mode: 'car', fromLat: '33.69001', fromLng: '73.05001' });
    await route({ facility: visible, mode: 'car', fromLat: '33.69002', fromLng: '73.05002' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('an outage, a timeout, an error status or a bad answer is a clear 503, never a crash or an invented figure', async () => {
    for (const failure of [
      () => fetchMock.mockRejectedValueOnce(new Error('network down')),
      () => fetchMock.mockRejectedValueOnce(Object.assign(new Error('timed out'), { name: 'TimeoutError' })),
      () => fetchMock.mockResolvedValueOnce({ ok: false, status: 502, json: async () => { throw new SyntaxError('html'); } } as unknown as Response),
      () => fetchMock.mockResolvedValueOnce({ ok: true, status: 200, json: async () => { throw new SyntaxError('bad'); } } as unknown as Response),
      () => fetchMock.mockResolvedValueOnce(ok({ code: 'Ok', routes: [{}] })),
    ]) {
      resetRoutingState();
      failure();
      const r = await route({ facility: visible, mode: 'car', ...from });
      expect(r.status).toBe(503);
      expect(r.body).toEqual({ message: expect.stringMatching(/Car distance and travel time aren’t available/), errors: { reason: 'provider_unavailable' } });
    }
  });

  it('no road between the points is a 422 the page can explain', async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 400, json: async () => ({ code: 'NoRoute', routes: [] }) } as Response);
    const r = await route({ facility: visible, mode: 'car', ...from });
    expect(r.status).toBe(422);
    expect(r.body.errors.reason).toBe('no_route');
  });
});

describe('GET /api/geo/route: bike by Valhalla’s motorcycle profile', () => {
  it('asks Valhalla for a motorcycle route and returns its own distance, time and path (precision 6)', async () => {
    engines();
    const bike = await route({ facility: visible, mode: 'bike', ...from });
    expect(bike.status).toBe(200);
    expect(bike.body).toEqual({
      mode: 'bike', provider: 'valhalla', distanceMeters: 4812, durationSeconds: 540, traffic: false,
      path: [[38.5, -120.2], [40.7, -120.95], [43.252, -126.453]], destination: { lat: 33.7215, lng: 73.056 },
      attribution: 'Motorcycle route © Valhalla, map data © OpenStreetMap contributors',
    });
    const [url, init] = fetchMock.mock.calls[0]! as [string, RequestInit];
    expect(url).toBe('https://valhalla1.openstreetmap.de/route');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({
      locations: [{ lat: 33.69, lon: 73.0501 }, { lat: 33.7215, lon: 73.056 }], costing: 'motorcycle', units: 'kilometers', directions_type: 'none',
    });
  });

  it('never falls back to the car route: Valhalla down means no bike figure, and OSRM is not asked', async () => {
    engines(osrmOk, () => { throw new Error('valhalla down'); });
    const r = await route({ facility: visible, mode: 'bike', ...from });
    expect(r.status).toBe(503);
    expect(r.body.message).toMatch(/no bike estimate is shown/);
    expect(fetchMock.mock.calls.every(([u]) => String(u).includes('valhalla'))).toBe(true);
    // Car still works on its own.
    expect((await route({ facility: visible, mode: 'car', ...from })).status).toBe(200);
  });

  it('Valhalla’s "no path" errors are a 422; its other errors a 503', async () => {
    for (const [code, status] of [[442, 422], [171, 422], [150, 503]] as const) {
      resetRoutingState();
      engines(osrmOk, () => ({ ok: false, status: 400, json: async () => ({ error_code: code, error: 'x', status_code: 400 }) }));
      expect((await route({ facility: visible, mode: 'bike', ...from })).status).toBe(status);
    }
  });

  it('switching Bike/Car back and forth is served from the cache', async () => {
    engines();
    for (const mode of ['bike', 'car', 'bike', 'car']) await route({ facility: visible, mode, ...from });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('sends at most one request per second to each routing server', async () => {
    engines();
    const t0 = Date.now();
    await route({ facility: visible, mode: 'bike', fromLat: '33.60', fromLng: '73.00' });
    await route({ facility: visible, mode: 'bike', fromLat: '33.61', fromLng: '73.01' });
    expect(Date.now() - t0).toBeGreaterThanOrEqual(950);
  });
});

describe('GET /api/geo/route settings', () => {
  it('an empty VALHALLA_URL turns bike off (503, nobody called) and leaves car working; ROUTING=off turns both off', async () => {
    engines();
    cfg.VALHALLA_URL = '';
    const bike = await route({ facility: visible, mode: 'bike', ...from });
    expect(bike.status).toBe(503);
    expect(bike.body.errors.reason).toBe('routing_off');
    expect(fetchMock).not.toHaveBeenCalled();
    expect((await route({ facility: visible, mode: 'car', ...from })).status).toBe(200);
    cfg.ROUTING = 'off';
    expect((await route({ facility: visible, mode: 'car', ...from })).body.errors.reason).toBe('routing_off');
  });

  it('can point at self-hosted servers', async () => {
    engines();
    Object.assign(cfg, { OSRM_URL: 'http://osrm.internal:5000/', VALHALLA_URL: 'http://valhalla.internal:8002' });
    await route({ facility: visible, mode: 'car', ...from });
    await route({ facility: visible, mode: 'bike', ...from });
    expect(String(fetchMock.mock.calls[0]![0])).toMatch(/^http:\/\/osrm\.internal:5000\/route\/v1\/driving\//);
    expect(String(fetchMock.mock.calls[1]![0])).toBe('http://valhalla.internal:8002/route');
  });
});

describe('GET /api/geo/route input and access', () => {
  it('rejects bad coordinates, a bad mode, extra fields and missing fields with 400, before any request', async () => {
    for (const q of [
      { facility: visible, mode: 'car', fromLat: '91', fromLng: '73' },
      { facility: visible, mode: 'car', fromLat: '33', fromLng: '-181' },
      { facility: visible, mode: 'car', fromLat: 'abc', fromLng: '73' },
      { facility: visible, mode: 'walk', ...from },
      { facility: visible, mode: 'car', fromLat: '33.6' },
      { facility: visible, mode: 'car', ...from, toLat: '0', toLng: '0' },
    ]) {
      expect((await route(q as Record<string, string>)).status).toBe(400);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('only routes to a venue players can see; a venue without a pin is a 409 that says so', async () => {
    expect((await route({ facility: hidden, mode: 'car', ...from })).status).toBe(404);
    expect((await route({ facility: '999999999', mode: 'car', ...from })).status).toBe(404);
    expect((await route({ facility: '1 OR 1=1', mode: 'car', ...from })).status).toBe(404);
    const pinless = await route({ facility: noPin, mode: 'car', ...from });
    expect(pinless.status).toBe(409);
    expect(pinless.body.errors.reason).toBe('no_location');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('is rate limited per client', async () => {
    fetchMock.mockResolvedValue(osrmOk());
    cfg.RATE_LIMIT = true;
    try {
      let last = 0;
      for (let i = 0; i < 61; i++) last = (await route({ facility: visible, mode: 'car', ...from })).status;
      expect(last).toBe(429);
    } finally {
      cfg.RATE_LIMIT = false;
    }
  });
});

describe('owner location management', () => {
  const base = { name: 'Pin Test Arena', description: '', address: 'Street 4', city: 'F-7, Islamabad', phone: '051 1112222', email: 'pin@matchify.test', sportIds: ['sport_futsal'], status: 'active' };

  it('saves, moves and clears a pin; refuses half a pin and out-of-range values', async () => {
    for (const bad of [{ latitude: 33.7 }, { longitude: 73.05 }, { latitude: 91, longitude: 73 }, { latitude: 33, longitude: 181 }, { latitude: 'north', longitude: 73 }]) {
      expect((await request(app).post('/api/grounds').set(as(owner)).send({ ...base, ...bad })).status).toBe(400);
    }
    const made = await request(app).post('/api/grounds').set(as(owner)).send({ ...base, latitude: 33.72151, longitude: 73.05604 });
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({ latitude: 33.72151, longitude: 73.05604 });
    const moved = await request(app).put(`/api/grounds/${made.body.id}`).set(as(owner)).send({ ...base, latitude: '33.6844', longitude: '73.0479' });
    expect(moved.status).toBe(200);
    expect(moved.body).toMatchObject({ latitude: 33.6844, longitude: 73.0479 });
    const cleared = await request(app).put(`/api/grounds/${made.body.id}`).set(as(owner)).send({ ...base, latitude: '', longitude: '' });
    expect(cleared.status).toBe(200);
    expect(cleared.body.latitude).toBeUndefined();
    const { rows } = await pool.query('SELECT latitude, longitude FROM grounds WHERE ground_id = $1', [made.body.id]);
    expect(rows[0]).toEqual({ latitude: null, longitude: null });
  });

  it('another owner cannot move someone else’s pin', async () => {
    const other = await register(uniqueUser({ role: 'ground_owner' }));
    const r = await request(app).put(`/api/grounds/${visible}`).set(as(other)).send({ ...base, latitude: 0, longitude: 0 });
    expect(r.status).toBe(404);
    expect((await pool.query('SELECT latitude::float AS lat FROM grounds WHERE ground_id = $1', [visible])).rows[0].lat).toBe(33.7215);
  });
});

describe('decodePolyline', () => {
  it('decodes the format’s documented example, at precision 5 and 6', () => {
    expect(decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@')).toEqual([[38.5, -120.2], [40.7, -120.95], [43.252, -126.453]]);
    expect(decodePolyline('_izlhA~rlgdF_{geC~ywl@_kwzCn`{nI', 6)).toEqual([[38.5, -120.2], [40.7, -120.95], [43.252, -126.453]]);
    expect(decodePolyline('')).toEqual([]);
  });
});
