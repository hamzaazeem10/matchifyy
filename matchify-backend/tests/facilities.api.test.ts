// GET /api/discovered-facilities (Phase 2): the real Islamabad and Rawalpindi dataset, imported into the proposed
// table on the local test database only. Read-only, public, never bookable, and kept apart from the venue endpoints.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Dataset } from '../src/facilities/discovery.js';
import { importDataset } from '../src/facilities/importer.js';
import { discoveredFacilities, forgetDiscoveredFacilities, idOf, keyOf } from '../src/facilities/store.js';
import { app, pool, register, request, uniqueUser } from './helpers.js';

afterAll(async () => {
  await new Promise((r) => setTimeout(r, 300));
  await pool.end();
});

const ROOT = join(import.meta.dirname, '..');
const dataset = JSON.parse(readFileSync(join(ROOT, 'data', 'facilities', 'islamabad-rawalpindi.json'), 'utf8')) as Dataset;
const F = dataset.facilities;
const API = '/api/discovered-facilities';
type Session = Awaited<ReturnType<typeof register>>;
const as = (s: Session) => ({ Authorization: `Bearer ${s.token}` });

const stadium = F.find((f) => f.name === 'Rawalpindi Cricket Stadium')!; // a registered venue will stand here, similar name
const linkedPlace = F.find((f) => f.name === 'Jinnah Stadium')!; // a person will link a registered venue to this one
const plain = F.find((f) => f.city === 'Islamabad' && !f.phone && !f.address && !f.website && f.verification === 'partially_verified')!;
let nearVenue = '';
let linkedVenue = '';

beforeAll(async () => {
  await pool.query(readFileSync(join(ROOT, 'db', 'proposals', '014_discovered_facilities.sql'), 'utf8'));
  const client = await pool.connect();
  try {
    await importDataset(client, dataset);
  } finally {
    client.release();
  }
  const [owner, admin] = await Promise.all([register(uniqueUser({ role: 'ground_owner' })), register(uniqueUser())]);
  await pool.query(`INSERT INTO user_roles (user_id, role_id) SELECT $1, role_id FROM roles WHERE role_name = 'Admin'`, [admin.user.id]);
  const listVenue = async (name: string, lat: number, lng: number, city: string) => {
    const g = await request(app).post('/api/grounds').set(as(owner)).send({ name, description: '', address: 'Main Road', city, latitude: lat, longitude: lng, phone: '051 1112222', email: 'v@v.pk', sportIds: ['sport_cricket'], status: 'active' });
    expect(g.status, JSON.stringify(g.body)).toBe(201);
    await request(app).post('/api/courts').set(as(owner)).send({ facilityId: g.body.id, name: 'Net 1', sportId: 'sport_cricket', courtType: 'Turf', isIndoor: 'outdoor', capacity: '10', pricePerHour: '2000', description: '', status: 'active' });
    expect((await request(app).patch(`/api/admin/facilities/${g.body.id}/review`).set(as(admin)).send({ decision: 'approved' })).status).toBe(200);
    return g.body.id as string;
  };
  nearVenue = await listVenue('Rawalpindi Cricket Stadium Nets', stadium.latitude + 0.0003, stadium.longitude, 'Rawalpindi');
  linkedVenue = await listVenue('Capital Athletics Hub', linkedPlace.latitude + 0.002, linkedPlace.longitude, 'Islamabad');
  await pool.query('UPDATE discovered_facilities SET ground_id = $2 WHERE facility_key = $1', [linkedPlace.key, linkedVenue]); // a person's link
  forgetDiscoveredFacilities();
});

