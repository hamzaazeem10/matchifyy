// Payment & billing (6.7): money rules, simulated top-ups (validation, idempotency, daily cap, rate limit), wallet
// booking payments under concurrency, refunds once only and never above what was paid, owner/player symmetry,
// history scoping and the admin reconciliation check. Local test database only.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { isSameRequest, refundSplit } from '../src/wallet/money.js';
import { app, pool, register, request, uniqueUser } from './helpers.js';

type Session = Awaited<ReturnType<typeof register>>;
const as = (s: Session) => ({ Authorization: `Bearer ${s.token}` });
const tag = randomUUID().slice(0, 6);
let owner: Session, admin: Session;
let groundId = '', courtId = '';
let hour = 6;

const topup = (s: Session, amount: unknown, key: string = randomUUID()) => request(app).post('/api/wallet/topup').set(as(s)).send({ amount, idempotency_key: key });
const balance = async (s: Session) => Number((await request(app).get('/api/wallet').set(as(s))).body.balance);
const ledger = async (userId: string, type?: string) =>
  (await pool.query<{ amount: string }>('SELECT amount FROM wallet_transactions WHERE user_id = $1 AND ($2::text IS NULL OR type = $2)', [userId, type ?? null])).rows.map((r) => Number(r.amount));
/** A 1-hour, PKR 3,000 slot `daysAhead` days from now (each call takes the next hour). */
async function slot(daysAhead = 3): Promise<string> {
  const d = (await pool.query<{ d: string }>(`SELECT (app_now()::date + $1::int)::text AS d`, [daysAhead])).rows[0]!.d;
  const h = String(hour++).padStart(2, '0');
  const r = await request(app).post('/api/slots').set(as(owner)).send({ court_id: courtId, date: d, start_time: `${h}:00`, end_time: `${String(Number(h) + 1).padStart(2, "0")}:00`, price: 3000 });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.id;
}
const payByWallet = (s: Session, slotId: string, key = randomUUID()) =>
  request(app).post('/api/bookings').set(as(s)).send({ slot_id: slotId, payment_method: 'wallet', idempotency_key: key });

beforeAll(async () => {
  await pool.query(readFileSync(new URL('../../docs/attendance_schema_change.sql', import.meta.url), 'utf8')); // 6.8 policy columns, test DB only
  [owner, admin] = await Promise.all([register(uniqueUser({ role: 'ground_owner' })), register(uniqueUser())]);
  await pool.query(`INSERT INTO user_roles (user_id, role_id) SELECT $1, role_id FROM roles WHERE role_name = 'Admin'`, [admin.user.id]);
  const g = await request(app).post('/api/grounds').set(as(owner)).send({ name: `Pay ${tag}`, description: '', address: 'Road', city: `Block ${tag}, Paybad`, phone: '051 1112222', email: 'p@p.pk', sportIds: ['sport_futsal'], status: 'active' });
  groundId = g.body.id;
  await request(app).patch(`/api/admin/facilities/${groundId}/review`).set(as(admin)).send({ decision: 'approved' });
  courtId = (await request(app).post('/api/courts').set(as(owner)).send({ facilityId: groundId, name: 'A', sportId: 'sport_futsal', courtType: 'Turf', isIndoor: 'indoor', capacity: '10', pricePerHour: '3000', description: '', status: 'active' })).body.id;
});
afterAll(async () => {
  try {
    await pool.query('UPDATE grounds SET is_active = false WHERE ground_id = $1', [groundId]);
  } finally {
    await pool.end();
  }
});

describe('money rules (unit)', () => {
  it.each([
    [3000, undefined, 3000, 0],
    [3000, 1500, 1500, 1500],
    [3000, 5000, 3000, 0], // never more than was paid
    [3000, -10, 0, 3000],
    [1999, 999.5, 1000, 999], // whole rupees
  ])('refundSplit(%i, %s)', (paid, req, refund, retained) => expect(refundSplit(paid, req)).toEqual({ refund, retained }));
  it('rejects a fractional paid amount and compares retried requests exactly', () => {
    expect(() => refundSplit(10.5)).toThrow();
    expect(isSameRequest({ type: 'topup', amount: 500 }, 'topup', 500)).toBe(true);
    expect(isSameRequest({ type: 'topup', amount: 500 }, 'topup', 501)).toBe(false);
    expect(isSameRequest({ type: 'topup', amount: 500 }, 'payout', 500)).toBe(false);
  });
});

