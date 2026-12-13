// No-show risk and prevention (Phase 5): estimates only from recorded attendance, "Unknown" with no history, reminders
// that respect cancellations, confirmations and preferences and never repeat, and owner-only access. Local test
// database; the AI service is not configured, so the transparent estimate is what's tested (no external calls).
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { noShowSweep } from '../src/ai/jobs.js';
import { app, pool, recordAttendance, register, request, uniqueUser, addPaymentAccount } from './helpers.js';

let groundId = '';
afterAll(async () => {
  await new Promise((r) => setTimeout(r, 300));
  try {
    // This venue would otherwise show up in other files' venue lists (the chat assistant's "cheapest" answers).
    if (groundId) await pool.query('UPDATE grounds SET is_active = false WHERE ground_id = $1', [groundId]);
  } finally {
    await pool.end();
  }
});

type Session = Awaited<ReturnType<typeof register>>;
const as = (s: Session) => ({ Authorization: `Bearer ${s.token}` });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const tag = randomUUID().slice(0, 6);

let owner: Session, otherOwner: Session, admin: Session;
let courtId = '';
let hour = 6;

async function newSlot() {
  const day = (await pool.query<{ d: string }>(`SELECT to_char(app_now()::date + 3, 'YYYY-MM-DD') AS d`)).rows[0]!.d;
  const h = String(hour++).padStart(2, '0');
  const s = await request(app).post('/api/slots').set(as(owner)).send({ court_id: courtId, date: day, start_time: `${h}:00`, end_time: `${h}:45`, price: 2000 });
  expect(s.status, JSON.stringify(s.body)).toBe(201);
  return s.body.id as string;
}
async function book(s: Session) {
  // Bank transfer: players with missed sessions can't pay cash at the venue (an existing rule), and it's still unpaid.
  const r = await request(app).post('/api/bookings').set(as(s)).send({ slot_id: await newSlot(), payment_method: 'bank_transfer', idempotency_key: randomUUID() });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  await sleep(150); // after-booking checks (scoring, a possible owner alert) run after the response
  return r.body.booking.id as string;
}
/**
 * Moves a booking's session to start about `minutes` from Matchify's clock (Pakistan time). Each moved session is a
 * 2-minute window a few minutes after the last, so sessions on the one court never overlap.
 */
let moved = 0;
async function startsIn(bookingId: string, at: number) {
  const minutes = at + 3 * moved++;
  await pool.query(
    `UPDATE slots SET slot_date = (app_now() + make_interval(mins => $2))::date,
            start_time = date_trunc('minute', app_now() + make_interval(mins => $2))::time,
            end_time = date_trunc('minute', app_now() + make_interval(mins => $2 + 2))::time
      WHERE slot_id = (SELECT slot_id FROM bookings WHERE booking_id = $1)`,
    [bookingId, minutes],
  );
}
const risk = async (ids: string[], s: Session = owner) => request(app).get('/api/ai/no-show').query({ booking_ids: ids.join(',') }).set(as(s));
const playerWith = async (marks: ('Present' | 'Absent')[]) => {
  const p = await register(uniqueUser({ full_name: `Nsp ${tag}` }));
  if (marks.length) await recordAttendance(p.user.id, courtId, owner.user.id, marks);
  return p;
};
const notes = async (userId: string, title: string) => (await pool.query(`SELECT message FROM notifications WHERE user_id = $1 AND title = $2`, [userId, title])).rows;

