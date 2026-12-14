// Payment history for manual payments (cash received, refunds), check-in instructions in "confirmed" notifications,
// and retries of notification emails (migration 023). Email goes to a fake mailer; local test database only.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { setMailer } from '../src/mail.js';
import { MAX_EMAIL_ATTEMPTS, sendNotificationEmails } from '../src/notifications/email.js';
import { app, pool, register, request, uniqueUser } from './helpers.js';

type Session = Awaited<ReturnType<typeof register>>;
const as = (s: Session) => ({ Authorization: `Bearer ${s.token}` });
let owner: Session;
let player: Session;
let stranger: Session;
let facilityId = '';
let n = 0;

afterAll(async () => {
  await new Promise((r) => setTimeout(r, 300));
  await pool.end();
});

async function cashBooking(): Promise<string> {
  const i = n++;
  const day = (await pool.query<{ d: string }>(`SELECT (app_now() + make_interval(days => $1))::date AS d`, [3 + i])).rows[0]!.d;
  const court = await request(app).post('/api/courts').set(as(owner)).send({ facilityId, name: `Court ${i}`, sportId: 'sport_futsal', courtType: 'Turf', isIndoor: 'indoor', capacity: '10', pricePerHour: '2000', description: '', status: 'active' });
  const slot = await request(app).post('/api/slots').set(as(owner)).send({ court_id: court.body.id, date: day, start_time: '18:00', end_time: '19:00', price: 2000 });
  const b = await request(app).post('/api/bookings').set(as(player)).send({ slot_id: slot.body.id, payment_method: 'cash', idempotency_key: randomUUID() });
  expect(b.status).toBe(201);
  return String(b.body.booking.id);
}

beforeAll(async () => {
  [owner, player, stranger] = await Promise.all([
    register(uniqueUser({ role: 'ground_owner' })), register(uniqueUser()), register(uniqueUser({ role: 'ground_owner' })),
  ]);
  const admin = await register(uniqueUser());
  await pool.query(`INSERT INTO user_roles (user_id, role_id) SELECT $1, role_id FROM roles WHERE role_name = 'Admin'`, [admin.user.id]);
  await request(app).put('/api/owners/me/booking-settings').set(as(owner))
    .send({ autoConfirm: false, requireAdvancePayment: false, freeCancellationHours: 0, advanceBookingDays: 30, defaultSlotMinutes: 60 }).expect(200);
  const f = await request(app).post('/api/grounds').set(as(owner)).send({ name: 'Ledger Arena', description: '', address: 'Street 1', city: 'G-11, Islamabad', phone: '051 2111111', email: 'ledger@matchify.test', sportIds: ['sport_futsal'], status: 'active' });
  facilityId = f.body.id;
  await request(app).patch(`/api/admin/facilities/${facilityId}/review`).set(as(admin)).send({ decision: 'approved' }).expect(200);
});

const events = async (bookingId: string) =>
  (await pool.query<{ event: string; actor_id: string | null; actor_role: string; amount: number | null; created_at: Date }>(
    'SELECT event, actor_id, actor_role, amount, created_at FROM payment_events WHERE booking_id = $1 ORDER BY event_id', [bookingId])).rows;

