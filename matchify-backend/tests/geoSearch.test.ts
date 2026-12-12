// Ground listing & geo-location (6.3): radius and bounding-box search, validation, nearby ranking with the AI service
// (or its fallback), rate limiting. Venues are placed around an isolated origin (10°N, 10°E) so no other test's data
// is within range. Local test database; the AI service is faked, never called for real.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { publicSearchQuery } from '../src/venues/discovery.js';
import { app, pool, register, request, uniqueUser } from './helpers.js';

type Session = Awaited<ReturnType<typeof register>>;
const as = (s: Session) => ({ Authorization: `Bearer ${s.token}` });
const tag = randomUUID().slice(0, 6);
const O = { lat: 10, lng: 10 };
// 1° of latitude ≈ 111.19 km on the mean-radius sphere the API uses.
const north = (km: number) => O.lat + km / 111.195;
let owner: Session, admin: Session, player: Session;
const ids: Record<string, string> = {};
const grounds: string[] = [];

async function venue(key: string, lat: number | null, lng: number | null) {
  const g = await request(app).post('/api/grounds').set(as(owner)).send({
    name: `Geo ${tag} ${key}`, description: '', address: `Road ${key}`, city: `Block ${tag}, Geoabad`, phone: '051 1112222', email: 'g@g.pk',
    sportIds: ['sport_futsal'], status: 'active', ...(lat !== null ? { latitude: String(lat), longitude: String(lng) } : {}),
  });
  expect(g.status, JSON.stringify(g.body)).toBe(201);
  ids[key] = g.body.id;
  grounds.push(g.body.id);
  await request(app).patch(`/api/admin/facilities/${g.body.id}/review`).set(as(admin)).send({ decision: 'approved' });
  const c = await request(app).post('/api/courts').set(as(owner)).send({ facilityId: g.body.id, name: 'A', sportId: 'sport_futsal', courtType: 'Turf', isIndoor: 'indoor', capacity: '10', pricePerHour: '3000', description: '', status: 'active' });
  await pool.query(`INSERT INTO slots (court_id, slot_date, start_time, end_time, price, status) VALUES ($1, app_now()::date + 2, '18:00', '19:00', 3000, 'Available')`, [c.body.id]);
}
const search = (params: Record<string, string | number>) => request(app).get('/api/facilities').query({ page_size: 50, ...params });
const names = (body: { data: { name: string }[] }) => body.data.map((f) => f.name.replace(`Geo ${tag} `, ''));

beforeAll(async () => {
  [owner, admin, player] = await Promise.all([register(uniqueUser({ role: 'ground_owner' })), register(uniqueUser()), register(uniqueUser())]);
  await pool.query(`INSERT INTO user_roles (user_id, role_id) SELECT $1, role_id FROM roles WHERE role_name = 'Admin'`, [admin.user.id]);
  await venue('center', O.lat, O.lng);
  await venue('in5', north(4.8), O.lng); // just inside 5 km
  await venue('out5', north(5.2), O.lng); // just outside 5 km
  await venue('at9', north(9), O.lng);
  await venue('closed', north(1), O.lng);
  await venue('nocoords', null, null);
  await request(app).patch(`/api/grounds/${ids.closed}/status`).set(as(owner)).send({ status: 'temporarily_closed' });
});
afterAll(async () => {
  try {
    if (grounds.length) await pool.query('UPDATE grounds SET is_active = false WHERE ground_id = ANY($1::bigint[])', [grounds]);
  } finally {
    await pool.end();
  }
});