beforeAll(async () => {
  [owner, otherOwner, admin] = await Promise.all([register(uniqueUser({ role: 'ground_owner' })), register(uniqueUser({ role: 'ground_owner' })), register(uniqueUser())]);
  await addPaymentAccount(owner.token);
  await pool.query(`INSERT INTO user_roles (user_id, role_id) SELECT $1, role_id FROM roles WHERE role_name = 'Admin'`, [admin.user.id]);
  const g = await request(app).post('/api/grounds').set(as(owner)).send({ name: `No-show Arena ${tag}`, description: '', address: 'Road', city: 'F-7, Islamabad', phone: '051 1112222', email: 'n@n.pk', sportIds: ['sport_futsal'], status: 'active' });
  groundId = g.body.id;
  expect((await request(app).patch(`/api/admin/facilities/${g.body.id}/review`).set(as(admin)).send({ decision: 'approved' })).status).toBe(200);
  courtId = (await request(app).post('/api/courts').set(as(owner)).send({ facilityId: g.body.id, name: 'A', sportId: 'sport_futsal', courtType: 'Turf', isIndoor: 'indoor', capacity: '10', pricePerHour: '2000', description: '', status: 'active' })).body.id;
});

describe('risk assessment', () => {
  it('a new player with no attendance record gets "Unknown", not a high risk', async () => {
    const p = await playerWith([]);
    const b = await book(p);
    const r = await risk([b]);
    expect(r.status).toBe(200);
    expect(r.body[0]).toMatchObject({ bookingId: b, level: 'Unknown', probability: null, reasons: ['no attendance record yet'], confirmed: false });
  });

  it('a reliable record is low risk; repeated no-shows are high, with the real counts as the reason', async () => {
    const good = await playerWith(['Present', 'Present', 'Present', 'Present', 'Present', 'Present']);
    const bad = await playerWith(['Absent', 'Absent', 'Absent', 'Absent', 'Present']);
    const [bg, bb] = [await book(good), await book(bad)];
    const by = Object.fromEntries((await risk([bg, bb])).body.map((x: { bookingId: string }) => [x.bookingId, x]));
    expect(by[bg]).toMatchObject({ level: 'Low' });
    expect(by[bg].reasons.some((r: string) => r.startsWith('missed'))).toBe(false);
    expect(by[bb].level).toBe('High');
    expect(by[bb].probability).toBeGreaterThan(by[bg].probability);
    expect(by[bb].probability).toBeLessThanOrEqual(0.9); // never presented as certain
    expect(by[bb].reasons).toContain('missed 4 of 5 recorded sessions');
  });

  it('one missed session among few isn’t treated as a habit', async () => {
    const once = await playerWith(['Absent']);
    const [s] = (await risk([await book(once)])).body;
    expect(s.level).not.toBe('High');
  });

  it('only the venue’s owner or staff, or an admin, sees a booking’s risk', async () => {
    const b = await book(await playerWith([]));
    expect((await request(app).get('/api/ai/no-show').query({ booking_ids: b })).status).toBe(401);
    expect((await risk([b], otherOwner)).body).toEqual([]);
    expect((await risk([b], await playerWith([]))).status).toBe(403);
    expect((await risk([b], admin)).body).toHaveLength(1);
    const text = JSON.stringify((await risk([b])).body);
    expect(text).not.toMatch(/@|phone|email/);
  });
});

describe('"I’m coming" confirmation', () => {
  it('only for the player’s own active upcoming booking, and repeating it is harmless', async () => {
    const p = await playerWith([]);
    const b = await book(p);
    const confirm = (s: Session) => request(app).post(`/api/ai/bookings/${b}/attendance-confirmation`).set(as(s)).send({});
    expect((await confirm(await playerWith([]))).status).toBe(404);
    expect((await confirm(owner)).status).toBe(403);
    expect((await confirm(p)).status).toBe(200);
    expect((await confirm(p)).status).toBe(200);
    const list = await request(app).get('/api/ai/attendance-confirmations').query({ booking_ids: b }).set(as(p));
    expect(list.body).toEqual({ confirmed: [b] });
    expect((await request(app).get('/api/ai/attendance-confirmations').query({ booking_ids: b }).set(as(await playerWith([])))).body).toEqual({ confirmed: [] });
    expect((await risk([b])).body[0].confirmed).toBe(true);
  });

  it('refused for cancelled bookings and sessions that already started', async () => {
    const p = await playerWith([]);
    const cancelled = await book(p);
    expect((await request(app).patch(`/api/bookings/${cancelled}/cancel`).set(as(p)).send({})).status).toBe(200);
    expect((await request(app).post(`/api/ai/bookings/${cancelled}/attendance-confirmation`).set(as(p)).send({})).status).toBe(409);
    const started = await book(p);
    await startsIn(started, -10);
    expect((await request(app).post(`/api/ai/bookings/${started}/attendance-confirmation`).set(as(p)).send({})).status).toBe(409);
  });
});

