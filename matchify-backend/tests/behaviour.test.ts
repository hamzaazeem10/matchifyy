// User behaviour analysis: the anonymised admin summary and the one definition of a no-show (a session the venue
// marked Absent). Before the fix both counted a "No-Show" booking status that can't exist, so they always said 0.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { behaviourSummary, BEHAVIOUR_DAYS } from '../src/ai/behaviour.js';
import { ownerMonth } from '../src/assistant/context.js';
import { app, pool, register, request, uniqueUser } from './helpers.js';

type Session = Awaited<ReturnType<typeof register>>;
const as = (s: Session) => ({ Authorization: `Bearer ${s.token}` });
const tag = randomUUID().slice(0, 6);
let owner: Session, admin: Session, player: Session;
let groundId = '';
let courtId = '';

afterAll(async () => {
  await new Promise((r) => setTimeout(r, 300));
  try {
    if (groundId) await pool.query('UPDATE grounds SET is_active = false WHERE ground_id = $1', [groundId]);
  } finally {
    await pool.end();
  }
});

/** A past session `daysAgo` at `hour`, with how it ended. */
async function session(daysAgo: number, hour: number, end: 'present' | 'absent' | 'unmarked' | 'cancelled_late' | 'cancelled_early') {
  const { rows } = await pool.query<{ slot_id: string }>(
    `INSERT INTO slots (court_id, slot_date, start_time, end_time, price, status)
     VALUES ($1, app_now()::date - $2::int, make_time($3, 0, 0), make_time($3 + 1, 0, 0), 2000, 'Available') RETURNING slot_id`,
    [courtId, daysAgo, hour],
  );
  const slotId = rows[0]!.slot_id;
  if (end.startsWith('cancelled')) {
    const before = end === 'cancelled_late' ? '2 hours' : '3 days';
    await pool.query(
      `INSERT INTO bookings (user_id, slot_id, amount, booking_status, payment_status, cancelled_by, cancelled_at)
       VALUES ($1, $2, 2000, 'Cancelled', 'Unpaid', 'player', ((app_now()::date - $3::int) + make_time($4, 0, 0) - $5::interval) AT TIME ZONE 'Asia/Karachi')`,
      [player.user.id, slotId, daysAgo, hour, before],
    );
    return;
  }
  const b = await pool.query<{ booking_id: string }>(
    `INSERT INTO bookings (user_id, slot_id, amount, booking_status, payment_status) VALUES ($1, $2, 2000, 'Completed', 'Paid') RETURNING booking_id`,
    [player.user.id, slotId],
  );
  if (end !== 'unmarked') {
    await pool.query(`INSERT INTO booking_attendance (booking_id, status, marked_at, marked_by, no_show_processed) VALUES ($1, $2, now(), $3, true)`, [
      b.rows[0]!.booking_id,
      end === 'absent' ? 'Absent' : 'Present',
      owner.user.id,
    ]);
  }
}

beforeAll(async () => {
  [owner, admin, player] = await Promise.all([register(uniqueUser({ role: 'ground_owner' })), register(uniqueUser()), register(uniqueUser())]);
  await pool.query(`INSERT INTO user_roles (user_id, role_id) SELECT $1, role_id FROM roles WHERE role_name = 'Admin'`, [admin.user.id]);
  const g = await request(app).post('/api/grounds').set(as(owner)).send({ name: `Behaviour ${tag}`, description: '', address: 'Road', city: `Block ${tag}, Behaviourabad`, phone: '051 1112222', email: 'b@b.pk', sportIds: ['sport_padel'], status: 'active' });
  groundId = g.body.id;
  const c = await request(app).post('/api/courts').set(as(owner)).send({ facilityId: groundId, name: 'A', sportId: 'sport_padel', courtType: 'Standard', isIndoor: 'indoor', capacity: '4', pricePerHour: '2000', description: '', status: 'active' });
  courtId = c.body.id;
  // 4 sessions marked (1 no-show), 1 not marked, 2 cancelled by the player (1 within 24 hours).
  await session(2, 19, 'present');
  await session(3, 19, 'present');
  await session(4, 20, 'present');
  await session(5, 20, 'absent');
  await session(6, 18, 'unmarked');
  await session(7, 18, 'cancelled_late');
  await session(8, 18, 'cancelled_early');
});

describe('no-shows', () => {
  it('the owner’s 30-day facts count sessions marked Absent (they always said 0 before)', async () => {
    const m = await ownerMonth(pool, owner.user.id);
    expect(m).toMatchObject({ bookings: 7, completed: 5, no_shows: 1, cancelled: 2 });
  });

  it('the platform no-show rate is no-shows over sessions with attendance recorded, in the same window', async () => {
    const s = await behaviourSummary();
    const { rows } = await pool.query<{ absent: number; marked: number }>(
      `SELECT count(*) FILTER (WHERE ba.status = 'Absent')::int AS absent, count(*)::int AS marked
         FROM bookings b JOIN slots sl ON sl.slot_id = b.slot_id JOIN booking_attendance ba ON ba.booking_id = b.booking_id
        WHERE sl.slot_date > app_now()::date - $1::int AND b.booking_status NOT IN ('Cancelled', 'Rejected') AND ba.status IN ('Present', 'Absent')`,
      [BEHAVIOUR_DAYS],
    );
    expect(rows[0]!.absent).toBeGreaterThanOrEqual(1);
    expect(s.noshow_rate).toBeCloseTo(rows[0]!.absent / rows[0]!.marked, 6);
  });
});

describe('behaviour summary', () => {
  it('covers what the proposal tracks, as anonymous shares only', async () => {
    const r = await request(app).get('/api/ai/status').set(as(admin));
    expect(r.status).toBe(200);
    const b = r.body.behaviour;
    for (const k of ['bookings', 'busiest_hour', 'busiest_day', 'weekend_share', 'avg_lead_hours', 'prepaid_share', 'repeat_share', 'noshow_rate', 'cancel_rate', 'late_cancel_share', 'top_sports']) {
      expect(b, k).toHaveProperty(k);
    }
    for (const k of ['weekend_share', 'prepaid_share', 'repeat_share', 'noshow_rate', 'cancel_rate', 'late_cancel_share']) {
      expect(b[k], k).toBeGreaterThanOrEqual(0);
      expect(b[k], k).toBeLessThanOrEqual(1);
    }
    expect(b.top_sports.length).toBeGreaterThan(0);
    expect(b.top_sports.length).toBeLessThanOrEqual(3);
    expect(b.top_sports.reduce((t: number, x: { share: number }) => t + x.share, 0)).toBeLessThanOrEqual(1.001);
    // Anonymous: nothing that identifies a person or a venue.
    expect(JSON.stringify(b)).not.toMatch(/@|user_?id|Behaviour /i);
  });

  it('only admins can see it', async () => {
    expect((await request(app).get('/api/ai/status').set(as(owner))).status).toBe(403);
    expect((await request(app).get('/api/ai/status').set(as(player))).status).toBe(403);
  });
});