describe('query validation (pure)', () => {
  const bad = (q: Record<string, string>) => publicSearchQuery.safeParse(q).success === false;
  it('accepts a sane search and refuses out-of-range or malformed values', () => {
    expect(publicSearchQuery.safeParse({ lat: '33.7', lng: '73.0', max_distance_km: '5' }).success).toBe(true);
    expect(publicSearchQuery.safeParse({ lat: '33.7', lng: '73.0', max_distance_km: '7.5' }).success).toBe(true); // decimal radius
    expect(bad({ lat: '91', lng: '73' })).toBe(true);
    expect(bad({ lat: '33', lng: '-181' })).toBe(true);
    expect(bad({ lat: '33' })).toBe(true); // lat without lng
    expect(bad({ lat: 'NaN', lng: '73' })).toBe(true);
    expect(bad({ lat: 'Infinity', lng: '73' })).toBe(true);
    expect(bad({ lat: '33', lng: '73', max_distance_km: '0' })).toBe(true);
    expect(bad({ lat: '33', lng: '73', max_distance_km: String(config.GEO_MAX_RADIUS_KM + 1) })).toBe(true);
    expect(bad({ max_distance_km: '5' })).toBe(true); // radius without a location
  });
  it('bounding box: complete, ordered, not across 180°, not too large', () => {
    expect(publicSearchQuery.safeParse({ min_lat: '33.5', max_lat: '33.8', min_lng: '72.9', max_lng: '73.2' }).success).toBe(true);
    expect(bad({ min_lat: '33.5', max_lat: '33.8' })).toBe(true); // partial
    expect(bad({ min_lat: '33.8', max_lat: '33.5', min_lng: '72.9', max_lng: '73.2' })).toBe(true); // inverted
    expect(bad({ min_lat: '-10', max_lat: '-9', min_lng: '179.5', max_lng: '-179.5' })).toBe(true); // across the antimeridian
    expect(bad({ min_lat: '30', max_lat: '36', min_lng: '70', max_lng: '76' })).toBe(true); // oversized
  });
});

