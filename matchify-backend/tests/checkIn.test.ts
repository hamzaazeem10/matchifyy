import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { config } from '../src/config.js';
import { setMailer } from '../src/mail.js';
import { sendNotificationEmails } from '../src/notifications/email.js';
import { lifecycleOf, normaliseToken, type LifecycleFacts } from '../src/bookings/lifecycle.js';
import { app, pool, register, request, uniqueUser } from './helpers.js';

afterAll(() => pool.end());

type Session = Awaited<ReturnType<typeof register>>;
const as = (s: Session) => ({ Authorization: `Bearer ${s.token}` });

let owner: Session;
let otherOwner: Session;
let admin: Session;
let player: Session;
let player2: Session;
let facilityId: string;
let n = 0;

const book = (s: Session, slotId: string, method = 'cash') =>
  request(app).post('/api/bookings').set(as(s)).send({ slot_id: slotId, payment_method: method, idempotency_key: randomUUID() });
const checkIn = (s: Session, id: string, token: string) => request(app).post(`/api/bookings/${id}/check-in`).set(as(s)).send({ token });
const tokenOf = async (id: string) => (await pool.query<{ token: string }>('SELECT token FROM booking_check_ins WHERE booking_id = $1', [id])).rows[0]?.token;

/**
 * A fresh bookable slot, on its own court (tests move slots to "now", where they would overlap on one court) and at
 * its own day and hour (so one player's bookings never clash).
 */