describe('listing and filters', () => {
  it('lists every facility, verified first, with counts for the filters and the attribution', async () => {
    const r = await request(app).get(API);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ total: F.length, page: 1, pageSize: 12, totalPages: Math.ceil(F.length / 12) });
    expect(r.body.data).toHaveLength(12);
    expect(r.body.data[0].verification).toBe('verified');
    expect(r.body.attribution).toMatch(/© OpenStreetMap contributors/);
    expect(r.body.facets.cities).toEqual({ Islamabad: F.filter((f) => f.city === 'Islamabad').length, Rawalpindi: F.filter((f) => f.city === 'Rawalpindi').length });
    expect(r.body.facets.verification).toEqual({
      verified: F.filter((f) => f.verification === 'verified').length,
      partially_verified: F.filter((f) => f.verification === 'partially_verified').length,
      unverified: F.filter((f) => f.verification === 'unverified').length,
    });
    expect(r.body.facets.sports.find((s: { name: string }) => s.name === 'Cricket').count).toBe(F.filter((f) => f.sports.includes('Cricket')).length);
  });

  it('filters by city (any case), sport and verification; filters combine', async () => {
    const rwp = await request(app).get(API).query({ city: 'rawalpindi', page_size: 50 });
    expect(rwp.body.total).toBe(F.filter((f) => f.city === 'Rawalpindi').length);
    expect(rwp.body.data.every((f: { city: string }) => f.city === 'Rawalpindi')).toBe(true);
    const cricket = await request(app).get(API).query({ sport: 'Cricket', page_size: 50 });
    expect(cricket.body.total).toBe(F.filter((f) => f.sports.includes('Cricket')).length);
    expect(cricket.body.data.every((f: { sports: string[] }) => f.sports.includes('Cricket'))).toBe(true);
    const un = await request(app).get(API).query({ verification: 'unverified', page_size: 50 });
    expect(un.body.total).toBe(F.filter((f) => f.verification === 'unverified').length);
    const both = await request(app).get(API).query({ city: 'Islamabad', sport: 'tennis', page_size: 50 });
    expect(both.body.total).toBe(F.filter((f) => f.city === 'Islamabad' && f.sports.includes('Tennis')).length);
    // Each facet counts as if its own filter were off (so the other cities still show their numbers).
    expect(both.body.facets.cities.Rawalpindi).toBe(F.filter((f) => f.city === 'Rawalpindi' && f.sports.includes('Tennis')).length);
  });

  it('searches names and areas, every word, ignoring case and punctuation', async () => {
    const r = await request(app).get(API).query({ q: 'rawalpindi cricket' });
    expect(r.body.data.map((f: { name: string }) => f.name)).toContain('Rawalpindi Cricket Stadium');
    const area = await request(app).get(API).query({ q: 'G 13', page_size: 50 });
    expect(area.body.total).toBeGreaterThan(0);
    expect(area.body.data.every((f: { name: string; area: string | null }) => /G-?13/i.test(`${f.name} ${f.area}`))).toBe(true);
    expect((await request(app).get(API).query({ q: 'zzzz no such place' })).body.total).toBe(0);
  });

  it('rejects filters it doesn’t know, with a message', async () => {
    expect((await request(app).get(API).query({ city: 'Karachi' })).status).toBe(400);
    expect((await request(app).get(API).query({ sport: 'quidditch' })).body.message).toMatch(/Unknown sport/);
    expect((await request(app).get(API).query({ verification: 'approved' })).status).toBe(400);
    expect((await request(app).get(API).query({ q: 'x'.repeat(101) })).status).toBe(400);
  });
});

describe('one facility', () => {
  it('shows what the sources say, with every source link, and is never bookable', async () => {
    const r = await request(app).get(`${API}/${idOf(stadium.key)}`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ id: idOf(stadium.key), name: stadium.name, city: 'Rawalpindi', verification: 'verified', bookable: false, latitude: stadium.latitude, longitude: stadium.longitude });
    expect(r.body.sources.map((s: { url: string }) => s.url)).toEqual(stadium.sources.map((s) => s.url));
    expect(r.body.sources.every((s: { licence: string; retrievedOn: string }) => s.licence && s.retrievedOn)).toBe(true);
    expect(r.body.attribution).toMatch(/OpenStreetMap contributors/);
    for (const k of ['price', 'pricePerHour', 'startingPricePerHour', 'rating', 'reviewsCount', 'openingHours', 'slots', 'nextSlot', 'ownerId']) expect(r.body, k).not.toHaveProperty(k);
  });

  it('missing facts come back empty, not made up', async () => {
    const r = await request(app).get(`${API}/${idOf(plain.key)}`);
    expect(r.body).toMatchObject({ phone: null, website: null, address: null });
    expect(r.body.indoor).toBe(plain.indoor);
    expect(r.body.amenities).toEqual(plain.amenities);
  });

  it('a place inside another shows its parent, and the parent lists it', async () => {
    const child = F.find((f) => f.parentKey)!;
    const r = await request(app).get(`${API}/${idOf(child.key)}`);
    expect(r.body.parent).toEqual({ id: idOf(child.parentKey!), name: F.find((f) => f.key === child.parentKey)!.name });
    const p = await request(app).get(`${API}/${idOf(child.parentKey!)}`);
    expect(p.body.contains).toEqual(expect.arrayContaining([{ id: idOf(child.key), name: child.name }]));
  });

  it('an unknown or malformed id is a 404', async () => {
    expect((await request(app).get(`${API}/osm-way-1`)).status).toBe(404);
    expect((await request(app).get(`${API}/not-an-id`)).status).toBe(404);
    expect(keyOf('osm-way-123')).toBe('osm:way/123');
    expect(keyOf('wikidata-Q42')).toBe('wikidata:Q42');
    expect(keyOf('osm-way-1; DROP TABLE x')).toBeNull();
  });
});