describe('radius search', () => {
  it('5 km: only venues within it, nearest first, distance in km', async () => {
    const r = await search({ lat: O.lat, lng: O.lng, max_distance_km: 5, sort: 'distance' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(names(r.body)).toEqual(['center', 'in5']);
    expect(r.body.data.map((f: { distanceKm: number }) => f.distanceKm)).toEqual([0, 4.8]);
  });

  it('10 km: adds the ones further out, still ordered; closed and unplaced venues never appear', async () => {
    const r = await search({ lat: O.lat, lng: O.lng, max_distance_km: 10, sort: 'distance' });
    expect(names(r.body)).toEqual(['center', 'in5', 'out5', 'at9']);
  });
});

describe('bounding box ("search this area")', () => {
  it('returns venues inside the box and nothing outside it', async () => {
    const hit = await search({ min_lat: O.lat - 0.01, max_lat: north(5), min_lng: O.lng - 0.01, max_lng: O.lng + 0.01 });
    expect(names(hit.body).sort()).toEqual(['center', 'in5']);
    const miss = await search({ min_lat: 20, max_lat: 20.5, min_lng: 20, max_lng: 20.5 });
    expect(miss.body.total).toBe(0);
    const pins = await request(app).get('/api/facilities/map').query({ min_lat: O.lat - 0.01, max_lat: north(10), min_lng: O.lng - 0.01, max_lng: O.lng + 0.01 });
    expect(pins.body.pins.map((p: { name: string }) => p.name.replace(`Geo ${tag} `, '')).sort()).toEqual(['at9', 'center', 'in5', 'out5']);
  });
});

describe('HTTP validation', () => {
  it('400 with the field for bad coordinates, boxes, pages, unknown params and injection-style input', async () => {
    const cases: [Record<string, string | number>, string][] = [
      [{ lat: 91, lng: 10 }, 'lat'],
      [{ lat: 10 }, 'lng'],
      [{ min_lat: 11, max_lat: 10, min_lng: 10, max_lng: 11 }, 'max_lat'],
      [{ min_lat: 0, max_lat: 10, min_lng: 0, max_lng: 10 }, 'min_lat'],
      [{ page_size: 0 }, 'page_size'],
      [{ page: 0 }, 'page'],
      [{ lat: "10; DROP TABLE grounds;--", lng: 10 }, 'lat'],
    ];
    for (const [q, field] of cases) {
      const r = await search(q);
      expect(r.status, JSON.stringify(q)).toBe(400);
      expect(r.body.errors, JSON.stringify(q)).toHaveProperty(field);
    }
    expect((await search({ page_size: 500 })).body.pageSize).toBe(50); // bounded: capped, as before
    const unknown = await search({ sort_by: 'owner_id' });
    expect(unknown.status).toBe(400);
    expect((await search({ sort: 'owner_id' })).status).toBe(400); // only whitelisted sorts
    expect((await search({ search: "' OR 1=1 --" })).body.total).toBe(0); // treated as text, never as SQL
    expect((await pool.query('SELECT count(*)::int AS n FROM grounds')).rows[0].n).toBeGreaterThan(0); // nothing dropped
  });

  it('public results carry no owner-private fields', async () => {
    const r = await search({ lat: O.lat, lng: O.lng, max_distance_km: 5 });
    expect(JSON.stringify(r.body)).not.toMatch(/owner_?id|contact_email|"email"/i);
  });
});

describe('nearby recommendations', () => {
  it('visitors (and anyone when the AI service is unavailable) get the fallback ranking', async () => {
    const r = await request(app).get('/api/facilities/nearby').query({ lat: O.lat, lng: O.lng, radius_km: 10 });
    expect(r.status).toBe(200);
    expect(r.body.source).toBe('fallback');
    expect(r.body.data.length).toBeGreaterThan(0);
    expect(r.body.data.every((f: { distanceKm: number }) => f.distanceKm <= 10)).toBe(true);
    expect(names(r.body)).not.toContain('closed');
  });

  it('uses the AI ranking when it answers, and falls back when it times out or errors', async () => {
    const realFetch = globalThis.fetch;
    const saved = { url: config.AI_SERVICE_URL, key: config.AI_API_KEY };
    Object.assign(config, { AI_SERVICE_URL: 'http://ai.test', AI_API_KEY: 'k'.repeat(32) });
    try {
      globalThis.fetch = (async () => ({ ok: true, status: 200, json: async () => ({ recommendations: [{ ground_id: ids.at9 }, { ground_id: ids.center }] }) })) as unknown as typeof fetch;
      const ai = await request(app).get('/api/facilities/nearby').query({ lat: O.lat, lng: O.lng, radius_km: 10 }).set(as(player));
      expect(ai.body.source).toBe('ai');
      expect(names(ai.body)).toEqual(['at9', 'center']);

      globalThis.fetch = (async () => { throw new Error('connect ECONNREFUSED'); }) as unknown as typeof fetch;
      const down = await request(app).get('/api/facilities/nearby').query({ lat: O.lat, lng: O.lng, radius_km: 10 }).set(as(player));
      expect(down.status).toBe(200);
      expect(down.body.source).toBe('fallback');
    } finally {
      globalThis.fetch = realFetch;
      Object.assign(config, { AI_SERVICE_URL: saved.url, AI_API_KEY: saved.key });
    }
  });

  it('validates its parameters', async () => {
    expect((await request(app).get('/api/facilities/nearby').query({ lat: 10 })).status).toBe(400);
    expect((await request(app).get('/api/facilities/nearby').query({ lat: 10, lng: 10, radius_km: 999 })).status).toBe(400);
    expect((await request(app).get('/api/facilities/nearby').query({ lat: 10, lng: 10, limit: 21 })).status).toBe(400);
  });
});

describe('rate limit', () => {
  it('answers 429 after 120 searches a minute from one client', async () => {
    (config as { RATE_LIMIT: boolean }).RATE_LIMIT = true;
    try {
      let last = 0;
      for (let i = 0; i < 121; i++) last = (await request(app).get('/api/facilities/nearby').query({ lat: 'x' })).status;
      expect(last).toBe(429);
    } finally {
      (config as { RATE_LIMIT: boolean }).RATE_LIMIT = false;
    }
  });
});
