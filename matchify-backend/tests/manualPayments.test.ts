// Manual owner-to-player payments (migration 020, payments/manual.ts): the owner's bank details and QR code, the hold,
// the player's submission, the owner's approval or rejection, the balance, expiry, and the audit trail.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setMailer } from '../src/mail.js';
import { addPaymentAccount, app, pool, register, request, uniqueUser } from './helpers.js';

type Session = Awaited<ReturnType<typeof register>>;
const as = (s: Session) => ({ Authorization: `Bearer ${s.token}` });
const tag = randomUUID().slice(0, 6);
// The smallest valid PNG (1x1), and bytes that only claim to be one.
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const FAKE_PNG = `data:image/png;base64,${Buffer.from('<script>alert(1)</script>').toString('base64')}`;

let owner: Session, otherOwner: Session, admin: Session, staff: Session, players: Session[];
let groundId = '', courtId = '', day = '';
let hour = 6;

const makeSlot = async (price = 3000) => {
  const start = `${String(hour).padStart(2, '0')}:00`;
  const end = `${String(hour + 1).padStart(2, '0')}:00`;
  hour++;
  const r = await request(app).post('/api/slots').set(as(owner)).send({ court_id: courtId, date: day, start_time: start, end_time: end, price });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.id as string;
};
const book = (p: Session, slotId: string, method = 'bank_transfer') =>
  request(app).post('/api/bookings').set(as(p)).send({ slot_id: slotId, payment_method: method, idempotency_key: randomUUID() });
const payment = (s: Session, id: string) => request(app).get(`/api/bookings/${id}/payment`).set(as(s));
const submit = (s: Session, id: string, body: Record<string, unknown>) => request(app).post(`/api/bookings/${id}/payment/submission`).set(as(s)).send(body);
const review = (s: Session, id: string, body: Record<string, unknown>) => request(app).post(`/api/bookings/${id}/payment/review`).set(as(s)).send(body);
let refs = 0;
const ref = () => `TXN-${tag}-${++refs}`;

beforeAll(async () => {
  [owner, otherOwner, admin, ...players] = await Promise.all([
    register(uniqueUser({ role: 'ground_owner' })), register(uniqueUser({ role: 'ground_owner' })), register(uniqueUser()),
    ...Array.from({ length: 4 }, () => register(uniqueUser())),
  ]);
  await pool.query(`INSERT INTO user_roles (user_id, role_id) SELECT $1, role_id FROM roles WHERE role_name = 'Admin'`, [admin.user.id]);
  const g = await request(app).post('/api/grounds').set(as(owner)).send({ name: `Pay ${tag}`, description: '', address: 'Road', city: `Block ${tag}, Payabad`, phone: '051 1112222', email: 'p@p.pk', sportIds: ['sport_futsal'], status: 'active' });
  groundId = g.body.id;
  await request(app).patch(`/api/admin/facilities/${groundId}/review`).set(as(admin)).send({ decision: 'approved' }).expect(200);
  courtId = (await request(app).post('/api/courts').set(as(owner)).send({ facilityId: groundId, name: 'A', sportId: 'sport_futsal', courtType: 'Turf', isIndoor: 'indoor', capacity: '10', pricePerHour: '3000', description: '', status: 'active' })).body.id;
  const d = await pool.query<{ d: string }>(`SELECT (app_now()::date + 3)::text AS d`);
  day = d.rows[0]!.d;
  // Front-desk staff at this venue, signed in through the real invitation email.
  const sent: { to: string; text: string }[] = [];
  setMailer({ async sendPasswordReset() {}, send: async (to: string, _subject: string, text: string) => void sent.push({ to, text }) });
  const email = `desk-${tag}@matchify.test`;
  const invite = await request(app).post('/api/staff').set(as(owner)).send({ fullName: 'Desk Person', email, phone: `0301 ${String(Date.now()).slice(-7)}`, facilityIds: [groundId] });
  expect(invite.status, JSON.stringify(invite.body)).toBe(201);
  const token = decodeURIComponent(/token=([^&\s]+)/.exec(sent.find((m) => m.to === email)!.text)![1]!);
  await request(app).post('/api/auth/reset-password').send({ token, newPassword: 'Desk#Pass2026' }).expect(200);
  const login = await request(app).post('/api/auth/login').send({ email, password: 'Desk#Pass2026' });
  staff = { token: login.body.token } as Session;
});
afterAll(async () => {
  try {
    await pool.query('UPDATE grounds SET is_active = false WHERE ground_id = $1', [groundId]);
  } finally {
    await pool.end();
  }
});