describe('registered venues: a link only when a person made it, a suggestion only with evidence', () => {
  it('a person’s link (ground_id) shows the registered venue', async () => {
    const r = await request(app).get(`${API}/${idOf(linkedPlace.key)}`);
    expect(r.body.registeredVenue).toEqual({ id: linkedVenue, name: 'Capital Athletics Hub' });
    expect(r.body.possibleVenue).toBeNull();
  });

  it('a listed venue on the same spot with a similar name is a suggestion, not a link', async () => {
    const r = await request(app).get(`${API}/${idOf(stadium.key)}`);
    expect(r.body.registeredVenue).toBeNull();
    expect(r.body.possibleVenue).toMatchObject({ id: nearVenue, name: 'Rawalpindi Cricket Stadium Nets' });
    expect(r.body.possibleVenue.metres).toBeLessThanOrEqual(150);
    const { rows } = await pool.query('SELECT ground_id FROM discovered_facilities WHERE facility_key = $1', [stadium.key]);
    expect(rows[0].ground_id).toBeNull(); // nothing was linked
  });

  it('the map marks places that are already a listed venue, so a combined map draws them once', async () => {
    const r = await request(app).get(`${API}/map`);
    expect(r.status).toBe(200);
    expect(r.body.points).toHaveLength(F.length);
    for (const p of r.body.points) {
      expect(typeof p.lat).toBe('number');
      expect(typeof p.lng).toBe('number');
    }
    const byId = Object.fromEntries(r.body.points.map((p: { id: string; sameAsVenueId: string | null }) => [p.id, p.sameAsVenueId]));
    expect(byId[idOf(linkedPlace.key)]).toBe(linkedVenue);
    expect(byId[idOf(stadium.key)]).toBe(nearVenue);
    expect(r.body.attribution).toMatch(/OpenStreetMap contributors/);
    const filtered = await request(app).get(`${API}/map`).query({ city: 'Rawalpindi', sport: 'Cricket' });
    expect(filtered.body.points.every((p: { city: string; sports: string[] }) => p.city === 'Rawalpindi' && p.sports.includes('Cricket'))).toBe(true);
  });
});

describe('kept apart from bookable venues', () => {
  it('the venue endpoints never return a discovered place', async () => {
    const venues = await request(app).get('/api/facilities').query({ page_size: 50 });
    const keys = new Set(F.map((f) => f.name));
    expect((venues.body.data as { name: string }[]).filter((v) => keys.has(v.name))).toEqual([]);
    expect((await request(app).get(`/api/facilities/${idOf(stadium.key)}`)).status).not.toBe(200);
    expect((await request(app).get(`/api/facilities/${idOf(stadium.key)}/availability`).query({ date: '2026-12-12' })).status).not.toBe(200);
  });

  it('no booking path exists for them: no write methods, no courts or slots created', async () => {
    for (const method of ['post', 'put', 'patch', 'delete'] as const) expect((await request(app)[method](`${API}/${idOf(stadium.key)}`)).status).toBe(404);
    const { rows } = await pool.query(`SELECT count(*)::int AS n FROM grounds WHERE ground_name = ANY($1)`, [F.map((f) => f.name)]);
    expect(rows[0].n).toBe(0); // no venue was created from a discovered place
  });
});

describe('where the data comes from', () => {
  it('without the table, the committed dataset file is used, with the same records', async () => {
    const noTable = { query: async () => ({ rows: [{ ok: false }] }) } as never;
    forgetDiscoveredFacilities();
    const fromFile = await discoveredFacilities(noTable);
    expect(fromFile.source).toBe('dataset-file');
    expect(fromFile.facilities.map((f) => f.key).sort()).toEqual(F.map((f) => f.key).sort());
    expect(fromFile.facilities.every((f) => f.groundId === null)).toBe(true);
    forgetDiscoveredFacilities();
    const fromTable = await discoveredFacilities(pool);
    expect(fromTable.source).toBe('database');
    expect(fromTable.facilities).toHaveLength(F.length);
  });
});
