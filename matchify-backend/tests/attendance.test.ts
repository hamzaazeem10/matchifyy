// No-show & attendance (6.8) against the local test database: who may mark attendance and when, admin audit,
// no-show detection (idempotent, grace boundary), the penalty ladder and booking pause, the reliability breakdown,
// and the cancellation policy snapshot. Detection is always scoped to this file's players.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { detectNoShows } from '../src/attendance/penalties.js';
import { withTransaction } from '../src/db.js';
import { app, pool, register, request, uniqueUser } from './helpers.js';

type Session = Awaited<ReturnType<typeof register>>;
const as = (s: Session) => ({ Authorization: `Bearer ${s.token}` });
const tag = randomUUID().slice(0, 6);
let owner: Session, other: Session, admin: Session;
let groundId = '', courtId = '';

const newPlayer = () => register(uniqueUser());
const mark = (s: Session, bookingId: string, status: string, extra: Record<string, unknown> = {}) =>
  request(app).put(`/api/bookings/${bookingId}/attendance`).set(as(s)).send({ status, ...extra });
const penalties = async (userId: string) =>
  (await pool.query<{ reason: string }>('SELECT reason FROM penalty_log WHERE user_id = $1 ORDER BY log_id', [userId])).rows.map((r) => r.reason);

/** A confirmed booking on its own court for a session that ended `endedMinutesAgo` minutes ago (30 minutes long). */
async function session(player: Session, endedMinutesAgo: number, status = 'Confirmed'): Promise<string> {
  const c = await pool.query<{ court_id: string }>(
    `INSERT INTO courts (ground_id, sport_id, court_name, price_per_hour) SELECT ground_id, sport_id, $2, price_per_hour FROM courts WHERE court_id = $1 RETURNING court_id`,
    [courtId, `S-${randomUUID().slice(0, 8)}`],
  );
  const s = await pool.query<{ slot_id: string }>(
    // Sessions never cross midnight: one that would end just after it ends at 23:59 the day before instead.
    `WITH r AS (SELECT date_trunc('minute', app_now()) - make_interval(mins => $2) AS e),
          t AS (SELECT CASE WHEN e::time < '00:30' THEN date_trunc('day', e) - interval '1 minute' ELSE e END AS e FROM r)
     INSERT INTO slots (court_id, slot_date, start_time, end_time, price, status)
     SELECT $1, e::date, greatest(e - interval '30 minutes', date_trunc('day', e))::time, e::time, 3000, 'Available' FROM t RETURNING slot_id`,
    [c.rows[0]!.court_id, endedMinutesAgo],
  );
  const b = await pool.query<{ booking_id: string }>(
    `INSERT INTO bookings (user_id, slot_id, booking_status, amount) VALUES ($1, $2, $3, 3000) RETURNING booking_id`,
    [player.user.id, s.rows[0]!.slot_id, status],
  );
  return b.rows[0]!.booking_id;
}