describe('manual payment history', () => {
  it('cash recorded as received is logged with who, when and how much; booking status is untouched; twice is refused', async () => {
    const id = await cashBooking();
    await request(app).patch(`/api/bookings/${id}/confirm`).set(as(owner)).expect(200);
    const paid = await request(app).post(`/api/bookings/${id}/mark-paid`).set(as(owner)).send({ reference: 'Receipt 7' });
    expect(paid.status).toBe(200);
    expect(paid.body.payment.status).toBe('paid');
    expect(paid.body.status).toBe('confirmed');
    const log = await events(id);
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ event: 'received', actor_id: owner.user.id, actor_role: 'owner', amount: 2000 });
    expect(log[0]!.created_at).toBeInstanceOf(Date);
    // Duplicate update: refused, and no second record.
    expect((await request(app).post(`/api/bookings/${id}/mark-paid`).set(as(owner)).send({})).status).toBe(409);
    expect(await events(id)).toHaveLength(1);
  });

  it('only this venue can record a payment; the player and another owner cannot', async () => {
    const id = await cashBooking();
    expect((await request(app).post(`/api/bookings/${id}/mark-paid`).set(as(player)).send({})).status).toBe(403);
    expect((await request(app).post(`/api/bookings/${id}/mark-paid`).set(as(stranger)).send({})).status).toBe(404);
    expect(await events(id)).toHaveLength(0);
    expect((await request(app).get(`/api/bookings/${id}`).set(as(player))).body.payment.status).toBe('pending');
  });

  it('a cancelled paid booking logs its refund with who and how much; a second refund is refused', async () => {
    const id = await cashBooking();
    await request(app).patch(`/api/bookings/${id}/confirm`).set(as(owner)).expect(200);
    await request(app).post(`/api/bookings/${id}/mark-paid`).set(as(owner)).send({}).expect(200);
    expect((await request(app).patch(`/api/bookings/${id}/cancel`).set(as(owner)).send({ reason: 'Pitch flooded' })).status).toBe(200);
    expect((await events(id)).map((e) => e.event)).toEqual(['received', 'refunded']);
    expect((await events(id))[1]).toMatchObject({ actor_id: owner.user.id, actor_role: 'owner', amount: 2000 });
    const { rows } = await pool.query<{ payment_id: string }>('SELECT payment_id FROM payments WHERE booking_id = $1', [id]);
    expect((await request(app).post(`/api/payments/${rows[0]!.payment_id}/refund`).set(as(stranger))).status).toBe(404);
    expect((await request(app).post(`/api/payments/${rows[0]!.payment_id}/refund`).set(as(player))).status).toBe(403);
    expect((await request(app).post(`/api/payments/${rows[0]!.payment_id}/refund`).set(as(owner))).status).toBe(409);
    expect((await events(id))).toHaveLength(2);
    const seen = (await request(app).get(`/api/bookings/${id}`).set(as(player))).body;
    expect(seen.payment.status).toBe('refunded');
    expect(seen.status).toBe('cancelled');
  });

  it('the database refuses an unknown payment event', async () => {
    const id = await cashBooking();
    const { rows } = await pool.query<{ payment_id: string }>('SELECT payment_id FROM payments WHERE booking_id = $1', [id]);
    await expect(pool.query(`INSERT INTO payment_events (payment_id, booking_id, actor_role, event) VALUES ($1, $2, 'owner', 'teleported')`, [rows[0]!.payment_id, id])).rejects.toThrow(/chk_payment_event/);
  });
});

describe('notifications and email', () => {
  it('a confirmation tells the player how check-in works, but never contains the code', async () => {
    const id = await cashBooking();
    await request(app).patch(`/api/bookings/${id}/confirm`).set(as(owner)).expect(200);
    const token = (await pool.query<{ token: string }>('SELECT token FROM booking_check_ins WHERE booking_id = $1', [id])).rows[0]!.token;
    const { rows } = await pool.query<{ message: string }>(`SELECT message FROM notifications WHERE related_booking_id = $1 AND title = 'Booking confirmed' AND user_id = $2`, [id, player.user.id]);
    expect(rows[0]!.message).toMatch(/show the check-in code from this booking in Matchify\. Check-in opens 60 minutes before the start\./);
    const all = (await pool.query<{ message: string }>('SELECT message FROM notifications WHERE related_booking_id = $1', [id])).rows.map((r) => r.message).join(' ');
    expect(all).not.toContain(token);
    expect(all).not.toContain(`${token.slice(0, 4)}-${token.slice(4)}`);
  });

  it('a failed send is retried on later sweeps (at most 3 tries), and a sent one is never sent again', async () => {
    const before = config.MAIL_MODE;
    config.MAIL_MODE = 'log';
    let failing = true;
    const sent: string[] = [];
    let tries = 0;
    setMailer({
      async sendPasswordReset() {},
      async send(to, subject) {
        if (to !== player.email) return;
        tries++;
        if (failing) throw new Error('SMTP 421 try again later');
        sent.push(subject);
      },
    });
    try {
      await pool.query('UPDATE notifications SET emailed_at = now() WHERE emailed_at IS NULL');
      await pool.query(`INSERT INTO notifications (user_id, notification_type, title, message) VALUES ($1, 'booking', 'Booking confirmed', 'x')`, [player.user.id]);
      await sendNotificationEmails();
      await sendNotificationEmails();
      expect(tries).toBe(2);
      failing = false;
      await sendNotificationEmails();
      expect(sent).toEqual(['Matchify: Booking confirmed']);
      await sendNotificationEmails();
      expect(tries).toBe(3);

      // Always failing: given up after MAX_EMAIL_ATTEMPTS, no endless loop.
      failing = true;
      tries = 0;
      await pool.query(`INSERT INTO notifications (user_id, notification_type, title, message) VALUES ($1, 'booking', 'Booking cancelled', 'y')`, [player.user.id]);
      for (let i = 0; i < MAX_EMAIL_ATTEMPTS + 2; i++) await sendNotificationEmails();
      expect(tries).toBe(MAX_EMAIL_ATTEMPTS);
    } finally {
      config.MAIL_MODE = before;
      setMailer({ async sendPasswordReset() {}, async send() {} });
    }
  });
});
