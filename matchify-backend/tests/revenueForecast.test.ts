// Revenue forecast: booking value already confirmed, expected value of open slots from the demand forecast, a range,
// and a backtest. Local test database; every slot and booking is seeded here. The AI service isn't configured in
// tests, so the demand forecast uses its history fallback.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { backtestRevenue, spread } from '../src/ai/revenueForecast.js';
import { app, pool, register, request, uniqueUser } from './helpers.js';

type Session = Awaited<ReturnType<typeof register>>;
const as = (s: Session) => ({ Authorization: `Bearer ${s.token}` });
const tag = randomUUID().slice(0, 6);
const CITY = `Sector ${tag}, Revenueabad`;

let owner: Session, admin: Session, player: Session, otherOwner: Session;
const grounds: string[] = [];

afterAll(async () => {
  await new Promise((r) => setTimeout(r, 300));
  try {
    if (grounds.length) await pool.query('UPDATE grounds SET is_active = false WHERE ground_id = ANY($1::bigint[])', [grounds]);
  } finally {
    await pool.end();
  }
});

async function venue(by: Session) {
  const g = await request(app).post('/api/grounds').set(as(by)).send({ name: `Revenue ${tag} ${grounds.length}`, description: '', address: 'Road', city: CITY, phone: '051 1112222', email: 'r@r.pk', sportIds: ['sport_futsal'], status: 'active' });
  grounds.push(g.body.id);
  expect((await request(app).patch(`/api/admin/facilities/${g.body.id}/review`).set(as(admin)).send({ decision: 'approved' })).status).toBe(200);
  const c = await request(app).post('/api/courts').set(as(by)).send({ facilityId: g.body.id, name: 'A', sportId: 'sport_futsal', courtType: 'Turf', isIndoor: 'indoor', capacity: '10', pricePerHour: '2000', description: '', status: 'active' });
  return { groundId: g.body.id as string, courtId: c.body.id as string };
}
/** A slot `offset` days from today (negative = past) at `hour`; booked slots get a booking worth `amount`. */
async function slot(courtId: string, offset: number, hour: number, price: number, booked: boolean, amount = price) {
  const { rows } = await pool.query<{ slot_id: string }>(
    `INSERT INTO slots (court_id, slot_date, start_time, end_time, price, status)
     VALUES ($1, app_now()::date + $2::int, make_time($3, 0, 0), make_time($3 + 1, 0, 0), $4, $5) RETURNING slot_id`,
    [courtId, offset, hour, price, booked ? 'Booked' : 'Available'],
  );
  if (booked) {
    await pool.query(`INSERT INTO bookings (user_id, slot_id, amount, booking_status, payment_status) VALUES ($1, $2, $3, $4, 'Paid')`, [player.user.id, rows[0]!.slot_id, amount, offset < 0 ? 'Completed' : 'Confirmed']);
  }
}
const forecast = (groundId: string, s: Session = owner, days = 3) => request(app).get('/api/ai/revenue/forecast').query({ ground_id: groundId, days }).set(as(s));

let main = { groundId: '', courtId: '' };

beforeAll(async () => {
  [owner, admin, player, otherOwner] = await Promise.all([register(uniqueUser({ role: 'ground_owner' })), register(uniqueUser()), register(uniqueUser()), register(uniqueUser({ role: 'ground_owner' }))]);
  await pool.query(`INSERT INTO user_roles (user_id, role_id) SELECT $1, role_id FROM roles WHERE role_name = 'Admin'`, [admin.user.id]);
  main = await venue(owner);
  // 8 weeks of history: 19:00 always sells, 10:00 never, 15:00 every other day. All at 2,000.
  for (let d = 1; d <= 56; d++) {
    await slot(main.courtId, -d, 19, 2000, true);
    await slot(main.courtId, -d, 10, 2000, false);
    await slot(main.courtId, -d, 15, 2000, d % 2 === 0);
  }
  // The next 3 days: 15:00 already booked (worth 2,500), 19:00 and 10:00 still open at 2,000.
  for (let d = 1; d <= 3; d++) {
    await slot(main.courtId, d, 15, 2500, true);
    await slot(main.courtId, d, 19, 2000, false);
    await slot(main.courtId, d, 10, 2000, false);
  }
});