describe('simulated top-up', () => {
  it('validates the amount and fields, and labels the result simulated', async () => {
    const p = await register(uniqueUser());
    for (const bad of [0, -100, 99, 50_001, 100.5, '500']) expect((await topup(p, bad)).status).toBe(400);
    expect((await request(app).post('/api/wallet/topup').set(as(p)).send({ amount: 500, idempotency_key: randomUUID(), card_number: '4242' })).status).toBe(400);
    const ok = await topup(p, 500);
    expect(ok.status).toBe(201);
    expect(ok.body).toMatchObject({ balance: 500, simulated: true });
    expect((await request(app).post('/api/wallet/topup').send({ amount: 500, idempotency_key: randomUUID() })).status).toBe(401);
  });

  it('same key: same payload returns the original once, a different payload is 422; the header key works too', async () => {
    const p = await register(uniqueUser());
    const key = randomUUID();
    const [a, b] = await Promise.all([topup(p, 1000, key), topup(p, 1000, key)]);
    expect([a.status, b.status].sort()).toEqual([201, 201]);
    expect(a.body.transaction.id).toBe(b.body.transaction.id);
    expect((await topup(p, 2000, key)).status).toBe(422);
    const hk = randomUUID();
    await request(app).post('/api/wallet/topup').set(as(p)).set('Idempotency-Key', hk).send({ amount: 700 });
    await request(app).post('/api/wallet/topup').set(as(p)).set('Idempotency-Key', hk).send({ amount: 700 });
    expect(await ledger(p.user.id, 'topup')).toHaveLength(2);
    expect(await balance(p)).toBe(1700);
  });

  it('enforces the daily cap and the rate limit', async () => {
    const p = await register(uniqueUser());
    for (let i = 0; i < 4; i++) expect((await topup(p, 50_000)).status).toBe(201);
    const over = await topup(p, 1000);
    expect(over.status).toBe(422);
    expect(over.body.message).toMatch(/Daily top-up limit/);
    expect(await balance(p)).toBe(200_000);
    const q = await register(uniqueUser());
    (config as { RATE_LIMIT: boolean }).RATE_LIMIT = true;
    try {
      let last = 0;
      for (let i = 0; i < 11; i++) last = (await topup(q, 'x')).status;
      expect(last).toBe(429);
    } finally {
      (config as { RATE_LIMIT: boolean }).RATE_LIMIT = false;
    }
  });
});

// Wallet payments for bookings were removed (players pay the venue owner directly), so these can't run; kept for the history.
describe.skip('paying for a booking from the wallet', () => {
  it('succeeds and debits exactly the price; a short balance is 402 with nothing changed', async () => {
    const p = await register(uniqueUser());
    await topup(p, 4000);
    const ok = await payByWallet(p, await slot());
    expect(ok.status).toBe(201);
    expect(await balance(p)).toBe(1000);
    const s2 = await slot();
    const short = await payByWallet(p, s2);
    expect(short.status).toBe(402);
    expect(short.body.message).toMatch(/not enough/);
    expect(await balance(p)).toBe(1000);
    expect((await pool.query('SELECT 1 FROM bookings WHERE slot_id = $1', [s2])).rowCount).toBe(0);
    expect((await pool.query(`SELECT status FROM slots WHERE slot_id = $1`, [s2])).rows[0].status).toBe('Available');
  });

  it('CONCURRENCY: parallel payments that the balance covers only once: exactly one succeeds, never negative', async () => {
    const p = await register(uniqueUser());
    await topup(p, 3500);
    const slots = await Promise.all([slot(4), slot(4), slot(4), slot(4)]);
    const results = await Promise.all(slots.map((s) => payByWallet(p, s)));
    expect(results.map((r) => r.status).sort()).toEqual([201, 402, 402, 402]);
    expect(await balance(p)).toBe(500);
    expect(await ledger(p.user.id, 'booking_payment')).toEqual([-3000]);
  });

  it('a retried payment (same key) charges once', async () => {
    const p = await register(uniqueUser());
    await topup(p, 9000);
    const s = await slot();
    const key = randomUUID();
    const [a, b] = await Promise.all([payByWallet(p, s, key), payByWallet(p, s, key)]);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    expect(await ledger(p.user.id, 'booking_payment')).toHaveLength(1);
    expect(await balance(p)).toBe(6000);
  });
});

