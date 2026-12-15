import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app, pool, register, request, uniqueUser, addPaymentAccount } from './helpers.js';

afterAll(() => pool.end());

type Session = Awaited<ReturnType<typeof register>>;
const as = (s: Session) => ({ Authorization: `Bearer ${s.token}` });

let owner: Session;
let otherOwner: Session;
let admin: Session;
let player: Session;
let player2: Session;
let facilityId: string;
let courtA: string;
let courtB: string;
let tomorrow: string;
const slotsA: Record<string, string> = {};
const slotsB: Record<string, string> = {};

async function day(n: number): Promise<string> {
  const { rows } = await pool.query<{ d: string }>(`SELECT (app_now() + make_interval(days => $1))::date AS d`, [n]);
  return rows[0]!.d;
}
const balance = async (s: Session) => (await request(app).get('/api/wallet').set(as(s))).body.balance as number;
const topUp = (s: Session, amount: number, key = randomUUID()) =>
  request(app).post('/api/wallet/topup').set(as(s)).send({ amount, idempotency_key: key });
const book = (s: Session, slotId: string, method: string, key = randomUUID()) =>
  request(app).post('/api/bookings').set(as(s)).send({ slot_id: slotId, payment_method: method, idempotency_key: key });
const setRules = (rules: Partial<Record<string, unknown>>) =>
  request(app)
    .put('/api/owners/me/booking-settings')
    .set(as(owner))
    .send({ autoConfirm: false, requireAdvancePayment: false, freeCancellationHours: 24, advanceBookingDays: 30, defaultSlotMinutes: 60, ...rules });
/** Moves a slot into the past (as if time had passed), keeping its length. */
async function moveToPast(slotId: string, startedHoursAgo: number, lengthHours = 1) {
  await pool.query(
    `UPDATE slots SET slot_date = (app_now() - $2 * interval '1 hour')::date,
                      start_time = date_trunc('minute', app_now() - $2 * interval '1 hour')::time,
                      end_time = date_trunc('minute', app_now() - $2 * interval '1 hour' + $3 * interval '1 hour')::time
      WHERE slot_id = $1`,
    [slotId, startedHoursAgo, lengthHours],
  );
}

beforeAll(async () => {
  owner = await register(uniqueUser({ role: 'ground_owner' }));
  otherOwner = await register(uniqueUser({ role: 'ground_owner' }));
  await addPaymentAccount(owner.token);
  player = await register(uniqueUser({ full_name: 'Sara Ahmed' }));
  player2 = await register(uniqueUser());
  admin = await register(uniqueUser());
  await pool.query(`INSERT INTO user_roles (user_id, role_id) SELECT $1, role_id FROM roles WHERE role_name = 'Admin'`, [admin.user.id]);

  const f = await request(app).post('/api/grounds').set(as(owner)).send({
    name: 'Booking Test Arena', description: '', address: 'Street 1', city: 'G-9, Islamabad', phone: '051 2000000',
    email: 'arena@matchify.test', sportIds: ['sport_futsal'], status: 'active',
  });
  facilityId = f.body.id;
  const court = (name: string) =>
    request(app).post('/api/courts').set(as(owner)).send({
      facilityId, name, sportId: 'sport_futsal', courtType: 'Turf', isIndoor: 'indoor', capacity: '10', pricePerHour: '3000', description: '', status: 'active',
    });
  courtA = (await court('Court A')).body.id;
  courtB = (await court('Court B')).body.id;
  await request(app).patch(`/api/admin/facilities/${facilityId}/review`).set(as(admin)).send({ decision: 'approved' });

  tomorrow = await day(2); // two days ahead, so it is always more than 24 hours away
  for (const h of [10, 11, 12, 13, 14, 15, 16, 17]) {
    const start = `${h}:00`.padStart(5, '0');
    const end = `${h + 1}:00`.padStart(5, '0');
    slotsA[h] = (await request(app).post('/api/slots').set(as(owner)).send({ court_id: courtA, date: tomorrow, start_time: start, end_time: end, price: 3000 })).body.id;
    slotsB[h] = (await request(app).post('/api/slots').set(as(owner)).send({ court_id: courtB, date: tomorrow, start_time: start, end_time: end, price: 3000 })).body.id;
  }
});