describe('method (pure)', () => {
  it('spreads expected bookings by weight, never above 1, and keeps the total', () => {
    expect(spread([1, 0], 1)).toEqual([1, 0]);
    const p = spread([3, 1, 0], 1.5);
    expect(p[0]).toBe(1);
    expect(p[1]).toBeCloseTo(0.5);
    expect(p[2]).toBe(0);
    expect(spread([0, 0], 1)).toEqual([0.5, 0.5]); // no history: equal chances
    expect(spread([1, 1], 5)).toEqual([1, 1]);
    expect(spread([1, 2], 0)).toEqual([0, 0]);
    const q = spread([5, 1, 1, 1], 2.5);
    expect(q.reduce((t, x) => t + x, 0)).toBeCloseTo(2.5);
    expect(Math.max(...q)).toBeLessThanOrEqual(1);
  });

  it('won’t backtest without enough history', () => {
    const b = backtestRevenue([{ date: '2026-01-01', dow: 4, hour: 19, price: 2000, booked: true, amount: 2000, age: 3 }]);
    expect(b.status).toBe('insufficient_data');
    expect(b.reason).toMatch(/needs 50\+ slots/);
  });
});

describe('GET /api/ai/revenue/forecast', () => {
  it('values confirmed bookings, then open slots by how often that hour sold before', async () => {
    const r = await forecast(main.groundId);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.source).toBe('history');
    expect(r.body.days).toHaveLength(3);
    for (const d of r.body.days) {
      expect(d).toMatchObject({ confirmed: 2500, low: 2500, high: 6500, bookedSlots: 1, openSlots: 2 });
      // Half the day's slots usually sell, so 1 more booking is expected; it goes to 19:00 (always sold), not 10:00 (never).
      expect(d.expected).toBe(4500);
    }
    expect(r.body.total).toEqual({ confirmed: 7500, expected: 13500, low: 7500, high: 19500 });
    expect(r.body.typicalPerDay).toBe(3000); // (56 + 28) × 2,000 over 56 days
    expect(r.body.limitations.join(' ')).toMatch(/not money collected/);
  });

  it('backtests on the last 2 weeks and says how far off it was', async () => {
    const b = (await forecast(main.groundId)).body.backtest;
    expect(b.status).toBe('evaluated');
    expect(b.testDays).toBe(14);
    expect(b.actual).toBe(42000); // 14 × 19:00 + 7 × 15:00
    expect(Math.abs(b.predicted - b.actual) / b.actual).toBeLessThan(0.05);
    expect(b.dailyError).toBeGreaterThan(0); // 15:00 alternates, a weekday average can't know which day
    expect(b.dailyError).toBeLessThan(0.4);
  });

  it('only the venue’s owner or an admin can see it', async () => {
    expect((await forecast(main.groundId, admin)).status).toBe(200);
    expect((await forecast(main.groundId, otherOwner)).status).toBe(404);
    expect((await forecast(main.groundId, player)).status).toBe(403);
    expect((await request(app).get('/api/ai/revenue/forecast').query({ ground_id: main.groundId })).status).toBe(401);
    expect((await forecast('abc')).status).toBe(404); // malformed ids are "not found" app-wide
  });

  it('a new venue with no slots gets an empty forecast, not made-up numbers', async () => {
    const fresh = await venue(owner);
    const r = await forecast(fresh.groundId);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ days: [], total: { confirmed: 0, expected: 0, low: 0, high: 0 }, typicalPerDay: null });
    expect(r.body.backtest.status).toBe('insufficient_data');
  });
});