describe('owner bank details', () => {
  it('only owners manage them; validated; QR checked by its bytes; removable', async () => {
    expect((await request(app).get('/api/owners/me/payment-account').set(as(players[0]!))).status).toBe(403);
    expect((await request(app).get('/api/owners/me/payment-account')).status).toBe(401);
    expect((await request(app).get('/api/owners/me/payment-account').set(as(otherOwner))).body.account).toBeNull();

    const put = (body: Record<string, unknown>) => request(app).put('/api/owners/me/payment-account').set(as(otherOwner)).send(body);
    const base = { accountTitle: 'Other Arena', bankName: 'HBL', accountNumber: '1234 5678 9012' };
    const bad = await put({ ...base, accountNumber: 'abc' });
    expect(bad.status).toBe(400);
    expect(bad.body.errors.accountNumber).toMatch(/IBAN/);
    expect((await put({ ...base, advancePercent: 5 })).status).toBe(400);
    expect((await put({ ...base, owner_id: owner.user.id })).status).toBe(400); // unknown fields refused
    const fake = await put({ ...base, qrImage: FAKE_PNG });
    expect(fake.status).toBe(400);
    expect(fake.body.message).toMatch(/valid PNG/);

    const ok = await put({ ...base, qrImage: PNG, advancePercent: 50 });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.account).toMatchObject({ accountNumber: '123456789012', hasQr: true, advancePercent: 50 });
    const qr = await request(app).get('/api/owners/me/payment-account/qr').set(as(otherOwner));
    expect(qr.status).toBe(200);
    expect(qr.headers['content-type']).toBe('image/png');
    expect(qr.headers['cache-control']).toBe('private, no-store');
    // Leaving qrImage out keeps it; null removes it.
    expect((await put(base)).body.account.hasQr).toBe(true);
    expect((await put({ ...base, qrImage: null })).body.account.hasQr).toBe(false);
    expect((await request(app).delete('/api/owners/me/payment-account').set(as(otherOwner))).body.account).toBeNull();
  });

  it('without bank details a venue takes no bank-transfer bookings', async () => {
    const res = await book(players[0]!, await makeSlot());
    expect(res.status).toBe(422);
    expect(res.body.message).toMatch(/hasn’t added its bank details/);
  });
});

