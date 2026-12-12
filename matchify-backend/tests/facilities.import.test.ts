// The discovered-facilities import (db/proposals/014, applied here to the local test database only): idempotent,
// all-or-nothing, and never touching Matchify's own venues. Discovered places never become venues, bookable or approved.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Dataset } from '../src/facilities/discovery.js';
import { importDataset } from '../src/facilities/importer.js';
import { app, pool, register, request, uniqueUser } from './helpers.js';

afterAll(async () => {
  await new Promise((r) => setTimeout(r, 300));
  await pool.end();
});

const ROOT = join(import.meta.dirname, '..');
const real = () => JSON.parse(readFileSync(join(ROOT, 'data', 'facilities', 'islamabad-rawalpindi.json'), 'utf8')) as Dataset;
type Session = Awaited<ReturnType<typeof register>>;
const as = (s: Session) => ({ Authorization: `Bearer ${s.token}` });

async function run(dataset: Dataset) {
  const client = await pool.connect();
  try {
    return await importDataset(client, dataset);
  } finally {
    client.release();
  }
}
const count = async (sql: string) => Number((await pool.query<{ n: string }>(sql)).rows[0]!.n);
const venueTables = async () => ({
  grounds: await count('SELECT count(*) AS n FROM grounds'),
  courts: await count('SELECT count(*) AS n FROM courts'),
  slots: await count('SELECT count(*) AS n FROM slots'),
  approved: await count(`SELECT count(*) AS n FROM grounds WHERE approval_status = 'approved'`),
});

let venueId = '';
let near: Dataset['facilities'][number];

beforeAll(async () => {
  await pool.query(readFileSync(join(ROOT, 'db', 'proposals', '014_discovered_facilities.sql'), 'utf8'));
  // Test files share one database: facilities.api.test.ts imports the same dataset first, so start from an empty table.
  await pool.query('DELETE FROM discovered_facilities');
  // A registered Matchify venue, standing where one of the discovered places is.
  near = real().facilities.find((f) => f.city === 'Islamabad' && f.verification === 'verified')!;
  const [owner, admin] = await Promise.all([register(uniqueUser({ role: 'ground_owner' })), register(uniqueUser())]);
  await pool.query(`INSERT INTO user_roles (user_id, role_id) SELECT $1, role_id FROM roles WHERE role_name = 'Admin'`, [admin.user.id]);
  const g = await request(app).post('/api/grounds').set(as(owner)).send({ name: 'Registered Test Venue', description: '', address: 'Main Road', city: 'F-7, Islamabad', latitude: near.latitude, longitude: near.longitude, phone: '051 1112222', email: 'v@v.pk', sportIds: ['sport_futsal'], status: 'active' });
  expect(g.status, JSON.stringify(g.body)).toBe(201);
  venueId = g.body.id;
  await request(app).post('/api/courts').set(as(owner)).send({ facilityId: venueId, name: 'Pitch 1', sportId: 'sport_futsal', courtType: 'Turf', isIndoor: 'indoor', capacity: '10', pricePerHour: '2500', description: '', status: 'active' });
  expect((await request(app).patch(`/api/admin/facilities/${venueId}/review`).set(as(admin)).send({ decision: 'approved' })).status).toBe(200);
});