describe('reminders and owner alerts', () => {
  it('a risky player is reminded once, 2 hours before; the owner is warned once, even when the sweep runs twice at the same time', async () => {
    const p = await playerWith(['Absent', 'Absent', 'Absent', 'Absent', 'Present']);
    const b = await book(p);
    await startsIn(b, 90);
    await Promise.all([noShowSweep(), noShowSweep()]);
    await noShowSweep();
    expect(await notes(p.user.id, 'See you soon?')).toHaveLength(1);
    const alerts = (await pool.query(`SELECT 1 FROM notifications WHERE user_id = $1 AND title = 'High no-show risk' AND related_booking_id = $2`, [owner.user.id, b])).rowCount;
    expect(alerts).toBe(1);
  });

  it('not too early: a risky booking 5 hours away gets no reminder yet', async () => {
    const p = await playerWith(['Absent', 'Absent', 'Absent', 'Present']);
    const b = await book(p);
    await startsIn(b, 300);
    await noShowSweep();
    expect(await notes(p.user.id, 'See you soon?')).toHaveLength(0);
  });

  it('no reminder after the player cancelled, confirmed, or switched booking notifications off', async () => {
    const cancelled = await playerWith(['Absent', 'Absent', 'Absent', 'Present']);
    const bc = await book(cancelled);
    await request(app).patch(`/api/bookings/${bc}/cancel`).set(as(cancelled)).send({});
    await startsIn(bc, 90);

    const confirmed = await playerWith(['Absent', 'Absent', 'Absent', 'Present']);
    const bk = await book(confirmed);
    await request(app).post(`/api/ai/bookings/${bk}/attendance-confirmation`).set(as(confirmed)).send({});
    await startsIn(bk, 90);

    const quiet = await playerWith(['Absent', 'Absent', 'Absent', 'Present']);
    const prefs = (await request(app).get('/api/users/me/notification-preferences').set(as(quiet))).body;
    prefs.categories.booking.inApp = false;
    expect((await request(app).put('/api/users/me/notification-preferences').set(as(quiet)).send(prefs)).status).toBe(200);
    const bq = await book(quiet);
    await startsIn(bq, 90);

    await noShowSweep();
    for (const s of [cancelled, confirmed, quiet]) expect(await notes(s.user.id, 'See you soon?')).toHaveLength(0);
  });

  it('a new player is never reminded or reported because of having no history', async () => {
    const p = await playerWith([]);
    const b = await book(p);
    await startsIn(b, 90);
    await noShowSweep();
    expect(await notes(p.user.id, 'See you soon?')).toHaveLength(0);
    expect((await pool.query(`SELECT 1 FROM notifications WHERE title = 'High no-show risk' AND related_booking_id = $1`, [b])).rowCount).toBe(0);
  });

  it('confirming after an owner warning tells the owner once', async () => {
    const p = await playerWith(['Absent', 'Absent', 'Absent', 'Absent', 'Present']);
    const b = await book(p); // high risk: the owner was warned right after booking
    expect((await pool.query(`SELECT 1 FROM notifications WHERE title = 'High no-show risk' AND related_booking_id = $1`, [b])).rowCount).toBe(1);
    await request(app).post(`/api/ai/bookings/${b}/attendance-confirmation`).set(as(p)).send({});
    await request(app).post(`/api/ai/bookings/${b}/attendance-confirmation`).set(as(p)).send({});
    const told = (await pool.query(`SELECT 1 FROM notifications WHERE user_id = $1 AND title = 'Player confirmed' AND message LIKE '%Nsp%'`, [owner.user.id])).rowCount;
    expect(told).toBe(1);
  });
});
