// Slot & booking management (6.4): slot rules, all-or-nothing bulk creation, availability, booking under concurrency,
// idempotency, cancellation and history scoping. Local test database; every row is created here.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { app, pool, register, request, uniqueUser } from './helpers.js';

type Session = Awaited<ReturnType<typeof register>>;
const as = (s: Session) => ({ Authorization: `Bearer ${s.token}` });
const tag = randomUUID().slice(0, 6);
let owner: Session, other: Session, admin: Session, players: Session[];
let groundId = '', courtId = '', day3 = '', day4 = '';
const grounds: string[] = [];

const slot = (over: Record<string, unknown> = {}) => ({ court_id: courtId, date: day3, start_time: '18:00', end_time: '19:00', price: 3000, ...over });
const makeSlot = async (over: Record<string, unknown> = {}) => {
  const r = await request(app).post('/api/slots').set(as(owner)).send(slot(over));
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.id as string;
};
const book = (p: Session, slotId: string, key = randomUUID(), method = 'cash') =>
  request(app).post('/api/bookings').set(as(p)).send({ slot_id: slotId, payment_method: method, idempotency_key: key });

beforeAll(async () => {
  [owner, other, admin, ...players] = await Promise.all([
    register(uniqueUser({ role: 'ground_owner' })), register(uniqueUser({ role: 'ground_owner' })), register(uniqueUser()),
    ...Array.from({ length: 6 }, () => register(uniqueUser())),
  ]);
  await pool.query(`INSERT INTO user_roles (user_id, role_id) SELECT $1, role_id FROM roles WHERE role_name = 'Admin'`, [admin.user.id]);
  const g = await request(app).post('/api/grounds').set(as(owner)).send({ name: `Book ${tag}`, description: '', address: 'Road', city: `Block ${tag}, Bookabad`, phone: '051 1112222', email: 'b@b.pk', sportIds: ['sport_futsal'], status: 'active' });
  groundId = g.body.id;
  grounds.push(groundId);
  await request(app).patch(`/api/admin/facilities/${groundId}/review`).set(as(admin)).send({ decision: 'approved' });
  courtId = (await request(app).post('/api/courts').set(as(owner)).send({ facilityId: groundId, name: 'A', sportId: 'sport_futsal', courtType: 'Turf', isIndoor: 'indoor', capacity: '10', pricePerHour: '3000', description: '', status: 'active' })).body.id;
  const d = await pool.query<{ d3: string; d4: string }>(`SELECT (app_now()::date + 3)::text AS d3, (app_now()::date + 4)::text AS d4`);
  [day3, day4] = [d.rows[0]!.d3, d.rows[0]!.d4];
});
afterAll(async () => {
  try {
    if (grounds.length) await pool.query('UPDATE grounds SET is_active = false WHERE ground_id = ANY($1::bigint[])', [grounds]);
  } finally {
    await pool.end();
  }
});