describe('wallet', () => {
  it('starts empty and tops up once per key', async () => {
    expect(await balance(player)).toBe(0);
    const key = randomUUID();
    const first = await topUp(player, 5000, key);
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({ balance: 5000, transaction: { amount: 5000, type: 'topup', balanceAfter: 5000 } });
    const again = await topUp(player, 5000, key);
    expect(again.body.balance).toBe(5000);
    expect(await balance(player)).toBe(5000);
  });

  it('validates amounts and keys', async () => {
    expect((await topUp(player, 50)).body.message).toMatch(/smallest amount is PKR 100/);
    expect((await topUp(player, 60_000)).status).toBe(400);
    expect((await topUp(player, 100.5)).status).toBe(400);
    expect((await request(app).post('/api/wallet/topup').set(as(player)).send({ amount: 500, idempotency_key: 'x' })).status).toBe(400);
    expect((await request(app).get('/api/wallet')).status).toBe(401);
  });

  it("refuses someone else's key", async () => {
    const key = randomUUID();
    await topUp(player2, 100, key);
    expect((await topUp(player, 100, key)).status).toBe(409);
  });

  it('only owners can withdraw, and never more than they have', async () => {
    expect((await request(app).post('/api/wallet/payout').set(as(player)).send({ amount: 100, idempotency_key: randomUUID() })).status).toBe(403);
    const res = await request(app).post('/api/wallet/payout').set(as(owner)).send({ amount: 100, idempotency_key: randomUUID() });
    expect(res.status).toBe(409);
    expect(res.body.message).toMatch(/Not enough wallet balance/);
  });
});