describe('a bank-transfer booking', () => {
  beforeAll(async () => {
    await addPaymentAccount(owner.token, { qrImage: PNG });
  });

  it('holds the slot, shows the payee to the player and the venue only, and never confirms on its own', async () => {
    const res = await book(players[0]!, await makeSlot());
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.outcome).toBe('awaiting_payment');
    expect(res.body.booking.payment.transfer).toMatchObject({ verification: 'awaiting_submission', advanceDue: 3000 });
    const id = res.body.booking.id;

    const view = await payment(players[0]!, id);
    expect(view.status).toBe(200);
    expect(view.body).toMatchObject({ status: 'awaiting_submission', amount: 3000, advanceDue: 3000, hasQr: true, canSubmit: true, payeeChanged: false });
    expect(view.body.payee).toMatchObject({ bankName: 'Meezan Bank', accountNumber: 'PK36MEZN0001234567890123' });
    expect(Date.parse(view.body.holdExpiresAt) - Date.now()).toBeLessThanOrEqual(60 * 60 * 1000 + 5000);
    expect(view.body.history.map((e: { event: string }) => e.event)).toEqual(['created']);
    expect((await request(app).get(`/api/bookings/${id}/payment/qr`).set(as(players[0]!))).headers['content-type']).toBe('image/png');
    // Another player, another owner: not found. Staff and admin can look.
    expect((await payment(players[1]!, id)).status).toBe(404);
    expect((await request(app).get(`/api/bookings/${id}/payment/qr`).set(as(players[1]!))).status).toBe(404);
    expect((await payment(otherOwner, id)).status).toBe(404);
    expect((await payment(staff, id)).status).toBe(200);
    expect((await payment(admin, id)).status).toBe(200);
    // The old shortcuts can't skip verification.
    expect((await request(app).patch(`/api/bookings/${id}/confirm`).set(as(owner)).send({})).status).toBe(409);
    expect((await request(app).post(`/api/bookings/${id}/mark-paid`).set(as(owner)).send({})).status).toBe(409);
    expect((await review(owner, id, { decision: 'approve' })).status).toBe(409); // nothing submitted yet
  });

  it('checks the amount and reference, refuses doubles, and waits for the owner', async () => {
    const id = (await book(players[1]!, await makeSlot())).body.booking.id;
    expect((await submit(players[1]!, id, { amount: 1000, reference: ref() })).status).toBe(422); // under the advance
    expect((await submit(players[1]!, id, { amount: 9000, reference: ref() })).status).toBe(422); // over the total
    expect((await submit(players[1]!, id, { amount: 3000, reference: 'ab' })).status).toBe(400);
    expect((await submit(players[1]!, id, { amount: 3000, reference: ref(), receiptImage: FAKE_PNG })).status).toBe(400);
    expect((await submit(players[2]!, id, { amount: 3000, reference: ref() })).status).toBe(404); // not their booking
    expect((await submit(owner, id, { amount: 3000, reference: ref() })).status).toBe(403);

    const reference = ref();
    const sent = await submit(players[1]!, id, { amount: 3000, reference, receiptImage: PNG });
    expect(sent.status, JSON.stringify(sent.body)).toBe(200);
    expect(sent.body).toMatchObject({ status: 'awaiting_review', canSubmit: false, submission: { amount: 3000, reference, hasReceipt: true } });
    expect(sent.body.holdExpiresAt).toBeUndefined();
    expect((await submit(players[1]!, id, { amount: 3000, reference: ref() })).status).toBe(409);
    const booking = await request(app).get(`/api/bookings/${id}`).set(as(players[1]!));
    expect(booking.body.status).toBe('pending');
    expect(booking.body.payment).toMatchObject({ status: 'pending', transfer: { verification: 'awaiting_review' } });
    expect((await request(app).get(`/api/bookings/${id}/payment/receipt`).set(as(owner))).headers['content-type']).toBe('image/png');
    expect((await request(app).get(`/api/bookings/${id}/payment/receipt`).set(as(players[2]!))).status).toBe(404);
    const { rows } = await pool.query(`SELECT 1 FROM notifications WHERE user_id = $1 AND title = 'Transfer to verify'`, [owner.user.id]);
    expect(rows.length).toBeGreaterThan(0);

    // The same bank reference can't pay for a second booking at this owner.
    const second = (await book(players[1]!, await makeSlot())).body.booking.id;
    expect((await submit(players[1]!, second, { amount: 3000, reference: reference.toLowerCase() })).status).toBe(409);
  });

  it('a rejection needs a reason and lets the player correct it; approval confirms, once, and is audited', async () => {
    const id = (await book(players[2]!, await makeSlot())).body.booking.id;
    await submit(players[2]!, id, { amount: 3000, reference: ref() }).expect(200);
    expect((await review(owner, id, { decision: 'reject' })).status).toBe(400);
    expect((await review(players[2]!, id, { decision: 'approve' })).status).toBe(403);
    expect((await review(otherOwner, id, { decision: 'approve' })).status).toBe(404);
    const rejected = await review(owner, id, { decision: 'reject', note: 'Nothing arrived from that reference.' });
    expect(rejected.status, JSON.stringify(rejected.body)).toBe(200);
    expect(rejected.body).toMatchObject({ status: 'rejected', reviewNote: 'Nothing arrived from that reference.' });

    const again = await submit(players[2]!, id, { amount: 3000, reference: ref() });
    expect(again.status).toBe(200);
    // Two approvals at once (owner and staff): exactly one wins.
    const [a, b] = await Promise.all([review(owner, id, { decision: 'approve' }), review(staff, id, { decision: 'approve' })]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const done = a.status === 200 ? a.body : b.body;
    expect(done).toMatchObject({ status: 'approved', approvedAmount: 3000, balanceDue: 0 });
    expect(done.history.map((e: { event: string }) => e.event)).toEqual(['created', 'submitted', 'rejected', 'submitted', 'approved']);
    const booking = (await request(app).get(`/api/bookings/${id}`).set(as(players[2]!))).body;
    expect(booking.status).toBe('confirmed');
    expect(booking.payment.status).toBe('paid');
    const { rows } = await pool.query(`SELECT 1 FROM notifications WHERE user_id = $1 AND title = 'Payment approved'`, [players[2]!.user.id]);
    expect(rows.length).toBe(1);
  });

  it('a part payment leaves a balance for the venue to record', async () => {
    await addPaymentAccount(owner.token, { advancePercent: 30 });
    // Revenue counts what the venue has received: the advance once approved, the rest once the balance is recorded.
    const revenue = async () => ((await request(app).get('/api/payments/revenue?range=next7').set(as(owner))).body as { revenue: number }[]).reduce((t, d) => t + d.revenue, 0);
    const before = await revenue();
    const id = (await book(players[3]!, await makeSlot(3000))).body.booking.id;
    expect((await payment(players[3]!, id)).body.advanceDue).toBe(900);
    await submit(players[3]!, id, { amount: 900, reference: ref() }).expect(200);
    const ok = await review(staff, id, { decision: 'approve' });
    expect(ok.body).toMatchObject({ status: 'approved', approvedAmount: 900, balanceDue: 2100 });
    expect((await request(app).get(`/api/bookings/${id}`).set(as(owner))).body.payment.transfer.balanceDue).toBe(2100);
    expect(await revenue()).toBe(before + 900);
    const bal = await request(app).post(`/api/bookings/${id}/payment/balance`).set(as(owner)).send({});
    expect(bal.status, JSON.stringify(bal.body)).toBe(200);
    expect((await request(app).post(`/api/bookings/${id}/payment/balance`).set(as(owner)).send({})).status).toBe(409);
    expect((await payment(owner, id)).body.balanceDue).toBe(0);
    expect(await revenue()).toBe(before + 3000);
    await addPaymentAccount(owner.token, { advancePercent: 100 });
  });

  it('a hold that runs out frees the slot; approving after the booking ended is refused', async () => {
    const slotId = await makeSlot();
    const id = (await book(players[0]!, slotId)).body.booking.id;
    await pool.query(`UPDATE payments SET hold_expires_at = now() - interval '1 minute' WHERE booking_id = $1`, [id]);
    expect((await submit(players[0]!, id, { amount: 3000, reference: ref() })).status).toBe(409);
    const view = await payment(players[0]!, id);
    expect(view.body.status).toBe('closed');
    expect(view.body.history.map((e: { event: string }) => e.event)).toContain('expired');
    expect((await request(app).get(`/api/bookings/${id}`).set(as(players[0]!))).body.status).toBe('cancelled');
    expect((await book(players[1]!, slotId, 'cash')).status).toBe(201); // the slot is free again

    // Submitted, then the player cancels before the owner looks: the transfer is closed and can't be approved.
    const other = (await book(players[0]!, await makeSlot())).body.booking.id;
    await submit(players[0]!, other, { amount: 3000, reference: ref() }).expect(200);
    await request(app).patch(`/api/bookings/${other}/cancel`).set(as(players[0]!)).send({ reason: 'Plans changed' }).expect(200);
    const late = await review(owner, other, { decision: 'approve' });
    expect(late.status).toBe(409);
    const closed = await payment(owner, other);
    expect(closed.body.status).toBe('closed');
    expect(closed.body.history.at(-1)).toMatchObject({ event: 'cancelled', by: 'player' });
  });

  it('when the owner changes their details later, the player is told to check', async () => {
    const id = (await book(players[3]!, await makeSlot())).body.booking.id;
    await new Promise((r) => setTimeout(r, 20));
    await addPaymentAccount(owner.token, { bankName: 'UBL', accountNumber: '000111222333' });
    const view = await payment(players[3]!, id);
    expect(view.body.payeeChanged).toBe(true);
    expect(view.body.payee.bankName).toBe('Meezan Bank'); // what they were shown when they booked
  });
});

