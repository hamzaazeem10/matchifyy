// Demand insights (Phase 6): recurring full and empty windows, sport vs city, data sufficiency, and a time-based
// backtest against a baseline. Local test database; past slots and bookings are seeded here, nothing else is assumed.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { backtest, sufficiencyOf } from '../src/ai/demandInsights.js';
import { app, pool, register, request, uniqueUser } from './helpers.js';

type Session = Awaited<ReturnType<typeof register>>;
const as = (s: Session) => ({ Authorization: `Bearer ${s.token}` });
const tag = randomUUID().slice(0, 6);
// A city no other test file uses, so the city comparison only sees venues made here.
const CITY = `Sector ${tag}, Demandabad`;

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

async function venue(by: Session, sport = 'sport_futsal') {
  const g = await request(app).post('/api/grounds').set(as(by)).send({ name: `Demand ${tag} ${grounds.length}`, description: '', address: 'Road', city: CITY, phone: '051 1112222', email: 'd@d.pk', sportIds: [sport], status: 'active' });
  grounds.push(g.body.id);
  expect((await request(app).patch(`/api/admin/facilities/${g.body.id}/review`).set(as(admin)).send({ decision: 'approved' })).status).toBe(200);
  const c = await request(app).post('/api/courts').set(as(by)).send({ facilityId: g.body.id, name: 'A', sportId: sport, courtType: 'Turf', isIndoor: 'indoor', capacity: '10', pricePerHour: '2000', description: '', status: 'active' });
  return { groundId: g.body.id as string, courtId: c.body.id as string };
}
/** A past slot `daysAgo` at `hour`, booked (completed) or not. */
async function pastSlot(courtId: string, daysAgo: number, hour: number, booked: boolean) {
  const { rows } = await pool.query<{ slot_id: string }>(
    `INSERT INTO slots (court_id, slot_date, start_time, end_time, price, status)
     VALUES ($1, app_now()::date - $2::int, make_time($3, 0, 0), make_time($3 + 1, 0, 0), 2000, $4) RETURNING slot_id`,
    [courtId, daysAgo, hour, booked ? 'Booked' : 'Available'],
  );
  if (booked) await pool.query(`INSERT INTO bookings (user_id, slot_id, amount, booking_status, payment_status) VALUES ($1, $2, 2000, 'Completed', 'Paid')`, [player.user.id, rows[0]!.slot_id]);
}
const insights = (groundId: string, s: Session = owner) => request(app).get('/api/ai/demand/insights').query({ ground_id: groundId }).set(as(s));

let main = { groundId: '', courtId: '' };

beforeAll(async () => {
  [owner, admin, player, otherOwner] = await Promise.all([register(uniqueUser({ role: 'ground_owner' })), register(uniqueUser()), register(uniqueUser()), register(uniqueUser({ role: 'ground_owner' }))]);
  await pool.query(`INSERT INTO user_roles (user_id, role_id) SELECT $1, role_id FROM roles WHERE role_name = 'Admin'`, [admin.user.id]);
  main = await venue(owner);
  // 8 weeks: every day at 19:00 is booked, every day at 10:00 is empty, 15:00 is booked every other day.
  for (let d = 1; d <= 56; d++) {
    await pastSlot(main.courtId, d, 19, true);
    await pastSlot(main.courtId, d, 10, false);
    await pastSlot(main.courtId, d, 15, d % 2 === 0);
  }
});

