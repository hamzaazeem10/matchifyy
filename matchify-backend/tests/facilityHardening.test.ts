// Facility Management (6.2) hardening: strict validation, sport-aware court capacity, duplicates, ownership, and
// never stranding upcoming bookings or matches. Local test database; every row is created here.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { capacityProblem, MAX_CAPACITY } from '../src/venues/rules.js';
import { app, pool, register, request, uniqueUser } from './helpers.js';

type Session = Awaited<ReturnType<typeof register>>;
const as = (s: Session) => ({ Authorization: `Bearer ${s.token}` });
const tag = randomUUID().slice(0, 6);
let owner: Session, other: Session, admin: Session, player: Session;
const grounds: string[] = [];

const facility = (over: Record<string, unknown> = {}) => ({
  name: `Arena ${tag} ${grounds.length}`, description: '', address: `Plot ${grounds.length}, Road ${tag}`, city: `Block ${tag}, Hardenabad`,
  phone: '051 1112222', email: 'a@a.pk', sportIds: ['sport_futsal', 'sport_padel'], status: 'active', ...over,
});
const court = (facilityId: string, over: Record<string, unknown> = {}) => ({
  facilityId, name: `Court ${randomUUID().slice(0, 4)}`, sportId: 'sport_futsal', courtType: 'Turf', isIndoor: 'indoor',
  capacity: '10', pricePerHour: '3000', description: '', status: 'active', ...over,
});
async function newFacility(by: Session = owner) {
  const r = await request(app).post('/api/grounds').set(as(by)).send(facility());
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  grounds.push(r.body.id);
  return r.body.id as string;
}

beforeAll(async () => {
  [owner, other, admin, player] = await Promise.all([
    register(uniqueUser({ role: 'ground_owner' })), register(uniqueUser({ role: 'ground_owner' })), register(uniqueUser()), register(uniqueUser()),
  ]);
  await pool.query(`INSERT INTO user_roles (user_id, role_id) SELECT $1, role_id FROM roles WHERE role_name = 'Admin'`, [admin.user.id]);
});
afterAll(async () => {
  try {
    if (grounds.length) await pool.query('UPDATE grounds SET is_active = false WHERE ground_id = ANY($1::bigint[])', [grounds]);
  } finally {
    await pool.end();
  }
});

describe('court capacity rules (pure)', () => {
  it('fits the sport, with boundaries', () => {
    expect(capacityProblem('Futsal', 0)).toMatch(/at least 1/);
    expect(capacityProblem('Futsal', 1)).toBeNull();
    expect(capacityProblem('Futsal', 16)).toBeNull();
    expect(capacityProblem('Futsal', 17)).toMatch(/at most 16/);
    expect(capacityProblem('Padel', 4)).toBeNull();
    expect(capacityProblem('Padel', 5)).toMatch(/at most 4/);
    expect(capacityProblem('Squash', MAX_CAPACITY)).toBeNull();
    expect(capacityProblem('Squash', MAX_CAPACITY + 1)).not.toBeNull();
    expect(capacityProblem('Futsal', 2.5)).toMatch(/whole number/);
  });
});