async function newSlot(): Promise<string> {
  const i = n++;
  const h = 6 + (i % 16);
  const day = (await pool.query<{ d: string }>(`SELECT (app_now() + make_interval(days => $1))::date AS d`, [2 + Math.floor(i / 16)])).rows[0]!.d;
  const court = await request(app).post('/api/courts').set(as(owner)).send({
    facilityId, name: `Court ${i + 1}`, sportId: 'sport_futsal', courtType: 'Turf', isIndoor: 'indoor', capacity: '10', pricePerHour: '2500', description: '', status: 'active',
  });
  if (court.status !== 201) throw new Error(`court failed: ${court.status} ${JSON.stringify(court.body)}`);
  const res = await request(app).post('/api/slots').set(as(owner)).send({
    court_id: court.body.id, date: day, start_time: `${String(h).padStart(2, '0')}:00`, end_time: `${String(h + 1).padStart(2, '0')}:00`, price: 2500,
  });
  if (res.status !== 201) throw new Error(`slot failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.id;
}

/** Moves a booked slot so it starts `minutes` from now (negative: already started), keeping its hour. */
async function startsIn(slotId: string, minutes: number, lengthMinutes = 60) {
  await pool.query(
    `UPDATE slots SET slot_date = (app_now() + make_interval(mins => $2))::date,
                      start_time = date_trunc('minute', app_now() + make_interval(mins => $2))::time,
                      end_time = date_trunc('minute', app_now() + make_interval(mins => $2 + $3))::time
      WHERE slot_id = $1`,
    [slotId, minutes, lengthMinutes],
  );
}

/** A confirmed cash booking for `who`, starting in `minutes`. */
async function confirmedBooking(who: Session = player, minutes = 30) {
  const slot = await newSlot();
  const res = await book(who, slot);
  expect(res.status).toBe(201);
  const id = String(res.body.booking.id);
  expect((await request(app).patch(`/api/bookings/${id}/confirm`).set(as(owner))).status).toBe(200);
  await startsIn(slot, minutes);
  return { id, slot };
}

beforeAll(async () => {
  owner = await register(uniqueUser({ role: 'ground_owner' }));
  otherOwner = await register(uniqueUser({ role: 'ground_owner' }));
  player = await register(uniqueUser({ full_name: 'Ayesha Malik' }));
  player2 = await register(uniqueUser());
  admin = await register(uniqueUser());
  await pool.query(`INSERT INTO user_roles (user_id, role_id) SELECT $1, role_id FROM roles WHERE role_name = 'Admin'`, [admin.user.id]);
  await request(app)
    .put('/api/owners/me/booking-settings')
    .set(as(owner))
    .send({ autoConfirm: false, requireAdvancePayment: false, freeCancellationHours: 0, advanceBookingDays: 30, defaultSlotMinutes: 60 })
    .expect(200);

  const f = await request(app).post('/api/grounds').set(as(owner)).send({
    name: 'Check-in Arena', description: '', address: 'Street 9', city: 'F-7, Islamabad', phone: '051 2111111',
    email: 'checkin@matchify.test', sportIds: ['sport_futsal'], status: 'active',
  });
  facilityId = f.body.id;
  await request(app).patch(`/api/admin/facilities/${facilityId}/review`).set(as(admin)).send({ decision: 'approved' });
});

describe('check-in codes', () => {
  it('are issued for every new booking: 8 characters, unique, never shown before confirmation', async () => {
    const a = await book(player, await newSlot());
    const b = await book(player2, await newSlot());
    const [ta, tb] = [await tokenOf(a.body.booking.id), await tokenOf(b.body.booking.id)];
    expect(ta).toMatch(/^[0-9A-HJKMNP-TV-Z]{8}$/);
    expect(tb).toMatch(/^[0-9A-HJKMNP-TV-Z]{8}$/);
    expect(ta).not.toBe(tb);

    // Pending: the player sees the tracker, but no code yet.
    expect(a.body.booking.lifecycle.stage).toBe('placed');
    expect(a.body.booking.lifecycle.waitingOn).toBe('venue');
    expect(a.body.booking.checkIn.state).toBe('awaiting_confirmation');
    expect(a.body.booking.checkIn.code).toBeUndefined();
  });

  it('are shown to the booking’s player only, once confirmed', async () => {
    const { id } = await confirmedBooking(player, 120);
    const token = await tokenOf(id);
    const mine = (await request(app).get('/api/bookings/mine').set(as(player))).body.find((b: { id: string }) => String(b.id) === id);
    expect(mine.checkIn.code).toBe(`${token!.slice(0, 4)}-${token!.slice(4)}`);
    expect(mine.lifecycle.stage).toBe('awaiting_check_in');
    expect(mine.checkIn.state).toBe('not_open');
    expect((await request(app).get(`/api/bookings/${id}`).set(as(player))).body.checkIn.code).toBe(mine.checkIn.code);

    // The venue never receives the code, only how many tries are left.
    const venue = await request(app).get(`/api/bookings/${id}`).set(as(owner));
    expect(venue.body.checkIn.code).toBeUndefined();
    expect(venue.body.checkIn.attemptsLeft).toBe(5);
    expect(JSON.stringify(venue.body)).not.toContain(token);
    const list = await request(app).get('/api/bookings').query({ page_size: 500 }).set(as(owner));
    expect(JSON.stringify(list.body)).not.toContain(token);
    // Strangers can't see the booking at all.
    expect((await request(app).get(`/api/bookings/${id}`).set(as(player2))).status).toBe(404);
    expect((await request(app).get(`/api/bookings/${id}`).set(as(otherOwner))).status).toBe(404);
  });
});

describe('POST /bookings/:id/check-in', () => {
  it('lets only the venue check a booking in', async () => {
    const { id } = await confirmedBooking();
    const token = (await tokenOf(id))!;
    const self = await checkIn(player, id, token);
    expect(self.status).toBe(403);
    expect(self.body.message).toMatch(/Only the venue/);
    expect((await checkIn(player2, id, token)).status).toBe(403);
    expect((await checkIn(otherOwner, id, token)).status).toBe(404);
    expect((await checkIn(admin, id, token)).status).toBe(403);
    expect((await request(app).post(`/api/bookings/${id}/check-in`).send({ token })).status).toBe(401);
  });

  it('lets the facility’s current staff check in, but not removed staff', async () => {
    const desk = await register(uniqueUser({ full_name: 'Usman Desk' }));
    await pool.query(`DELETE FROM user_roles WHERE user_id = $1`, [desk.user.id]);
    await pool.query(`INSERT INTO user_roles (user_id, role_id) SELECT $1, role_id FROM roles WHERE role_name = 'Facility Staff'`, [desk.user.id]);
    const { rows } = await pool.query<{ staff_id: string }>(
      `INSERT INTO facility_staff (ground_id, user_id, added_by) VALUES ($1, $2, $3) RETURNING staff_id`, [facilityId, desk.user.id, owner.user.id]);
    const login = await request(app).post('/api/auth/login').send({ email: desk.email, password: desk.password });
    expect(login.body.user.role).toBe('facility_staff');
    const staff = { ...desk, token: login.body.token as string };

    const a = await confirmedBooking();
    const ok = await checkIn(staff, a.id, (await tokenOf(a.id))!);
    expect(ok.status).toBe(200);
    expect(ok.body.checkIn.verifiedBy).toBe('Usman');
    expect(ok.body.checkIn.code).toBeUndefined();

    await pool.query(`UPDATE facility_staff SET removed_at = now() WHERE staff_id = $1`, [rows[0]!.staff_id]);
    const b = await confirmedBooking(player2);
    expect((await checkIn(staff, b.id, (await tokenOf(b.id))!)).status).toBe(404);
  });

  it('checks the code in, once, and records the player present', async () => {
    const { id } = await confirmedBooking();
    const token = (await tokenOf(id))!;
    const typed = `${token.slice(0, 4).toLowerCase()} - ${token.slice(4)}`; // read out loud and typed loosely
    const res = await checkIn(owner, id, typed);
    expect(res.status).toBe(200);
    expect(res.body.lifecycle.stage).toBe('checked_in');
    expect(res.body.checkIn.state).toBe('verified');
    expect(res.body.checkIn.verifiedBy).toBeTruthy();
    expect(res.body.attendance).toBe('present');
    expect(res.body.history.map((e: { id: string }) => e.id)).toContain('checked_in');
    const steps = Object.fromEntries(res.body.lifecycle.steps.map((s: { key: string; state: string; at: string | null }) => [s.key, s]));
    expect(steps.placed.state).toBe('done');
    expect(steps.confirmed.state).toBe('done');
    expect(steps.checked_in.state).toBe('current');
    expect(steps.checked_in.at).toBeTruthy();
    expect(steps.completed.state).toBe('upcoming');

    // The same code again is refused: it is used up.
    const again = await checkIn(owner, id, token);
    expect(again.status).toBe(409);
    expect(again.body.errors.reason).toBe('already_checked_in');
    // The player was told.
    const { rows } = await pool.query(`SELECT 1 FROM notifications WHERE related_booking_id = $1 AND user_id = $2 AND title = 'Checked in'`, [id, player.user.id]);
    expect(rows).toHaveLength(1);
    // A checked-in player can't cancel any more.
    const cancel = await request(app).patch(`/api/bookings/${id}/cancel`).set(as(player)).send({});
    expect(cancel.status).toBe(409);
    // A checked-in player can't then be marked as a no-show by the venue.
    const absent = await request(app).put(`/api/bookings/${id}/attendance`).set(as(owner)).send({ status: 'absent' });
    expect(absent.status).toBe(409);
  });

  it('never changes the payment: booking and payment are tracked separately', async () => {
    const { id } = await confirmedBooking();
    const res = await checkIn(owner, id, (await tokenOf(id))!);
    expect(res.status).toBe(200);
    expect(res.body.payment.method).toBe('cash');
    expect(res.body.payment.status).toBe('pending');
  });

  it('refuses another booking’s code', async () => {
    const a = await confirmedBooking();
    const b = await confirmedBooking(player2);
    const res = await checkIn(owner, a.id, (await tokenOf(b.id))!);
    expect(res.status).toBe(422);
    expect(res.body.errors.reason).toBe('invalid_code');
    expect(res.body.errors.attemptsLeft).toBe('4');
  });

  it('locks a booking after five wrong codes', async () => {
    const { id } = await confirmedBooking();
    const token = (await tokenOf(id))!;
    const wrong = token.startsWith('2222') ? '33333333' : '22222222';
    for (let i = 4; i >= 1; i--) {
      const r = await checkIn(owner, id, wrong);
      expect(r.status).toBe(422);
      expect(r.body.errors.attemptsLeft).toBe(String(i));
    }
    const fifth = await checkIn(owner, id, wrong);
    expect(fifth.status).toBe(429);
    expect(fifth.body.errors.reason).toBe('locked');
    // Even the right code waits for the lock to end.
    const right = await checkIn(owner, id, token);
    expect(right.status).toBe(429);
    expect((await request(app).get(`/api/bookings/${id}`).set(as(owner))).body.checkIn.attemptsLeft).toBe(0);
    await pool.query(`UPDATE booking_check_ins SET locked_until = now() - interval '1 second' WHERE booking_id = $1`, [id]);
    expect((await checkIn(owner, id, token)).status).toBe(200);
  });

  it('only checks in confirmed bookings inside the check-in window', async () => {
    // Pending
    const slot = await newSlot();
    const pending = await book(player, slot);
    await startsIn(slot, 30);
    const p = await checkIn(owner, pending.body.booking.id, (await tokenOf(pending.body.booking.id))!);
    expect(p.status).toBe(409);
    expect(p.body.errors.reason).toBe('not_confirmed');

    // Too early: more than an hour before the start.
    const early = await confirmedBooking(player, 180);
    const e = await checkIn(owner, early.id, (await tokenOf(early.id))!);
    expect(e.status).toBe(409);
    expect(e.body.errors.reason).toBe('too_early');
    expect(e.body.message).toMatch(/opens at/);

    // Cancelled by the venue.
    const cancelled = await confirmedBooking(player2, 30);
    await request(app).patch(`/api/bookings/${cancelled.id}/cancel`).set(as(owner)).send({ reason: 'Pitch flooded' }).expect(200);
    const c = await checkIn(owner, cancelled.id, (await tokenOf(cancelled.id))!);
    expect(c.status).toBe(409);
    expect(c.body.errors.reason).toBe('cancelled');

    // Session over: the code has expired.
    const over = await confirmedBooking(player, -120);
    const o = await checkIn(owner, over.id, (await tokenOf(over.id))!);
    expect(o.status).toBe(409);
    expect(o.body.errors.reason).toBe('expired');
  });

  it('lets exactly one of two simultaneous check-ins succeed', async () => {
    const { id } = await confirmedBooking();
    const token = (await tokenOf(id))!;
    const results = await Promise.all([checkIn(owner, id, token), checkIn(owner, id, token), checkIn(owner, id, token)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409]);
  });

  it('validates the body', async () => {
    const { id } = await confirmedBooking();
    expect((await checkIn(owner, id, '')).status).toBe(400);
    expect((await request(app).post(`/api/bookings/${id}/check-in`).set(as(owner)).send({ token: 'ABCD', extra: 1 })).status).toBe(400);
    expect((await checkIn(owner, 'abc', 'ABCDEFGH')).status).toBe(404);
  });
});

describe('the booking tracker', () => {
  it('follows a booking from placed to completed, with times', async () => {
    const slot = await newSlot();
    const created = await book(player, slot);
    const id = String(created.body.booking.id);
    expect(created.body.booking.lifecycle.steps[0]).toMatchObject({ key: 'placed', state: 'current' });

    const confirmed = await request(app).patch(`/api/bookings/${id}/confirm`).set(as(owner));
    expect(confirmed.body.lifecycle.stage).toBe('awaiting_check_in');
    expect(confirmed.body.lifecycle.steps.find((s: { key: string }) => s.key === 'confirmed').at).toBeTruthy();

    await startsIn(slot, -30, 60); // under way
    expect((await checkIn(owner, id, (await tokenOf(id))!)).status).toBe(200);
    await startsIn(slot, -90, 60); // over
    const done = (await request(app).get(`/api/bookings/${id}`).set(as(player))).body;
    expect(done.status).toBe('completed');
    expect(done.lifecycle.stage).toBe('completed');
    expect(done.lifecycle.final).toBe(true);
    expect(done.lifecycle.steps.every((s: { state: string; at: string | null }) => s.state === 'done' && s.at)).toBe(true);
    // The player keeps their (used) code, and is told the session is complete.
    expect(done.checkIn.state).toBe('verified');
    const { rows } = await pool.query(`SELECT 1 FROM notifications WHERE related_booking_id = $1 AND title = 'Booking completed'`, [id]);
    expect(rows).toHaveLength(1);
  });

  it('shows a missed session as a no-show and a declined request as rejected', async () => {
    const missed = await confirmedBooking(player, -120);
    await request(app).put(`/api/bookings/${missed.id}/attendance`).set(as(owner)).send({ status: 'absent' }).expect(200);
    const m = (await request(app).get(`/api/bookings/${missed.id}`).set(as(player))).body;
    expect(m.lifecycle.stage).toBe('no_show');
    expect(m.lifecycle.steps.find((s: { key: string }) => s.key === 'checked_in').state).toBe('skipped');
    expect(m.checkIn.state).toBe('closed');

    const slot = await newSlot();
    const req = await book(player2, slot);
    const rejected = await request(app).patch(`/api/bookings/${req.body.booking.id}/cancel`).set(as(owner)).send({ reason: 'Closed for maintenance' });
    expect(rejected.body.lifecycle.stage).toBe('rejected');
    expect(rejected.body.lifecycle.exception).toMatchObject({ key: 'rejected', reason: 'Closed for maintenance' });
    expect(rejected.body.lifecycle.steps.find((s: { key: string }) => s.key === 'confirmed').state).toBe('skipped');
  });

  it('shows a request nobody confirmed in time as expired', async () => {
    const slot = await newSlot();
    const req = await book(player, slot);
    await startsIn(slot, -10);
    // Reading settles due bookings, but settlement skips rows another transaction holds (FOR UPDATE SKIP LOCKED):
    // the AI checks that run just after a booking is made (ai/jobs.ts onBookingCreated) can briefly hold this one,
    // and then the next read settles it. So read until it has.
    const view = await vi.waitFor(async () => {
      const body = (await request(app).get(`/api/bookings/${req.body.booking.id}`).set(as(player))).body;
      expect(body.lifecycle.stage).toBe('expired');
      return body;
    }, { timeout: 5000, interval: 100 });
    expect(view.lifecycle.exception.label).toMatch(/not confirmed in time/);
  });

  it('works out stages from the stored facts alone', () => {
    const base: LifecycleFacts = {
      booking_status: 'Pending', booked_at: new Date('2026-01-01T10:00:00Z'), confirmed_at: null, completed_at: null, cancelled_at: null,
      cancelled_by: null, cancellation_reason: null, payment_method: 'Bank Transfer', payment_status: 'Pending', attendance_status: null,
      attendance_marked_at: null, checked_in_at: null, starts_at: new Date('2026-01-02T13:00:00Z'), ends_at: new Date('2026-01-02T14:00:00Z'),
      db_now: new Date('2026-01-01T11:00:00Z'),
    };
    expect(lifecycleOf(base).waitingOn).toBe('payment');
    const cancelledByPlayer = lifecycleOf({ ...base, booking_status: 'Cancelled', confirmed_at: new Date('2026-01-01T10:05:00Z'), cancelled_by: 'player', cancelled_at: new Date('2026-01-01T12:00:00Z') });
    expect(cancelledByPlayer.stage).toBe('cancelled');
    expect(cancelledByPlayer.steps.map((s) => s.state)).toEqual(['done', 'done', 'done', 'skipped', 'skipped']);
    expect(lifecycleOf({ ...base, booking_status: 'Cancelled', cancelled_by: 'system', cancelled_at: new Date() }).exception?.label).toMatch(/payment not received/);
    expect(normaliseToken(' ab0o-il1z ')).toBe('AB00111Z');
  });
});

describe('booking emails', () => {
  it('go through the mail service and link to the booking', async () => {
    const sent: { to: string; subject: string; text: string }[] = [];
    setMailer({ async sendPasswordReset() {}, async send(to, subject, text) { sent.push({ to, subject, text }); } });
    const before = config.MAIL_MODE;
    config.MAIL_MODE = 'log';
    try {
      await pool.query('UPDATE notifications SET emailed_at = now() WHERE emailed_at IS NULL');
      const { id } = await confirmedBooking();
      await checkIn(owner, id, (await tokenOf(id))!).expect(200);
      await sendNotificationEmails();
      const toPlayer = sent.filter((m) => m.to === player.email).map((m) => m.subject);
      expect(toPlayer).toEqual(expect.arrayContaining(['Matchify: Booking requested', 'Matchify: Booking confirmed', 'Matchify: Checked in']));
      expect(sent.find((m) => m.to === player.email)!.text).toContain('/my-bookings');
      const toOwner = sent.find((m) => m.to === owner.email && m.subject === 'Matchify: New booking received');
      expect(toOwner?.text).toContain(`/bookings/${id}`);
      // No code ever goes out by email.
      expect(sent.some((m) => m.text.includes(id) && m.text.match(/[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}/))).toBe(false);
    } finally {
      config.MAIL_MODE = before;
    }
  });
});