describe('creating bookings', () => {
  let bookingId: string;
  const key = randomUUID();

  it('refuses card payments, and owners booking', async () => {
    const card = await book(player, slotsA[10]!, 'card');
    expect(card.status).toBe(422);
    expect(card.body.message).toMatch(/send the payment details to the owner/);
    expect((await book(owner, slotsA[10]!, 'cash')).status).toBe(403);
  });

  it('pays from the wallet and waits for the owner by default', async () => {
    const res = await book(player, slotsA[10]!, 'wallet', key);
    expect(res.status).toBe(201);
    expect(res.body.outcome).toBe('awaiting_owner');
    bookingId = res.body.booking.id;
    expect(res.body.booking).toMatchObject({
      reference: `BK-${10000 + Number(bookingId)}`,
      status: 'pending',
      booking_date: tomorrow,
      start_time: '10:00',
      end_time: '11:00',
      total_amount: 3000,
      facilityName: 'Booking Test Arena',
      courtName: 'Court A',
      sportId: 'sport_futsal',
      player_name: 'Sara Ahmed',
      attendance: 'upcoming',
      payment: { method: 'wallet', status: 'paid', amount: 3000 },
    });
    expect(res.body.booking.payment.transactionRef).toMatch(/^WAL-\d+$/);
    expect(res.body.booking.history.map((e: { id: string }) => e.id)).toEqual(expect.arrayContaining(['requested', 'paid']));
    expect(await balance(player)).toBe(2000);
  });

  it('returns the same booking for a retried request, without charging again', async () => {
    const again = await book(player, slotsA[10]!, 'wallet', key);
    expect(again.status).toBe(200);
    expect(again.body.booking.id).toBe(bookingId);
    expect(await balance(player)).toBe(2000);
    expect((await book(player2, slotsA[11]!, 'cash', key)).status).toBe(409);
  });

  it('refuses a slot that is already taken, and a clash with your own booking', async () => {
    const taken = await book(player2, slotsA[10]!, 'cash');
    expect(taken.status).toBe(409);
    expect(taken.body.message).toMatch(/just booked by someone else/);
    const clash = await book(player, slotsB[10]!, 'cash');
    expect(clash.status).toBe(422);
    expect(clash.body.message).toMatch(/You already have a booking at Booking Test Arena from 10:00 AM to 11:00 AM/);
  });

  it('refuses when the wallet is short and leaves the slot free', async () => {
    const res = await book(player, slotsA[11]!, 'wallet');
    expect(res.status).toBe(402);
    expect(res.body.message).toBe('Your wallet balance (PKR 2,000) is not enough for this booking. Top up PKR 1,000 or choose another payment method.');
    const { rows } = await pool.query('SELECT status FROM slots WHERE slot_id = $1', [slotsA[11]]);
    expect(rows[0].status).toBe('Available');
    expect(await balance(player)).toBe(2000);
  });

  it('tells the owner and the player', async () => {
    const { rows } = await pool.query<{ user_id: string; title: string }>(
      'SELECT user_id, title FROM notifications WHERE related_booking_id = $1 ORDER BY notification_id',
      [bookingId],
    );
    expect(rows).toEqual([
      expect.objectContaining({ user_id: owner.user.id, title: 'New booking received' }),
      expect.objectContaining({ user_id: player.user.id, title: 'Booking requested' }),
    ]);
  });

  it('applies the owner rules', async () => {
    expect((await setRules({ requireAdvancePayment: true })).status).toBe(200);
    const cash = await book(player2, slotsA[12]!, 'cash');
    expect(cash.status).toBe(422);
    expect(cash.body.message).toMatch(/needs payment up front/);

    await setRules({ autoConfirm: true });
    const confirmed = await book(player2, slotsA[12]!, 'cash');
    expect(confirmed.status).toBe(201);
    expect(confirmed.body).toMatchObject({ outcome: 'confirmed', booking: { status: 'confirmed', payment: { method: 'cash', status: 'pending' } } });

    const transfer = await book(player2, slotsA[13]!, 'bank_transfer');
    expect(transfer.body).toMatchObject({ outcome: 'awaiting_payment', booking: { status: 'pending' } });

    await setRules({ advanceBookingDays: 1 });
    const far = await book(player2, slotsA[14]!, 'cash');
    expect(far.status).toBe(422);
    expect(far.body.message).toMatch(/up to 1 days ahead/);
    await setRules({});
  });
});