describe('lighting, parking and equipment', () => {
  const save = (id: string, body: Record<string, unknown>) => request(app).put(`/api/grounds/${id}`).set(as(owner)).send(body);

  it('stores the fields and keeps the amenities players filter on in step', async () => {
    const body = facility({ amenities: ['Showers'], lighting: 'partial', parkingAvailable: true, parkingSpaces: '25', equipment: [{ name: 'Footballs', quantity: 6 }, { name: 'Bibs', quantity: 20 }] });
    const made = await request(app).post('/api/grounds').set(as(owner)).send(body);
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    grounds.push(made.body.id);
    expect(made.body).toMatchObject({ lighting: 'partial', parkingAvailable: true, parkingSpaces: 25, equipment: [{ name: 'Footballs', quantity: 6 }, { name: 'Bibs', quantity: 20 }] });
    expect(made.body.amenities).toEqual(['Floodlights', 'Parking', 'Showers', 'Equipment rental']);

    const changed = await save(made.body.id, { ...body, amenities: ['Showers', 'Parking'], lighting: 'none', parkingAvailable: false, parkingSpaces: '', equipment: [] });
    expect(changed.body).toMatchObject({ lighting: 'none', parkingAvailable: false, parkingSpaces: null, equipment: [], amenities: ['Showers'] });
  });

  it('still understands a client that only sends the amenities list', async () => {
    const body = facility({ amenities: ['Floodlights', 'Parking', 'Equipment rental'] });
    const made = await request(app).post('/api/grounds').set(as(owner)).send(body);
    grounds.push(made.body.id);
    expect(made.body).toMatchObject({ lighting: 'full', parkingAvailable: true, parkingSpaces: null, equipment: [] });
    await save(made.body.id, { ...body, lighting: 'partial', parkingSpaces: 12, equipment: [{ name: 'Bats', quantity: 4 }] });
    // The old client saves again: details it doesn't know about survive; what it unticks goes.
    expect((await save(made.body.id, body)).body).toMatchObject({ lighting: 'partial', parkingSpaces: 12, equipment: [{ name: 'Bats', quantity: 4 }] });
    expect((await save(made.body.id, { ...body, amenities: ['Parking'] })).body).toMatchObject({ lighting: 'none', parkingSpaces: 12, equipment: [], amenities: ['Parking'] });
  });

  it('refuses bad values on the right field', async () => {
    for (const [field, value] of [
      ['lighting', 'bright'], ['parkingSpaces', 0], ['parkingSpaces', 2.5], ['equipment', [{ name: ' ', quantity: 1 }]], ['equipment', [{ name: 'Ball', quantity: 0 }]],
      ['equipment', [{ name: 'Ball', quantity: 1 }, { name: 'BALL', quantity: 2 }]],
    ] as const) {
      const r = await request(app).post('/api/grounds').set(as(owner)).send(facility({ parkingAvailable: true, [field]: value }));
      expect(r.status, `${field} ${JSON.stringify(value)}`).toBe(400);
      expect(Object.keys(r.body.errors).some((k) => k.startsWith(field)), JSON.stringify(r.body.errors)).toBe(true);
    }
  });

  it('shows them to players on the venue page', async () => {
    const body = facility({ lighting: 'full', parkingAvailable: true, parkingSpaces: 8, equipment: [{ name: 'Rackets', quantity: 10 }] });
    const made = await request(app).post('/api/grounds').set(as(owner)).send(body);
    grounds.push(made.body.id);
    await request(app).post('/api/courts').set(as(owner)).send(court(made.body.id));
    await pool.query(`UPDATE grounds SET approval_status = 'approved' WHERE ground_id = $1`, [made.body.id]);
    const seen = await request(app).get(`/api/facilities/${made.body.id}`);
    expect(seen.body).toMatchObject({ lighting: 'full', parkingAvailable: true, parkingSpaces: 8, equipment: [{ name: 'Rackets', quantity: 10 }] });
  });
});

describe('facility validation, auth and ownership', () => {
  it('needs a signed-in owner', async () => {
    expect((await request(app).post('/api/grounds').send(facility())).status).toBe(401);
    expect((await request(app).post('/api/grounds').set(as(player)).send(facility())).status).toBe(403);
  });

  it('rejects unknown fields (no owner_id or approval smuggling) and bad values with field errors', async () => {
    const smuggle = await request(app).post('/api/grounds').set(as(owner)).send({ ...facility(), owner_id: other.user.id, approval_status: 'approved' });
    expect(smuggle.status).toBe(400);
    for (const [field, value] of [['name', '  '], ['name', 'x'.repeat(151)], ['address', ''], ['city', 'c'.repeat(101)], ['latitude', 91], ['longitude', -181], ['phone', 'call me'], ['email', 'nope']] as const) {
      const r = await request(app).post('/api/grounds').set(as(owner)).send(facility({ [field]: value }));
      expect(r.status, `${field}=${String(value).slice(0, 10)}`).toBe(400);
      expect(r.body.errors, field).toHaveProperty(field);
    }
  });

  it('refuses a duplicate (same owner, name and address, any case); another owner may use the name', async () => {
    const body = facility();
    const first = await request(app).post('/api/grounds').set(as(owner)).send(body);
    grounds.push(first.body.id);
    const dup = await request(app).post('/api/grounds').set(as(owner)).send({ ...body, name: body.name.toUpperCase(), address: ` ${body.address.toLowerCase()} ` });
    expect(dup.status).toBe(409);
    const elsewhere = await request(app).post('/api/grounds').set(as(other)).send(body);
    expect(elsewhere.status).toBe(201);
    grounds.push(elsewhere.body.id);
  });

  it('another owner can’t read, edit, close or delete it (reported as not found, so it isn’t revealed)', async () => {
    const id = await newFacility();
    expect((await request(app).get(`/api/grounds/${id}`).set(as(other))).status).toBe(404);
    expect((await request(app).put(`/api/grounds/${id}`).set(as(other)).send(facility())).status).toBe(404);
    expect((await request(app).patch(`/api/grounds/${id}/status`).set(as(other)).send({ status: 'inactive' })).status).toBe(404);
    expect((await request(app).delete(`/api/grounds/${id}`).set(as(other))).status).toBe(404);
    expect((await request(app).get('/api/grounds/not-a-number').set(as(owner))).status).toBe(404);
  });

  it('owner lists are bounded and report the total', async () => {
    const r = await request(app).get('/api/grounds').query({ limit: 1 }).set(as(owner));
    expect(r.status).toBe(200);
    expect(r.body).toHaveLength(1);
    expect(Number(r.headers['x-total-count'])).toBeGreaterThan(1);
  });
});