describe('method (pure)', () => {
  it('rates how much history there is', () => {
    expect(sufficiencyOf(0, 0).level).toBe('none');
    expect(sufficiencyOf(30, 10).level).toBe('insufficient');
    expect(sufficiencyOf(100, 30).level).toBe('limited');
    expect(sufficiencyOf(300, 56).level).toBe('good');
  });

  it('backtests on the newest two weeks only from earlier slots, and beats the baseline when there is a pattern', () => {
    const rows = [];
    for (let d = 1; d <= 56; d++) for (const [hour, booked] of [[19, true], [10, false]] as const) rows.push({ slot_date: `d${d}`, dow: ((d - 1) % 7) + 1, hour, sport: 'Futsal', booked, age_days: d });
    const r = backtest(rows);
    expect(r.status).toBe('evaluated');
    expect(r.testSlots).toBe(28); // 14 days x 2
    expect(r.brier!.patterns).toBeLessThan(r.brier!.baseline);
    expect(r.dailyMae!.patterns).toBeLessThanOrEqual(r.dailyMae!.baseline);
    expect(r.beatsBaseline).toBe(true);
    // No leakage: changing what happened in the test period doesn't change the predictions (only the score).
    const flipped = rows.map((x) => (x.age_days <= 14 ? { ...x, booked: !x.booked } : x));
    expect(backtest(flipped).brier!.baseline).toBe(r.brier!.baseline);
    expect(backtest(flipped).brier!.patterns).toBeGreaterThan(r.brier!.patterns);
  });

  it('refuses to evaluate with too little history', () => {
    expect(backtest([{ slot_date: 'x', dow: 1, hour: 9, sport: 'Futsal', booked: true, age_days: 3 }])).toMatchObject({ status: 'insufficient_data' });
  });
});

describe('GET /api/ai/demand/insights', () => {
  it('finds the consistently full and the consistently empty windows', async () => {
    const r = await insights(main.groundId);
    expect(r.status).toBe(200);
    expect(r.body.sufficiency).toMatchObject({ level: 'good', pastSlots: 168, daysOfHistory: 56 });
    expect(r.body.overallFillRate).toBeCloseTo(0.5, 2);
    expect(r.body.busiest.length).toBeGreaterThan(0);
    expect(r.body.busiest.every((w: { hour: number; fillRate: number }) => w.hour === 19 && w.fillRate === 1)).toBe(true);
    expect(r.body.underused.every((w: { hour: number; fillRate: number }) => w.hour === 10 && w.fillRate === 0)).toBe(true);
    expect(r.body.busiest[0]).toMatchObject({ offered: 8, booked: 8, label: expect.stringMatching(/^[A-Z][a-z]+days 7 PM$/) });
    expect(r.body.backtest).toMatchObject({ status: 'evaluated', beatsBaseline: true });
    expect(r.body.limitations.some((l: string) => /nothing here changes your prices/.test(l))).toBe(true);
  });

  it('compares a sport with the city only when at least 3 other venues pool into it', async () => {
    expect((await insights(main.groundId)).body.bySport[0]).toMatchObject({ sport: 'Futsal', offered: 168, area: null });
    for (let i = 0; i < 3; i++) {
      const v = await venue(otherOwner);
      for (let d = 1; d <= 7; d++) await pastSlot(v.courtId, d, 12, i === 0);
    }
    const s = (await insights(main.groundId)).body.bySport[0];
    expect(s.area).toEqual({ venues: 3, fillRate: expect.closeTo(7 / 21, 2) });
  });

  it('a new venue with no history gets an honest "none", no patterns and no backtest', async () => {
    const v = await venue(owner, 'sport_padel');
    const r = (await insights(v.groundId)).body;
    expect(r.sufficiency.level).toBe('none');
    expect(r).toMatchObject({ overallFillRate: null, busiest: [], underused: [], bySport: [], backtest: { status: 'insufficient_data' } });
  });

  it('a little history is reported but not turned into patterns', async () => {
    const v = await venue(owner, 'sport_cricket');
    for (let d = 1; d <= 5; d++) await pastSlot(v.courtId, d, 18, true);
    const r = (await insights(v.groundId)).body;
    expect(r.sufficiency).toMatchObject({ level: 'insufficient', pastSlots: 5 });
    expect(r.busiest).toEqual([]);
  });

  it('only the venue’s owner or staff, or an admin; never a discovered map place', async () => {
    expect((await request(app).get('/api/ai/demand/insights').query({ ground_id: main.groundId })).status).toBe(401);
    expect((await insights(main.groundId, player)).status).toBe(403);
    expect((await insights(main.groundId, otherOwner)).status).toBe(404);
    expect((await insights(main.groundId, admin)).status).toBe(200);
    expect((await insights('osm-way-123')).status).toBe(404);
    expect((await request(app).get('/api/ai/demand/insights').set(as(owner))).status).toBe(400);
    expect(JSON.stringify((await insights(main.groundId)).body)).not.toMatch(/@|phone|first_name|user/);
  });
});