beforeAll(async () => {
  // The additive columns from docs/attendance_schema_change.sql, on the disposable test database only.
  await pool.query(readFileSync(new URL('../../docs/attendance_schema_change.sql', import.meta.url), 'utf8'));
  [owner, other, admin] = await Promise.all([register(uniqueUser({ role: 'ground_owner' })), register(uniqueUser({ role: 'ground_owner' })), newPlayer()]);
  await pool.query(`INSERT INTO user_roles (user_id, role_id) SELECT $1, role_id FROM roles WHERE role_name = 'Admin'`, [admin.user.id]);
  const g = await request(app).post('/api/grounds').set(as(owner)).send({ name: `Att ${tag}`, description: '', address: 'Road', city: `Block ${tag}, Attendabad`, phone: '051 1112222', email: 'a@a.pk', sportIds: ['sport_futsal'], status: 'active' });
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

describe('marking attendance', () => {
  it('only this facility’s owner (or an admin), only after the start, inside the window; same value twice is a no-op', async () => {
    const p = await newPlayer();
    const done = await session(p, 60);
    expect((await mark(other, done, 'present')).status).toBe(404); // another owner: not visible to them
    expect((await mark(p, done, 'present')).status).toBe(403); // players can't mark
    expect((await mark(owner, done, 'present', { note: 'x' })).status).toBe(400); // unknown field
    expect((await mark(owner, done, 'maybe')).status).toBe(400);
    expect((await mark(owner, done, 'present')).status).toBe(200);
    const before = await penalties(p.user.id);
    expect((await mark(owner, done, 'present')).status).toBe(200);
    expect(await penalties(p.user.id)).toEqual(before);
    expect((await mark(owner, await session(p, -120), 'present')).status).toBe(409); // starts in 2 hours
  });

  it('after the window only an admin can change it, and the change is audited', async () => {
    const p = await newPlayer();
    const old = await session(p, 8 * 24 * 60); // ended 8 days ago
    await pool.query(`INSERT INTO booking_attendance (booking_id, status, marked_at) VALUES ($1, 'Present', now() - interval '8 days')`, [old]);
    const late = await mark(owner, old, 'absent');
    expect(late.status).toBe(409);
    expect(late.body.message).toMatch(/only an administrator/);
    expect((await mark(admin, old, 'absent')).status).toBe(200);
    expect(await penalties(p.user.id)).toContain('attendance_audit:Present->Absent');
    const { rows } = await pool.query<{ notes: string }>('SELECT notes FROM booking_attendance WHERE booking_id = $1', [old]);
    expect(rows[0]!.notes).toMatch(new RegExp(`admin ${admin.user.id}: Present -> Absent`));
  });
});

describe('no-show detection', () => {
  it('flags only sessions past the grace period with nothing recorded, and running it twice changes nothing', async () => {
    const p = await newPlayer();
    const past = await session(p, 16); // ended 16 min ago: past the 15-minute grace
    const recent = await session(p, 10); // still inside the grace period
    const cancelled = await session(p, 60, 'Cancelled');
    const present = await session(p, 60);
    await mark(owner, present, 'present');
    const first = await withTransaction((db) => detectNoShows(db, [p.user.id]));
    expect(first.flagged).toBe(1);
    const flagged = await pool.query<{ booking_id: string }>(`SELECT booking_id FROM booking_attendance WHERE status = 'Absent' AND booking_id = ANY($1::bigint[])`, [[past, recent, cancelled, present]]);
    expect(flagged.rows.map((r) => String(r.booking_id))).toEqual([String(past)]);
    expect((await withTransaction((db) => detectNoShows(db, [p.user.id]))).flagged).toBe(0);
    expect((await penalties(p.user.id)).filter((r) => r === 'no_show_auto')).toHaveLength(1);
    expect((await mark(owner, past, 'present')).status).toBe(200); // the owner can still correct a flag
  });

  it('the detection endpoint is admin-only', async () => {
    expect((await request(app).post('/api/admin/no-shows/detect').set(as(owner))).status).toBe(403);
  });
});

describe('penalties', () => {
  it('first no-show warns; 2 no-shows don’t suspend; the 3rd in 30 days pauses booking (403 with the end date)', async () => {
    const p = await newPlayer();
    await mark(owner, await session(p, 60), 'absent');
    expect(await penalties(p.user.id)).toEqual(['no_show', 'warning']);
    await mark(owner, await session(p, 120), 'absent');
    expect((await penalties(p.user.id)).some((r) => r.startsWith('suspension'))).toBe(false);
    await mark(owner, await session(p, 180), 'absent');
    expect(await penalties(p.user.id)).toContain('suspension:7');
    expect((await penalties(p.user.id)).filter((r) => r === 'warning')).toHaveLength(1); // warned once only
    const slot = await request(app).post('/api/slots').set(as(owner)).send({ court_id: courtId, date: (await pool.query<{ d: string }>(`SELECT (app_now()::date + 2)::text AS d`)).rows[0]!.d, start_time: '06:00', end_time: '07:00', price: 3000 });
    const refused = await request(app).post('/api/bookings').set(as(p)).send({ slot_id: slot.body.id, payment_method: 'cash', idempotency_key: randomUUID() });
    expect(refused.status).toBe(403);
    expect(refused.body.message).toMatch(/paused until/);
    expect(new Date(refused.body.errors.until).getTime()).toBeGreaterThan(Date.now() + 6 * 86_400_000);
    const me = await request(app).get('/api/players/me/reliability').set(as(p));
    expect(me.body.suspendedUntil).toBe(refused.body.errors.until);

    // An admin lifts it (audited, once); the player can book again.
    const log = await pool.query<{ log_id: string }>(`SELECT log_id FROM penalty_log WHERE user_id = $1 AND reason = 'suspension:7'`, [p.user.id]);
    expect((await request(app).post(`/api/admin/penalties/${log.rows[0]!.log_id}/revoke`).set(as(owner)).send({})).status).toBe(403);
    expect((await request(app).post(`/api/admin/penalties/${log.rows[0]!.log_id}/revoke`).set(as(admin)).send({})).status).toBe(200);
    expect((await request(app).post(`/api/admin/penalties/${log.rows[0]!.log_id}/revoke`).set(as(admin)).send({})).status).toBe(409);
    const ok = await request(app).post('/api/bookings').set(as(p)).send({ slot_id: slot.body.id, payment_method: 'cash', idempotency_key: randomUUID() });
    // No longer paused. (Their score is now below 40, so the existing pay-up-front rule refuses cash: 422, not 403.)
    expect(ok.status).not.toBe(403);
    expect(ok.body.message ?? '').not.toMatch(/paused/);
  });

  it('no-shows older than 30 days don’t count; a repeat after a served suspension is longer', async () => {
    const p = await newPlayer();
    for (const days of [31, 32]) {
      const b = await session(p, days * 24 * 60);
      await pool.query(`INSERT INTO booking_attendance (booking_id, status, marked_at) VALUES ($1, 'Absent', now())`, [b]);
    }
    await mark(owner, await session(p, 60), 'absent');
    expect((await penalties(p.user.id)).some((r) => r.startsWith('suspension'))).toBe(false); // 3 in total, 1 in 30 days
    for (const m of [120, 180]) await mark(owner, await session(p, m), 'absent');
    expect(await penalties(p.user.id)).toContain('suspension:7');
    // The 7 days are over (moved back in time here); three more no-shows bring a longer pause.
    await pool.query(`UPDATE penalty_log SET created_at = now() - interval '8 days' WHERE user_id = $1 AND reason = 'suspension:7'`, [p.user.id]);
    for (const m of [240, 300, 360]) await mark(owner, await session(p, m), 'absent');
    expect(await penalties(p.user.id)).toContain('suspension:14');
  });
});

describe('reliability', () => {
  it('a new player is neutral (80), and the breakdown is explained and only their own', async () => {
    const p = await newPlayer();
    const r = await request(app).get('/api/players/me/reliability').set(as(p));
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ score: 80, isNew: true, attended: 0, noShows: 0, lateCancellations: 0, suspendedUntil: null, history: [] });
    expect(r.body.formula).toMatch(/New players start at 80/);
    expect(r.body.tips.length).toBeGreaterThan(0);
    expect((await request(app).get('/api/players/me/reliability')).status).toBe(401);
  });

  it('stays within 0–100 and moves the right way: attending never lowers it, a no-show never raises it', async () => {
    const p = await newPlayer();
    const score = async () => (await request(app).get('/api/players/me/reliability').set(as(p))).body.score as number;
    let last = await score();
    for (let i = 0; i < 3; i++) {
      await mark(owner, await session(p, 60 + i * 60), 'present');
      const s = await score();
      expect(s).toBeGreaterThanOrEqual(last);
      last = s;
    }
    for (let i = 0; i < 6; i++) {
      await mark(owner, await session(p, 600 + i * 60), 'absent');
      const s = await score();
      expect(s).toBeLessThanOrEqual(last);
      expect(s).toBeGreaterThanOrEqual(0);
      last = s;
    }
    expect(last).toBeLessThanOrEqual(100);
  });
});