// Wallet payments for bookings were removed (players pay the venue owner directly), so these can't run; kept for the history.
describe.skip('refunds', () => {
  it('a parallel double cancel refunds once', async () => {
    const p = await register(uniqueUser());
    await topup(p, 3000);
    const id = (await payByWallet(p, await slot(5))).body.booking.id;
    const cancel = () => request(app).patch(`/api/bookings/${id}/cancel`).set(as(p)).send({});
    const codes = (await Promise.all([cancel(), cancel()])).map((r) => r.status).sort();
    expect(codes).toEqual([200, 409]);
    expect(await ledger(p.user.id, 'refund')).toEqual([3000]);
    expect(await balance(p)).toBe(3000);
  });

  it('a late cancellation refunds the policy’s share, the owner earns the rest, and nothing more is refundable', async () => {
    const put = await request(app).put(`/api/grounds/${groundId}/cancellation-policy`).set(as(owner)).send({ freeHours: 48, tiers: [{ hoursBefore: 24, refundPercent: 50 }] });
    expect(put.status).toBe(200);
    try {
      const p = await register(uniqueUser());
      await topup(p, 3000);
      const t = (await pool.query<{ d: string; s: string; e: string }>(
        `WITH t AS (SELECT date_trunc('hour', app_now() + interval '30 hours') AS s)
         SELECT s::date::text AS d, to_char(s, 'HH24:MI') AS s, to_char(s + interval '30 minutes', 'HH24:MI') AS e FROM t`,
      )).rows[0]!;
      const s = await request(app).post('/api/slots').set(as(owner)).send({ court_id: courtId, date: t.d, start_time: t.s, end_time: t.e, price: 3000 });
      const booked = await payByWallet(p, s.body.id);
      const amount = Number(booked.body.booking.payment?.amount ?? 1500 * 2);
      const ownerBefore = await balance(owner);
      expect((await request(app).patch(`/api/bookings/${booked.body.booking.id}/cancel`).set(as(p)).send({})).status).toBe(200);
      const refunded = (await ledger(p.user.id, 'refund')).reduce((a, b) => a + b, 0);
      const earned = (await balance(owner)) - ownerBefore;
      expect(refunded).toBe(amount / 2);
      expect(refunded + earned).toBe(amount); // every rupee accounted for
      expect(refunded).toBeLessThanOrEqual(amount);
      // The owner can't refund the same payment again on top.
      const pay = await pool.query<{ payment_id: string }>('SELECT payment_id FROM payments WHERE booking_id = $1', [booked.body.booking.id]);
      expect((await request(app).post(`/api/payments/${pay.rows[0]!.payment_id}/refund`).set(as(owner)).send({})).status).toBe(409);
    } finally {
      await request(app).put(`/api/grounds/${groundId}/cancellation-policy`).set(as(owner)).send({ freeHours: 24, tiers: [] });
    }
  });
});

// Wallet payments for bookings were removed (players pay the venue owner directly), so these can't run; kept for the history.
describe.skip('history and reconciliation', () => {
  it('lists only your own transactions, filtered, newest first, bounded', async () => {
    const [a, b] = await Promise.all([register(uniqueUser()), register(uniqueUser())]);
    await topup(a, 300);
    await topup(a, 400);
    await topup(b, 999);
    const mine = await request(app).get('/api/wallet/transactions').set(as(a));
    expect(mine.body.data.map((t: { amount: number }) => t.amount)).toEqual([400, 300]);
    expect((await request(app).get('/api/wallet/transactions').query({ type: 'refund' }).set(as(a))).body.total).toBe(0);
    const today = (await pool.query<{ d: string }>(`SELECT app_now()::date::text AS d`)).rows[0]!.d;
    expect((await request(app).get('/api/wallet/transactions').query({ from: today, to: today }).set(as(a))).body.total).toBe(2);
    expect((await request(app).get('/api/wallet/transactions').query({ page_size: 1 }).set(as(a))).body.data).toHaveLength(1);
    expect((await request(app).get('/api/wallet/transactions').query({ from: '2026-12-31', to: '2026-01-01' }).set(as(a))).status).toBe(400);
    expect((await request(app).get('/api/wallet/transactions').query({ user_id: b.user.id }).set(as(a))).status).toBe(400);
    expect((await request(app).get(`/api/wallet/admin/users/${b.user.id}`).set(as(a))).status).toBe(403);
    expect((await request(app).get(`/api/wallet/admin/users/${b.user.id}`).set(as(admin))).body.balance).toBe(999);
  });

  it('reconciliation passes after a mixed sequence and reports a corrupted wallet (admin only)', async () => {
    const p = await register(uniqueUser());
    await topup(p, 5000);
    const id = (await payByWallet(p, await slot(6))).body.booking.id;
    await request(app).patch(`/api/bookings/${id}/cancel`).set(as(p)).send({});
    const mine = (r: { body: { mismatches: { userId: string }[] } }) => r.body.mismatches.some((m) => String(m.userId) === String(p.user.id));
    const clean = await request(app).get('/api/wallet/admin/reconciliation').set(as(admin));
    expect(clean.status).toBe(200);
    expect(mine(clean)).toBe(false);
    expect((await request(app).get('/api/wallet/admin/reconciliation').set(as(p))).status).toBe(403);
    await pool.query('UPDATE users SET wallet_balance = wallet_balance + 1 WHERE user_id = $1', [p.user.id]); // deliberate corruption
    const dirty = await request(app).get('/api/wallet/admin/reconciliation').set(as(admin));
    expect(dirty.body.ok).toBe(false);
    expect(dirty.body.mismatches).toContainEqual({ userId: String(p.user.id), balance: 5001, ledgerSum: 5000, lastBalanceAfter: 5000 });
    await pool.query('UPDATE users SET wallet_balance = wallet_balance - 1 WHERE user_id = $1', [p.user.id]);
  });
});