describe('courts: capacity, duplicates and validation', () => {
  it('capacity boundaries per sport: 0 and over the sport limit refused, 1 and the limit accepted', async () => {
    const id = await newFacility();
    const send = (over: Record<string, unknown>) => request(app).post('/api/courts').set(as(owner)).send(court(id, over));
    expect((await send({ capacity: '0' })).status).toBe(400);
    expect((await send({ capacity: '1' })).status).toBe(201);
    expect((await send({ capacity: '16' })).status).toBe(201);
    const over = await send({ capacity: '17' });
    expect(over.status).toBe(400);
    expect(over.body.errors.capacity).toMatch(/at most 16/);
    expect((await send({ sportId: 'sport_padel', capacity: '4' })).status).toBe(201);
    expect((await send({ sportId: 'sport_padel', capacity: '5' })).status).toBe(400);
    expect((await send({ pricePerHour: '-5' })).status).toBe(400);
    expect((await send({ name: '' })).status).toBe(400);
    expect((await send({ ground_id: '1' })).status).toBe(400); // unknown field
  });

  it('two simultaneous courts with the same name: exactly one is created', async () => {
    const id = await newFacility();
    const body = court(id, { name: 'Centre Court' });
    const [a, b] = await Promise.all([request(app).post('/api/courts').set(as(owner)).send(body), request(app).post('/api/courts').set(as(owner)).send(body)]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
  });

  it('another owner can’t add a court to the facility or edit its courts', async () => {
    const id = await newFacility();
    const c = await request(app).post('/api/courts').set(as(owner)).send(court(id));
    expect((await request(app).post('/api/courts').set(as(other)).send(court(id))).status).toBe(404);
    expect((await request(app).put(`/api/courts/${c.body.id}`).set(as(other)).send(court(id))).status).toBe(404);
    expect((await request(app).patch(`/api/courts/${c.body.id}/status`).set(as(other)).send({ status: 'inactive' })).status).toBe(404);
  });
});

describe('never stranding upcoming bookings and matches', () => {
  let groundId = '';
  let courtId = '';
  let bookingId = '';

  beforeAll(async () => {
    groundId = await newFacility();
    expect((await request(app).patch(`/api/admin/facilities/${groundId}/review`).set(as(admin)).send({ decision: 'approved' })).status).toBe(200);
    courtId = (await request(app).post('/api/courts').set(as(owner)).send(court(groundId, { capacity: '12' }))).body.id;
    const { rows } = await pool.query<{ slot_id: string }>(
      `INSERT INTO slots (court_id, slot_date, start_time, end_time, price, status) VALUES ($1, app_now()::date + 3, '18:00', '19:00', 3000, 'Available') RETURNING slot_id`,
      [courtId],
    );
    const b = await pool.query<{ booking_id: string }>(
      `INSERT INTO bookings (user_id, slot_id, amount, booking_status, payment_status) VALUES ($1, $2, 3000, 'Confirmed', 'Paid') RETURNING booking_id`,
      [player.user.id, rows[0]!.slot_id],
    );
    bookingId = b.rows[0]!.booking_id;
    const m = await request(app).post('/api/matches').set(as(player)).send({ bookingId, title: `Match ${tag}`, skillLevel: 'Intermediate', maxPlayers: 10, description: '' });
    expect(m.status, JSON.stringify(m.body)).toBe(201);
  });

  it('a court can’t shrink below an upcoming match; staying above it is fine', async () => {
    const lower = await request(app).put(`/api/courts/${courtId}`).set(as(owner)).send(court(groundId, { name: 'Main', capacity: '8' }));
    expect(lower.status).toBe(409);
    expect(lower.body.message).toMatch(/for 10 players/);
    expect((await request(app).put(`/api/courts/${courtId}`).set(as(owner)).send(court(groundId, { name: 'Main', capacity: '10' }))).status).toBe(200);
  });

  it('a court or facility with an upcoming booking can’t be taken out of service', async () => {
    const courtOff = await request(app).patch(`/api/courts/${courtId}/status`).set(as(owner)).send({ status: 'maintenance' });
    expect(courtOff.status).toBe(409);
    expect(courtOff.body.message).toMatch(/1 upcoming booking/);
    expect((await request(app).put(`/api/courts/${courtId}`).set(as(owner)).send(court(groundId, { name: 'Main', status: 'inactive' }))).status).toBe(409);
    expect((await request(app).patch(`/api/grounds/${groundId}/status`).set(as(owner)).send({ status: 'temporarily_closed' })).status).toBe(409);
    expect((await request(app).put(`/api/grounds/${groundId}`).set(as(owner)).send({ ...facility(), name: `Closing ${tag}`, status: 'inactive' })).status).toBe(409);
    expect((await request(app).delete(`/api/grounds/${groundId}`).set(as(owner))).status).toBe(409); // booking history
  });

  it('once the booking is cancelled, closing works', async () => {
    await pool.query(`UPDATE bookings SET booking_status = 'Cancelled', cancelled_by = 'player', cancelled_at = now() WHERE booking_id = $1`, [bookingId]);
    expect((await request(app).patch(`/api/courts/${courtId}/status`).set(as(owner)).send({ status: 'maintenance' })).status).toBe(200);
    expect((await request(app).patch(`/api/grounds/${groundId}/status`).set(as(owner)).send({ status: 'temporarily_closed' })).status).toBe(200);
  });
});
