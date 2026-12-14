// Road routes from a player to a venue (src/geo/routing.ts). fetch is replaced by a fake: these tests never reach
// Google or OSRM. They check the request each provider is sent, how answers are shaped and labelled (a car-only
// provider must never be shown as a motorcycle route), caching, privacy and failures. Local test database only.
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
  cfg.ROUTING_PROVIDER = 'auto';
  cfg.GOOGLE_ROUTES_API_KEY = '';
});
afterEach(() => {
  globalThis.fetch = realFetch;
  cfg.ROUTING_PROVIDER = 'auto';
  cfg.GOOGLE_ROUTES_API_KEY = '';
});
afterAll(async () => {
  await pool.end();
});

const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as Response;
const osrmOk = (distance = 5234.6, duration = 611.2) =>
  ok({ code: 'Ok', routes: [{ distance, duration, geometry: { coordinates: [[73.05, 33.69], [73.0560, 33.7215]] } }] });
const from = { fromLat: '33.690012345', fromLng: '73.050098765' };
const route = (q: Record<string, string>) => request(app).get('/api/geo/route').query(q);

describe('GET /api/geo/route with OSRM (no Google key)', () => {
  it('gives the real car road distance and time, open to guests, with the path as [lat, lng]', async () => {
    fetchMock.mockResolvedValue(osrmOk());
    const r = await route({ facility: visible, mode: 'car', ...from });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      mode: 'car', provider: 'osrm', distanceMeters: 5235, durationSeconds: 611, approximate: false, note: null, traffic: false,
      path: [[33.69, 73.05], [33.7215, 73.056]], destination: { lat: 33.7215, lng: 73.056 },
    });
    const url = String(fetchMock.mock.calls[0]![0]);
    // The start point is rounded to about 11 m before it leaves Matchify; the venue's pin comes from the database.
    expect(url).toContain('/route/v1/driving/73.0501,33.69;73.056,33.7215?');
    expect(url).not.toContain('73.050098765');
  });

  it('bike mode never passes the car route off as a motorcycle route: it is flagged approximate, with a note', async () => {
    fetchMock.mockResolvedValue(osrmOk());
    const bike = await route({ facility: visible, mode: 'bike', ...from });
    expect(bike.status).toBe(200);
    expect(bike.body).toMatchObject({ mode: 'bike', provider: 'osrm', approximate: true, distanceMeters: 5235, durationSeconds: 611 });
    expect(bike.body.note).toMatch(/Approximate: motorcycle routing isn’t available/);
    // The car answer is now cached: switching to car (and back) sends nothing more to the provider.
    expect((await route({ facility: visible, mode: 'car', ...from })).body.approximate).toBe(false);
    await route({ facility: visible, mode: 'bike', ...from });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('nearby start points within the rounding share one cached answer', async () => {
    fetchMock.mockResolvedValue(osrmOk());
    await route({ facility: visible, mode: 'car', fromLat: '33.69001', fromLng: '73.05001' });
    await route({ facility: visible, mode: 'car', fromLat: '33.69002', fromLng: '73.05002' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('a provider outage, a timeout or an error status is a clear 503, never a crash or an invented figure', async () => {
    for (const failure of [
      () => fetchMock.mockRejectedValueOnce(new Error('network down')),
      () => fetchMock.mockRejectedValueOnce(Object.assign(new Error('timed out'), { name: 'TimeoutError' })),
      () => fetchMock.mockResolvedValueOnce({ ok: false, status: 502, json: async () => ({}) } as Response),
      () => fetchMock.mockResolvedValueOnce({ ok: true, status: 200, json: async () => { throw new SyntaxError('bad'); } } as unknown as Response),
    ]) {
      resetRoutingState();
      failure();
      const r = await route({ facility: visible, mode: 'car', ...from });
      expect(r.status).toBe(503);
      expect(r.body).toEqual({ message: expect.stringMatching(/Google Maps directions still work/), errors: { reason: 'provider_unavailable' } });
    }
  });

  it('no road between the points is a 422 the page can explain', async () => {
    fetchMock.mockResolvedValue(ok({ code: 'NoRoute', routes: [] }));
    const r = await route({ facility: visible, mode: 'car', ...from });
    expect(r.status).toBe(422);
    expect(r.body.errors.reason).toBe('no_route');
  });
});

describe('GET /api/geo/route with Google (key set)', () => {
  beforeEach(() => {
    cfg.GOOGLE_ROUTES_API_KEY = 'test-key';
  });

  it('asks for a real TWO_WHEELER route for bike and DRIVE for car, without traffic, and labels neither approximate', async () => {
    fetchMock.mockImplementation(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      return ok({ routes: [{ distanceMeters: body.travelMode === 'TWO_WHEELER' ? 4800 : 5200, duration: body.travelMode === 'TWO_WHEELER' ? '540s' : '600s', polyline: { encodedPolyline: '_p~iF~ps|U_ulLnnqC' } }] });
    });
    const bike = await route({ facility: visible, mode: 'bike', ...from });
    const car = await route({ facility: visible, mode: 'car', ...from });
    expect(bike.body).toMatchObject({ mode: 'bike', provider: 'google', distanceMeters: 4800, durationSeconds: 540, approximate: false, note: null, traffic: false });
    expect(car.body).toMatchObject({ mode: 'car', provider: 'google', distanceMeters: 5200, durationSeconds: 600, approximate: false });
    expect(bike.body.path).toEqual([[38.5, -120.2], [40.7, -120.95]]);
    const [url, init] = fetchMock.mock.calls[0]! as [string, RequestInit];
    expect(url).toBe('https://routes.googleapis.com/directions/v2:computeRoutes');
    expect(init.headers).toMatchObject({ 'X-Goog-Api-Key': 'test-key', 'X-Goog-FieldMask': expect.stringContaining('routes.distanceMeters') });
    expect(JSON.parse(String(init.body))).toMatchObject({ travelMode: 'TWO_WHEELER', routingPreference: 'TRAFFIC_UNAWARE', origin: { location: { latLng: { latitude: 33.69, longitude: 73.0501 } } } });
    expect(JSON.parse(String(fetchMock.mock.calls[1]![1].body)).travelMode).toBe('DRIVE');
  });

  it('an empty Google answer (no route for that vehicle) is a 422, not a car route in disguise', async () => {
    fetchMock.mockResolvedValue(ok({}));
    const r = await route({ facility: visible, mode: 'bike', ...from });
    expect(r.status).toBe(422);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('ROUTING_PROVIDER=google without a key, or off, answers 503 and calls nobody', async () => {
    cfg.GOOGLE_ROUTES_API_KEY = '';
    cfg.ROUTING_PROVIDER = 'google';
    expect((await route({ facility: visible, mode: 'car', ...from })).status).toBe(503);
    cfg.ROUTING_PROVIDER = 'off';
    expect((await route({ facility: visible, mode: 'car', ...from })).body.errors.reason).toBe('routing_off');
    expect(fetchMock).not.toHaveBeenCalled();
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
  it('decodes Google’s documented example', () => {
    expect(decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@')).toEqual([[38.5, -120.2], [40.7, -120.95], [43.252, -126.453]]);
    expect(decodePolyline('')).toEqual([]);
  });
});