describe('owner bookings', () => {
  it('lists only their own bookings with counts, filters and search', async () => {
    const res = await request(app).get('/api/bookings').set(as(owner)).query({ page_size: 50 });
    expect(res.status).toBe(200);
    expect(res.body.counts).toMatchObject({ all: 3, pending: 2, confirmed: 1 });
    expect(res.body.data).toHaveLength(3);

    const pending = await request(app).get('/api/bookings').set(as(owner)).query({ status: 'pending' });
    expect(pending.body.total).toBe(2);
    expect(pending.body.counts.all).toBe(3);

    const ref = res.body.data.find((b: { start_time: string }) => b.start_time === '10:00').reference;
    const byRef = await request(app).get('/api/bookings').set(as(owner)).query({ search: ref });
    expect(byRef.body.data).toHaveLength(1);
    const byName = await request(app).get('/api/bookings').set(as(owner)).query({ search: 'sara' });
    expect(byName.body.data.every((b: { player_name: string }) => b.player_name === 'Sara Ahmed')).toBe(true);
    const paid = await request(app).get('/api/bookings').set(as(owner)).query({ payment_status: 'paid' });
    expect(paid.body.total).toBe(1);

    const none = await request(app).get('/api/bookings').set(as(otherOwner));
    expect(none.body.total).toBe(0);
    expect((await request(app).get('/api/bookings').set(as(player))).status).toBe(403);
  });

  it('finds the booking on a slot, and hides it from others', async () => {
    const res = await request(app).get('/api/bookings/by-slot').set(as(owner)).query({ slot_id: slotsA[10] });
    expect(res.body.start_time).toBe('10:00');
    expect((await request(app).get('/api/bookings/by-slot').set(as(otherOwner)).query({ slot_id: slotsA[10] })).status).toBe(404);
    expect((await request(app).get(`/api/bookings/${res.body.id}`).set(as(player2))).status).toBe(404);
    expect((await request(app).get(`/api/bookings/${res.body.id}`).set(as(player))).status).toBe(200);
    expect((await request(app).get(`/api/bookings/${res.body.id}`).set(as(admin))).status).toBe(200);
  });

  it('confirms a pending request and records the cash payment', async () => {
    const { body } = await request(app).get('/api/bookings/by-slot').set(as(owner)).query({ slot_id: slotsA[10] });
    expect((await request(app).patch(`/api/bookings/${body.id}/confirm`).set(as(otherOwner))).status).toBe(404);
    const confirmed = await request(app).patch(`/api/bookings/${body.id}/confirm`).set(as(owner));
    expect(confirmed.body.status).toBe('confirmed');
    expect(confirmed.body.history.find((e: { id: string }) => e.id === 'confirmed').label).toBe('Confirmed by facility');
    expect((await request(app).patch(`/api/bookings/${body.id}/confirm`).set(as(owner))).status).toBe(409);

    const cash = (await request(app).get('/api/bookings/by-slot').set(as(owner)).query({ slot_id: slotsA[12] })).body;
    expect(cash.history.find((e: { id: string }) => e.id === 'confirmed').label).toBe('Confirmed automatically');
    expect((await request(app).post(`/api/bookings/${body.id}/mark-paid`).set(as(owner))).status).toBe(409); // wallet: already paid
    const paid = await request(app).post(`/api/bookings/${cash.id}/mark-paid`).set(as(owner)).send({ reference: 'Receipt 42' });
    expect(paid.body.payment).toMatchObject({ status: 'paid', transactionRef: 'Receipt 42' });
  });

  it('declines a pending transfer request, voiding the unpaid payment', async () => {
    const { body } = await request(app).get('/api/bookings/by-slot').set(as(owner)).query({ slot_id: slotsA[13] });
    const res = await request(app).patch(`/api/bookings/${body.id}/cancel`).set(as(owner)).send({ reason: 'Court maintenance' });
    expect(res.body).toMatchObject({ status: 'cancelled', cancellationReason: 'Court maintenance', payment: { status: 'void' } });
    expect(res.body.history.at(-1).label).toBe('Request rejected by facility');
    const { rows } = await pool.query('SELECT booking_status, cancelled_by FROM bookings WHERE booking_id = $1', [body.id]);
    expect(rows[0]).toEqual({ booking_status: 'Rejected', cancelled_by: 'owner' });
    const slot = await pool.query('SELECT status FROM slots WHERE slot_id = $1', [slotsA[13]]);
    expect(slot.rows[0].status).toBe('Available');
  });
});