describe('importing the real dataset into the local test database', () => {
  it('first run inserts every facility; a second run changes nothing (no duplicates)', async () => {
    const dataset = real();
    const before = await venueTables();
    const first = await run(dataset);
    expect(first).toMatchObject({ inserted: dataset.facilities.length, updated: 0, unchanged: 0, notInDataset: [] });
    const second = await run(dataset);
    expect(second).toMatchObject({ inserted: 0, updated: 0, unchanged: dataset.facilities.length });
    expect(await count('SELECT count(*) AS n FROM discovered_facilities')).toBe(dataset.facilities.length);
    expect(await venueTables()).toEqual(before); // no venue, court, slot or approval created or changed
  });

  it('keeps every source and fact as given (nothing added on the way in)', async () => {
    const f = real().facilities.find((x) => x.sources.length > 1)!;
    const { rows } = await pool.query('SELECT * FROM discovered_facilities WHERE facility_key = $1', [f.key]);
    expect(rows[0]).toMatchObject({ name: f.name, city: f.city, verification: f.verification, phone: f.phone, ground_id: null });
    expect(rows[0].sources).toEqual(f.sources);
    expect(Number(rows[0].latitude)).toBe(f.latitude);
  });

  it('a changed record is updated; a registered venue linked by an admin stays linked through re-imports', async () => {
    const dataset = real();
    await pool.query('UPDATE discovered_facilities SET ground_id = $2 WHERE facility_key = $1', [near.key, venueId]);
    const edited: Dataset = { ...dataset, facilities: dataset.facilities.map((f) => (f.key === near.key ? { ...f, verificationNotes: [...f.verificationNotes, 'checked by hand'] } : f)) };
    expect(await run(edited)).toMatchObject({ inserted: 0, updated: 1 });
    expect(await run(edited)).toMatchObject({ updated: 0 });
    const { rows } = await pool.query('SELECT ground_id::text, verification_notes FROM discovered_facilities WHERE facility_key = $1', [near.key]);
    expect(rows[0].ground_id).toBe(venueId);
    expect(rows[0].verification_notes).toContain('checked by hand');
    await run(dataset); // back as it was
  });

  it('suggests a registered venue at the same spot, but never links it itself', async () => {
    await pool.query('UPDATE discovered_facilities SET ground_id = NULL');
    const r = await run(real());
    expect(r.possibleVenueMatches).toEqual(expect.arrayContaining([expect.objectContaining({ facilityKey: near.key, groundId: venueId, metres: 0 })]));
    expect(await count('SELECT count(*) AS n FROM discovered_facilities WHERE ground_id IS NOT NULL')).toBe(0);
  });

  it('a facility gone from the dataset is reported, not deleted', async () => {
    const dataset = real();
    const gone = dataset.facilities.at(-1)!;
    const r = await run({ ...dataset, facilities: dataset.facilities.filter((f) => f.key !== gone.key && f.parentKey !== gone.key) });
    expect(r.notInDataset).toContain(gone.key);
    expect(await count(`SELECT count(*) AS n FROM discovered_facilities WHERE facility_key = '${gone.key}'`)).toBe(1);
  });

  it('one bad record stops the whole import: nothing is written', async () => {
    const dataset = real();
    const fresh = { ...dataset.facilities[0]!, key: 'osm:node/999999999999', name: 'New Test Place' };
    const broken = { ...dataset.facilities[1]!, key: 'osm:node/999999999998', latitude: 24.86, longitude: 67.0 }; // Karachi, filed under its city
    await expect(run({ ...dataset, facilities: [...dataset.facilities, fresh, broken] })).rejects.toThrow(/not a valid point/);
    expect(await count(`SELECT count(*) AS n FROM discovered_facilities WHERE facility_key LIKE 'osm:node/99999999999%'`)).toBe(0);
  });

  it('the table itself refuses a point outside its city and an amenity off the list', async () => {
    const insert = (lat: number, amenities: string[]) =>
      pool.query(`INSERT INTO discovered_facilities (facility_key, name, city, latitude, longitude, facility_type, verification, sources, discovered_on, amenities)
                  VALUES ('osm:node/1', 'X', 'Islamabad', $1, 73.05, 'stadium', 'unverified', '[{"source":"OpenStreetMap"}]', CURRENT_DATE, $2)`, [lat, amenities]);
    await expect(insert(24.86, [])).rejects.toThrow(/chk_discovered_city_bounds/);
    await expect(insert(33.7, ['Sauna'])).rejects.toThrow(/chk_discovered_amenities/);
  });
});

describe('discovered places never become Matchify venues', () => {
  it('Discover, the map and a venue lookup show only registered, approved venues', async () => {
    const dataset = real();
    const list = await request(app).get('/api/facilities').query({ page_size: 100 });
    expect(list.status).toBe(200);
    const names = new Set((list.body.data as { name: string }[]).map((v) => v.name));
    for (const f of dataset.facilities) expect(names.has(f.name), f.name).toBe(false);
    expect(names.has('Registered Test Venue')).toBe(true);
    const map = await request(app).get('/api/facilities/map');
    expect((map.body.pins as { name: string }[]).some((p) => dataset.facilities.some((f) => f.name === p.name))).toBe(false);
    // A discovered facility's key is not a venue id.
    expect((await request(app).get(`/api/facilities/${dataset.facilities[0]!.key.split('/').pop()}`)).status).not.toBe(200);
  });

  it('the assistant’s venue lookups ignore them too (it answers only from registered venues)', async () => {
    const f = real().facilities.find((x) => x.city === 'Rawalpindi' && x.verification === 'verified')!;
    const r = await request(app).post('/api/assistant/guest/messages').send({ message: `Is ${f.name} available tomorrow?` });
    expect(r.status).toBe(200);
    expect(r.body.messages[1].text).not.toMatch(/Open slots for/);
  });
});