describe('guards on the shared /owners and /bookings prefixes', () => {
  it('payment guards stay on their own paths, and payment changes are rate limited per person', async () => {
    // A player is refused the owner's payment details, but the /bookings routes still answer them normally.
    expect((await request(app).get('/api/owners/me/payment-account').set(as(players[0]!))).status).toBe(403);
    expect((await request(app).get('/api/bookings/mine').set(as(players[0]!))).status).not.toBe(403);
    expect((await request(app).get('/api/owners/me/payment-account')).status).toBe(401);

    const { config } = await import('../src/config.js');
    (config as { RATE_LIMIT: boolean }).RATE_LIMIT = true;
    try {
      const codes: number[] = [];
      // An invalid body still counts: the limit comes before validation.
      for (let i = 0; i < 31; i++) codes.push((await submit(players[1]!, '999999999', {})).status);
      expect(codes.slice(0, 30).every((c) => c !== 429)).toBe(true);
      expect(codes[30]).toBe(429);
      // Reading is never limited, and other people have their own allowance.
      expect((await payment(players[1]!, '999999999')).status).not.toBe(429);
      expect((await submit(players[2]!, '999999999', {})).status).not.toBe(429);
    } finally {
      (config as { RATE_LIMIT: boolean }).RATE_LIMIT = false;
    }
  });
});