describe('player cancellation and refunds', () => {
  it('lists the player’s own bookings', async () => {
    const res = await request(app).get('/api/bookings/mine').set(as(player));
    expect(res.body).toHaveLength(1);
    expect(res.body[0].status).toBe('confirmed');
  });

  it('respects the free-cancellation window', async () => {
    const [mine] = (await request(app).get('/api/bookings/mine').set(as(player))).body;
    // Since 6.8 a booking keeps the cancellation policy it was made under (when the policy column exists). This test
    // is about the facility's current rules, which apply to bookings without a stored policy, so drop the stored one.
    const col = await pool.query(`SELECT 1 FROM information_schema.columns WHERE table_name = 'bookings' AND column_name = 'cancellation_policy'`);
    if (col.rowCount) await pool.query('UPDATE bookings SET cancellation_policy = NULL WHERE booking_id = $1', [mine.id]);
    await setRules({ freeCancellationHours: 0 });
    expect((await request(app).patch(`/api/bookings/${mine.id}/cancel`).set(as(player))).body.message).toMatch(/doesn’t offer free cancellation/);
    await setRules({ freeCancellationHours: 168 });
    expect((await request(app).patch(`/api/bookings/${mine.id}/cancel`).set(as(player))).body.message).toMatch(/ended 168 hours before/);
    await setRules({});
    expect((await request(app).patch(`/api/bookings/${mine.id}/cancel`).set(as(player2))).status).toBe(404);
  });

  it('refunds a wallet payment straight back to the wallet', async () => {
    const [mine] = (await request(app).get('/api/bookings/mine').set(as(player))).body;
    const res = await request(app).patch(`/api/bookings/${mine.id}/cancel`).set(as(player));
    expect(res.body).toMatchObject({ status: 'cancelled', payment: { status: 'refunded' } });
    expect(res.body.history.map((e: { label: string }) => e.label)).toEqual(expect.arrayContaining(['Cancelled by player', 'Payment refunded']));
    expect(await balance(player)).toBe(5000);
    expect((await request(app).patch(`/api/bookings/${mine.id}/cancel`).set(as(player))).status).toBe(409);
    const tx = (await request(app).get('/api/wallet/transactions').set(as(player))).body;
    expect(tx.data.map((t: { type: string }) => t.type)).toEqual(['refund', 'booking_payment', 'topup']);
    expect(tx.data[0]).toMatchObject({ amount: 3000, bookingReference: mine.reference });
    const refundPayment = await request(app).post(`/api/payments/${mine.payment.id}/refund`).set(as(owner));
    expect(refundPayment.body.message).toMatch(/already been refunded/);
  });
});

describe('settlement', () => {
  it('completes finished sessions and pays the owner for wallet bookings; refunds then reverse it', async () => {
    const res = await book(player, slotsB[15]!, 'wallet');
    const id = res.body.booking.id;
    await request(app).patch(`/api/bookings/${id}/confirm`).set(as(owner));
    expect((await request(app).post(`/api/payments/${res.body.booking.payment.id}/refund`).set(as(owner))).body.message).toMatch(/Cancel the booking first/);

    await moveToPast(slotsB[15]!, 3);
    const after = await request(app).get(`/api/bookings`).set(as(owner)).query({ status: 'completed' });
    const done = after.body.data.find((b: { id: string }) => b.id === id);
    expect(done).toMatchObject({ status: 'completed', attendance: 'not_marked' });
    expect(await balance(owner)).toBe(3000);
    await request(app).get('/api/bookings').set(as(owner)); // settling again changes nothing
    expect(await balance(owner)).toBe(3000);

    const payout = await request(app).post('/api/wallet/payout').set(as(owner)).send({ amount: 2500, idempotency_key: randomUUID() });
    expect(payout.body.balance).toBe(500);
    const blocked = await request(app).post(`/api/payments/${done.payment.id}/refund`).set(as(owner));
    expect(blocked.status).toBe(409);
    expect(blocked.body.message).toMatch(/Top up your wallet first/);

    await topUp(owner, 2500);
    const playerBefore = await balance(player);
    const refunded = await request(app).post(`/api/payments/${done.payment.id}/refund`).set(as(owner));
    expect(refunded.body).toMatchObject({ status: 'refunded', bookingStatus: 'completed' });
    expect(await balance(owner)).toBe(0);
    expect(await balance(player)).toBe(playerBefore + 3000);
  });

  it('expires requests nobody confirmed before the start, returning wallet money', async () => {
    const res = await book(player, slotsB[16]!, 'wallet');
    const before = await balance(player);
    await moveToPast(slotsB[16]!, 0.25);
    const mine = (await request(app).get('/api/bookings/mine').set(as(player))).body.find((b: { id: string }) => b.id === res.body.booking.id);
    expect(mine).toMatchObject({ status: 'cancelled', payment: { status: 'refunded' } });
    expect(mine.history.map((e: { label: string }) => e.label)).toContain('Expired: not confirmed in time');
    expect(await balance(player)).toBe(before + 3000);
  });

  // Note: these move slots to "a few hours ago" today, so they assume the test is not run just after midnight.
  it('cannot confirm a request whose slot has started', async () => {
    const res = await book(player2, slotsA[17]!, 'cash');
    await moveToPast(slotsA[17]!, 0.05);
    const confirm = await request(app).patch(`/api/bookings/${res.body.booking.id}/confirm`).set(as(owner));
    expect(confirm.status).toBe(409);
    expect(confirm.body.message).toMatch(/already started/);
  });
});

