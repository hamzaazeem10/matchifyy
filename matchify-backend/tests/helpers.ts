import request from 'supertest';
import { createApp } from '../src/app.js';
import { pool } from '../src/db.js';

export const app = createApp();

/*
 * Unique email and phone per call, so tests never collide. Test files run one after another against one database, and
 * each file gets a fresh copy of this module. A per-file counter mixed with a slice of the clock (as before) repeats
 * across files: the phone kept only 4 digits of the time, so two files' calls with the same counter collided whenever
 * they fell on the same millisecond of a 10-second cycle (a 409 "phone already registered"). Instead each call takes
 * the current millisecond, moved on by one when it would repeat: strictly increasing within a file, and every file
 * starts after the previous one ended. The phone keeps 7 digits of it, which repeat only after about 2.8 hours.
 */
let last = 0;
function stamp(): number {
  last = Math.max(Date.now(), last + 1);
  return last;
}

export function uniqueUser(overrides: Partial<Record<'full_name' | 'email' | 'phone' | 'password' | 'role', string>> = {}) {
  const n = String(stamp() % 1_000_000_000).padStart(9, '0');
  return {
    full_name: 'Hamza Ali Khan',
    email: `hamza.${n}@matchify.test`,
    phone: `0300${n.slice(-7)}`,
    password: 'Strong#Pass1',
    role: 'player',
    ...overrides,
  };
}

/** The raw refresh cookie value from a response, or null. */
export function refreshCookie(res: request.Response): string | null {
  const cookies = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
  const found = cookies.find((c) => c.startsWith('mf_refresh='));
  return found ? found.split(';')[0]!.slice('mf_refresh='.length) : null;
}

export function cookieHeader(value: string) {
  return `mf_refresh=${value}`;
}

export async function register(body = uniqueUser()) {
  const res = await request(app).post('/api/auth/register').send(body);
  if (res.status !== 201) throw new Error(`register failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { ...body, token: res.body.token as string, user: res.body.user, refresh: refreshCookie(res)! };
}

export { pool, request };

/** Bank details for an owner, so their venues can take bank-transfer bookings (payments/manual.ts). */
export async function addPaymentAccount(token: string, over: Record<string, unknown> = {}) {
  const res = await request(app)
    .put('/api/owners/me/payment-account')
    .set({ Authorization: `Bearer ${token}` })
    .send({ accountTitle: 'Test Sports Pvt Ltd', bankName: 'Meezan Bank', accountNumber: 'PK36MEZN0001234567890123', instructions: 'Use the booking reference.', ...over });
  if (res.status !== 200) throw new Error(`payment account failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.account;
}

let pastDay = 30;
/**
 * Real attendance history for a player: past bookings on `courtId` that the venue marked present or absent. Each gets
 * its own past day, so the slots never overlap.
 */
export async function recordAttendance(userId: string, courtId: string, ownerId: string, marks: ('Present' | 'Absent')[]) {
  for (const status of marks) {
    const { rows } = await pool.query<{ slot_id: string }>(
      `INSERT INTO slots (court_id, slot_date, start_time, end_time, price, status) VALUES ($1, app_now()::date - $2::int, '06:00', '07:00', 2000, 'Booked') RETURNING slot_id`,
      [courtId, pastDay++],
    );
    const { rows: b } = await pool.query<{ booking_id: string }>(
      `INSERT INTO bookings (user_id, slot_id, amount, booking_status, payment_status) VALUES ($1, $2, 2000, 'Completed', 'Paid') RETURNING booking_id`,
      [userId, rows[0]!.slot_id],
    );
    await pool.query(`INSERT INTO booking_attendance (booking_id, status, marked_at, marked_by) VALUES ($1, $2, now(), $3)`, [b[0]!.booking_id, status, ownerId]);
  }
}

/** A court capacity that suits the sport (padel, badminton and table tennis courts hold 4 players). */
export const fitCapacity = (sport: string) => (['sport_padel', 'sport_badminton', 'sport_table_tennis'].includes(sport) ? '4' : '10');