describe('owner slots', () => {
  it('validates length, time, past dates, overlaps, unknown fields and ownership', async () => {
    await makeSlot({ start_time: '07:00', end_time: '08:00' });
    const r = (over: Record<string, unknown>, s: Session = owner) => request(app).post('/api/slots').set(as(s)).send(slot(over));
    const badLength = await r({ start_time: '09:00', end_time: '09:50' });
    expect(badLength.status).toBe(400);
    expect(badLength.body.errors.end_time).toMatch(/30, 45, 60, 90, 120/);
    expect((await r({ start_time: '10:00', end_time: '09:00' })).status).toBe(400);
    expect((await r({ date: '2020-01-01', start_time: '10:00', end_time: '11:00' })).status).toBe(400);
    expect((await r({ start_time: '07:30', end_time: '08:30' })).status).toBe(409); // overlaps 07:00-08:00
    expect((await r({ start_time: '08:00', end_time: '09:00' })).status).toBe(201); // back-to-back is fine
    expect((await r({ start_time: '11:00', end_time: '12:00', owner_id: other.user.id })).status).toBe(400);
    expect((await r({ start_time: '12:00', end_time: '13:00' }, other)).status).toBe(404); // not their court
    expect((await request(app).post('/api/slots').send(slot({ start_time: '13:00', end_time: '14:00' }))).status).toBe(401);
  });

  it('bulk: all-or-nothing refuses the whole request on any clash; skip mode creates the rest', async () => {
    const count = async () => (await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM slots WHERE court_id = $1 AND slot_date = $2', [courtId, day4])).rows[0]!.n;
    await makeSlot({ date: day4, start_time: '20:00', end_time: '21:00' });
    const before = await count();
    const bulk = (mode: string) => request(app).post('/api/slots/bulk').set(as(owner)).send({ court_id: courtId, start_date: day4, end_date: day4, start_time: '18:00', end_time: '22:00', duration_minutes: 60, price: 3000, mode });
    expect((await bulk('all_or_nothing')).status).toBe(409);
    expect(await count()).toBe(before); // nothing created
    const skipped = await bulk('skip_overlaps');
    expect(skipped.status).toBe(201);
    expect(skipped.body).toEqual({ created: 3, skipped: 1 });
    const badLength = await request(app).post('/api/slots/bulk').set(as(owner)).send({ court_id: courtId, start_date: day4, end_date: day4, start_time: '06:00', end_time: '07:00', duration_minutes: 50, price: 3000 });
    expect(badLength.status).toBe(400);
  });

  it('a slot with a booking can’t be edited or deleted', async () => {
    const id = await makeSlot({ start_time: '14:00', end_time: '15:00' });
    expect((await book(players[0]!, id)).status).toBe(201);
    expect((await request(app).put(`/api/slots/${id}`).set(as(owner)).send({ date: day3, start_time: '15:00', end_time: '16:00', price: 3000 })).status).toBe(409);
    expect((await request(app).delete(`/api/slots/${id}`).set(as(owner))).status).toBe(409);
  });
});

describe('availability', () => {
  it('lists open slots only and supports cheap polling (ETag / 304)', async () => {
    const r = await request(app).get(`/api/facilities/${groundId}/availability`).query({ date: day3 });
    expect(r.status).toBe(200);
    const times = r.body.flatMap((c: { slots: { startTime?: string; start_time?: string }[] }) => c.slots.map((s) => s.startTime ?? s.start_time));
    expect(times).toContain('07:00');
    expect(times).not.toContain('14:00'); // booked above
    expect(r.headers.etag).toBeTruthy();
    const again = await request(app).get(`/api/facilities/${groundId}/availability`).query({ date: day3 }).set('If-None-Match', r.headers.etag!);
    expect(again.status).toBe(304);
  });
});

describe('booking', () => {
  it('CONCURRENCY: six players booking the same slot at once, exactly one wins, the rest get 409', async () => {
    const id = await makeSlot({ start_time: '16:00', end_time: '17:00' });
    const results = await Promise.all(players.map((p) => book(p, id)));
    const codes = results.map((r) => r.status).sort();
    expect(codes).toEqual([201, 409, 409, 409, 409, 409]);
    const { rows } = await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM bookings WHERE slot_id = $1 AND booking_status IN ('Pending', 'Confirmed')`, [id]);
    expect(rows[0]!.n).toBe(1);
  });

  it('a retried request (same idempotency key, body or header) returns the same booking, never a second one', async () => {
    const id = await makeSlot({ start_time: '10:00', end_time: '11:00' });
    const key = randomUUID();
    const first = await book(players[1]!, id, key);
    const retry = await book(players[1]!, id, key);
    expect(first.status).toBe(201);
    expect(retry.status).toBe(200);
    expect(retry.body.booking.id).toBe(first.body.booking.id);
    const id2 = await makeSlot({ start_time: '11:00', end_time: '12:00' });
    const hk = randomUUID();
    const h1 = await request(app).post('/api/bookings').set(as(players[2]!)).set('Idempotency-Key', hk).send({ slot_id: id2, payment_method: 'cash' });
    const h2 = await request(app).post('/api/bookings').set(as(players[2]!)).set('Idempotency-Key', hk).send({ slot_id: id2, payment_method: 'cash' });
    expect(h1.status).toBe(201);
    expect(h2.body.booking.id).toBe(h1.body.booking.id);
  });

  it('refuses past slots, inactive courts and unknown fields', async () => {
    const past = await pool.query<{ slot_id: string }>(`INSERT INTO slots (court_id, slot_date, start_time, end_time, price, status) VALUES ($1, app_now()::date - 1, '18:00', '19:00', 3000, 'Available') RETURNING slot_id`, [courtId]);
    expect((await book(players[3]!, past.rows[0]!.slot_id)).status).toBe(409);
    expect((await request(app).post('/api/bookings').set(as(players[3]!)).send({ slot_id: '1', payment_method: 'cash', idempotency_key: randomUUID(), amount: 1 })).status).toBe(400);
    const id = await makeSlot({ start_time: '12:00', end_time: '13:00' });
    await pool.query(`UPDATE courts SET court_status = 'maintenance' WHERE court_id = $1`, [courtId]);
    try {
      expect((await book(players[3]!, id)).status).toBe(409);
    } finally {
      await pool.query(`UPDATE courts SET court_status = 'active' WHERE court_id = $1`, [courtId]);
    }
  });

  it('rate limits booking attempts per player (429)', async () => {
    (config as { RATE_LIMIT: boolean }).RATE_LIMIT = true;
    try {
      let last = 0;
      for (let i = 0; i < 21; i++) last = (await request(app).post('/api/bookings').set(as(players[5]!)).send({})).status;
      expect(last).toBe(429);
    } finally {
      (config as { RATE_LIMIT: boolean }).RATE_LIMIT = false;
    }
  });
});

describe('cancellation and history', () => {
  it('the player cancels once; the slot is free again; a second cancel and strangers are refused', async () => {
    const id = await makeSlot({ start_time: '20:00', end_time: '21:00' });
    const b = await book(players[4]!, id);
    const bookingId = b.body.booking.id;
    expect((await request(app).patch(`/api/bookings/${bookingId}/cancel`).set(as(players[0]!)).send({})).status).toBe(404); // not theirs
    const cancel = await request(app).patch(`/api/bookings/${bookingId}/cancel`).set(as(players[4]!)).send({});
    expect(cancel.status).toBe(200);
    expect((await pool.query('SELECT status FROM slots WHERE slot_id = $1', [id])).rows[0].status).toBe('Available');
    expect((await request(app).patch(`/api/bookings/${bookingId}/cancel`).set(as(players[4]!)).send({})).status).toBe(409);
    expect((await book(players[0]!, id)).status).toBe(201); // someone else can take it now
  });

  it('history shows only your own bookings, with filters and bounded paging', async () => {
    const mine = await request(app).get('/api/bookings/mine').set(as(players[4]!));
    expect(mine.status).toBe(200);
    const ids = new Set((await pool.query<{ booking_id: string }>('SELECT booking_id FROM bookings WHERE user_id = $1', [players[4]!.user.id])).rows.map((r) => String(r.booking_id)));
    expect(mine.body.every((b: { id: string }) => ids.has(String(b.id)))).toBe(true);
    const cancelled = await request(app).get('/api/bookings/mine').query({ status: 'cancelled' }).set(as(players[4]!));
    expect(cancelled.body.length).toBeGreaterThan(0);
    expect(cancelled.body.every((b: { status: string }) => b.status === 'cancelled')).toBe(true);
    const one = await request(app).get('/api/bookings/mine').query({ limit: 1 }).set(as(players[0]!));
    expect(one.body).toHaveLength(1);
    expect(Number(one.headers['x-total-count'])).toBeGreaterThan(1);
    expect((await request(app).get('/api/bookings/mine').query({ limit: 501 }).set(as(players[0]!))).status).toBe(400);
    expect((await request(app).get('/api/bookings/mine').query({ from: '2026-12-31', to: '2026-01-01' }).set(as(players[0]!))).status).toBe(400);
    expect((await request(app).get('/api/bookings/mine')).status).toBe(401);
  });
});
