// Late cancellations refund only part of a payment (the venue's cancellation policy). The part the venue keeps must
// show up as revenue everywhere (analytics, owner dashboard, payments summary, revenue report), and the refunded
// part must be what was actually given back.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app, pool, register, request, uniqueUser } from './helpers.js';

type Session = Awaited<ReturnType<typeof register>>;
const as = (s: Session) => ({ Authorization: `Bearer ${s.token}` });
const tag = randomUUID().slice(0, 6);
let owner: Session, player: Session, admin: Session;
let groundId = '', courtId = '';

async function slotAhead(hoursAhead: number) {
  const t = (await pool.query<{ d: string; s: string; e: string }>(
    `WITH t AS (SELECT date_trunc('hour', app_now() + make_interval(hours => $1)) AS s)
     SELECT s::date::text AS d, to_char(s, 'HH24:MI') AS s, to_char(s + interval '30 minutes', 'HH24:MI') AS e FROM t`,
    [hoursAhead],
  )).rows[0]!;
  const r = await request(app).post('/api/slots').set(as(owner)).send({ court_id: courtId, date: t.d, start_time: t.s, end_time: t.e, price: 3000 });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return { id: r.body.id as string, date: t.d };
}
const balance = async (s: Session) => Number((await pool.query<{ b: string }>('SELECT wallet_balance AS b FROM users WHERE user_id = $1', [s.user.id])).rows[0]!.b);

beforeAll(async () => {
  [owner, player, admin] = await Promise.all([register(uniqueUser({ role: 'ground_owner' })), register(uniqueUser()), register(uniqueUser())]);
  await pool.query(`INSERT INTO user_roles (user_id, role_id) SELECT $1, role_id FROM roles WHERE role_name = 'Admin'`, [admin.user.id]);
  const g = await request(app).post('/api/grounds').set(as(owner)).send({
    name: `Refund Arena ${tag}`, description: '', address: 'Road', city: `Block ${tag}, Islamabad`, phone: '051 1112222', email: 'r@r.pk', sportIds: ['sport_futsal'], status: 'active',
  });
  groundId = g.body.id;
  await request(app).patch(`/api/admin/facilities/${groundId}/review`).set(as(admin)).send({ decision: 'approved' });
  courtId = (await request(app).post('/api/courts').set(as(owner)).send({
    facilityId: groundId, name: 'A', sportId: 'sport_futsal', courtType: 'Turf', isIndoor: 'indoor', capacity: '10', pricePerHour: '3000', description: '', status: 'active',
  })).body.id;
  // Free up to 48 hours before; half back from 24 hours before; nothing after that.
  expect((await request(app).put(`/api/grounds/${groundId}/cancellation-policy`).set(as(owner)).send({ freeHours: 48, tiers: [{ hoursBefore: 24, refundPercent: 50 }] })).status).toBe(200);
  await request(app).post('/api/wallet/topup').set(as(player)).send({ amount: 20000, idempotency_key: randomUUID() });
});
afterAll(async () => {
  try {
    await pool.query('UPDATE grounds SET is_active = false WHERE ground_id = $1', [groundId]);
  } finally {
    await pool.end();
  }
});

describe('partial refunds', () => {
  // Wallet payments for bookings were removed (players pay the venue owner directly), so these can't run; kept for the history.
  it.skip('a late cancellation refunds the policy share, and the share the venue keeps counts as revenue', async () => {
    const late = await slotAhead(30); // 30 hours ahead: inside the 50% tier
    const free = await slotAhead(60); // 60 hours ahead: free cancellation
    const book = (slotId: string) => request(app).post('/api/bookings').set(as(player)).send({ slot_id: slotId, payment_method: 'wallet', idempotency_key: randomUUID() });
    const lateId = (await book(late.id)).body.booking.id as string;
    const freeId = (await book(free.id)).body.booking.id as string;
    const before = { player: await balance(player), owner: await balance(owner) };

    expect((await request(app).patch(`/api/bookings/${lateId}/cancel`).set(as(player)).send({})).status).toBe(200);
    expect((await request(app).patch(`/api/bookings/${freeId}/cancel`).set(as(player)).send({})).status).toBe(200);
    expect(await balance(player)).toBe(before.player + 1500 + 3000);
    expect(await balance(owner)).toBe(before.owner + 1500); // the kept half is the owner's earning

    const { rows } = await pool.query<{ booking_id: string; refunded_amount: string; kept: string }>(
      `SELECT booking_id::text, refunded_amount, payment_kept(payment_status, amount, refunded_amount) AS kept FROM payments WHERE booking_id = ANY($1::bigint[])`,
      [[lateId, freeId]],
    );
    const byId = new Map(rows.map((r) => [r.booking_id, r]));
    expect(Number(byId.get(String(lateId))!.refunded_amount)).toBe(1500);
    expect(Number(byId.get(String(lateId))!.kept)).toBe(1500);
    expect(Number(byId.get(String(freeId))!.refunded_amount)).toBe(3000);
    expect(Number(byId.get(String(freeId))!.kept)).toBe(0);

    const from = late.date < free.date ? late.date : free.date;
    const to = late.date < free.date ? free.date : late.date;
    const analytics = await request(app).get('/api/analytics').set(as(owner)).query({ from, to, ground_id: groundId });
    expect(analytics.status).toBe(200);
    expect(analytics.body.kpis.revenue).toBe(1500);
    expect(analytics.body.statusBreakdown.cancelled).toBe(2);

    const report = await request(app).get('/api/reports/revenue').set(as(owner)).query({ from, to, ground_id: groundId });
    expect(report.body.summary).toEqual(expect.arrayContaining([
      { label: 'Collected', value: 'PKR 1,500' },
      { label: 'Refunded', value: 'PKR 4,500' },
    ]));

    const summary = await request(app).get('/api/payments/summary').set(as(owner));
    expect(summary.body.refundedAmount).toBe(4500);
  });

  it.skip('an owner’s refund of a completed booking gives everything back and leaves no revenue', async () => {
    const s = await slotAhead(72);
    const id = (await request(app).post('/api/bookings').set(as(player)).send({ slot_id: s.id, payment_method: 'wallet', idempotency_key: randomUUID() })).body.booking.id as string;
    // The owner cancels: always a full refund, whatever the policy says.
    expect((await request(app).patch(`/api/bookings/${id}/cancel`).set(as(owner)).send({ reason: 'Pitch maintenance' })).status).toBe(200);
    const { rows } = await pool.query<{ refunded_amount: string; kept: string }>(
      `SELECT refunded_amount, payment_kept(payment_status, amount, refunded_amount) AS kept FROM payments WHERE booking_id = $1`,
      [id],
    );
    expect(Number(rows[0]!.refunded_amount)).toBe(3000);
    expect(Number(rows[0]!.kept)).toBe(0);
  });

  it('older refunded payments without a recorded amount count as fully refunded', async () => {
    const { rows } = await pool.query<{ kept: string }>(`SELECT payment_kept('Refunded', 3000, NULL) AS kept`);
    expect(Number(rows[0]!.kept)).toBe(0);
    const paid = await pool.query<{ kept: string }>(`SELECT payment_kept('Paid', 3000, NULL) AS kept, payment_kept('Pending', 3000, NULL) AS pending`);
    expect(Number(paid.rows[0]!.kept)).toBe(3000);
  });
});