describe('cancellation policy', () => {
  const futureSlot = async (hoursAhead: number) => {
    const t = (await pool.query<{ d: string; s: string; e: string }>(
      `WITH t AS (SELECT date_trunc('hour', app_now() + make_interval(hours => $1)) AS s)
       SELECT s::date::text AS d, to_char(s, 'HH24:MI') AS s, to_char(s + interval '30 minutes', 'HH24:MI') AS e FROM t`,
      [hoursAhead],
    )).rows[0]!;
    const r = await request(app).post('/api/slots').set(as(owner)).send({ court_id: courtId, date: t.d, start_time: t.s, end_time: t.e, price: 3000 });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body.id as string;
  };
  const bookIt = async (p: Session, slotId: string) =>
    (await request(app).post('/api/bookings').set(as(p)).send({ slot_id: slotId, payment_method: 'cash', idempotency_key: randomUUID() })).body.booking.id as string;
  const preview = (p: Session, id: string) => request(app).get(`/api/bookings/${id}/cancellation-preview`).set(as(p));

  it('validates the owner’s policy, snapshots it on each booking, and later edits never change existing bookings', async () => {
    const put = (s: Session, body: object) => request(app).put(`/api/grounds/${groundId}/cancellation-policy`).set(as(s)).send(body);
    const bad = await put(owner, { freeHours: 12, tiers: [{ hoursBefore: 12, refundPercent: 50 }] });
    expect(bad.status).toBe(400);
    expect(bad.body.errors['tiers.0.hoursBefore']).toMatch(/after the free-cancellation window/);
    expect((await put(other, { freeHours: 48, tiers: [] })).status).toBeGreaterThanOrEqual(403);
    expect((await put(owner, { freeHours: 48, tiers: [{ hoursBefore: 24, refundPercent: 50 }] })).status).toBe(200);

    const p = await newPlayer();
    const early = await bookIt(p, await futureSlot(60)); // 60 h ahead: free
    const middle = await bookIt(p, await futureSlot(30)); // 30 h ahead: 50%
    expect((await put(owner, { freeHours: 0, tiers: [] })).status).toBe(200); // owner tightens the policy afterwards
    expect((await preview(p, early)).body).toMatchObject({ allowed: true, refundPercent: 100, reason: 'free', policy: { freeHours: 48 } });
    expect((await preview(p, middle)).body).toMatchObject({ allowed: true, refundPercent: 50, refundAmount: 1500, reason: 'partial' });
    const after = await bookIt(p, await futureSlot(70));
    expect((await preview(p, after)).body).toMatchObject({ allowed: false, reason: 'no_free_cancellation' });
    expect((await preview(owner, early)).status).toBe(404); // a player's own booking only

    // A late (partial-refund) cancellation is recorded, and is not a no-show.
    expect((await request(app).patch(`/api/bookings/${middle}/cancel`).set(as(p)).send({})).status).toBe(200);
    expect(await penalties(p.user.id)).toEqual(['late_cancellation']);
    const refused = await request(app).patch(`/api/bookings/${after}/cancel`).set(as(p)).send({});
    expect(refused.status).toBe(409);
    expect(refused.body.errors.reason).toBe('no_free_cancellation');
    await put(owner, { freeHours: 24, tiers: [] });
  });
});