describe('payments', () => {
  it('lists payments with counts and filters', async () => {
    const res = await request(app).get('/api/payments').set(as(owner)).query({ page_size: 50 });
    expect(res.status).toBe(200);
    expect(res.body.counts.all).toBe(res.body.total);
    expect(res.body.counts.refunded).toBeGreaterThanOrEqual(2);
    const p = res.body.data[0];
    expect(p).toEqual(expect.objectContaining({ bookingReference: expect.stringMatching(/^BK-/), method: expect.any(String), events: expect.any(Array) }));
    const wallet = await request(app).get('/api/payments').set(as(owner)).query({ method: 'wallet' });
    expect(wallet.body.data.every((x: { method: string }) => x.method === 'wallet')).toBe(true);
    const voided = await request(app).get('/api/payments').set(as(owner)).query({ status: 'void' });
    expect(voided.body.total).toBe(2); // the declined transfer and the request that expired unconfirmed
    expect((await request(app).get(`/api/payments/${p.id}`).set(as(owner))).body.id).toBe(p.id);
    expect((await request(app).get(`/api/payments/${p.id}`).set(as(otherOwner))).status).toBe(404);
    expect((await request(app).get('/api/payments').set(as(player))).status).toBe(403);
  });

  it('summarises revenue and builds a 7-day series', async () => {
    const summary = await request(app).get('/api/payments/summary').set(as(owner));
    expect(summary.body).toEqual({
      revenueToday: expect.any(Number), revenueWeek: expect.any(Number), revenueMonth: expect.any(Number),
      pendingAmount: expect.any(Number), pendingCount: expect.any(Number), refundedAmount: expect.any(Number), refundedCount: expect.any(Number),
    });
    expect(summary.body.refundedCount).toBeGreaterThanOrEqual(2);
    const next = await request(app).get('/api/payments/revenue').set(as(owner)).query({ range: 'next7' });
    expect(next.body).toHaveLength(7);
    expect(next.body[1]).toEqual({ date: tomorrow, label: expect.any(String), revenue: 3000, payments: 1 }); // the cash booking marked paid
    const past = await request(app).get('/api/payments/revenue').set(as(owner));
    expect(past.body).toHaveLength(7);
  });
});

describe('booking settings', () => {
  it('saves owner rules and shows them on the facility page', async () => {
    expect((await request(app).get('/api/owners/me/booking-settings').set(as(otherOwner))).body).toEqual({
      autoConfirm: false, requireAdvancePayment: false, freeCancellationHours: 24, advanceBookingDays: 30, defaultSlotMinutes: 60,
    });
    expect((await setRules({ freeCancellationHours: 500 })).status).toBe(400);
    await setRules({ autoConfirm: true, freeCancellationHours: 6 });
    const page = await request(app).get(`/api/facilities/${facilityId}`);
    expect(page.body.rules).toEqual({ autoConfirm: true, requireAdvancePayment: false, freeCancellationHours: 6, advanceBookingDays: 30 });
    expect((await request(app).get('/api/owners/me/booking-settings').set(as(player))).status).toBe(403);
  });
});
