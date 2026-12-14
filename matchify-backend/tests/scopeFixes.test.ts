// The gaps found when checking the code against the FYP proposal (migration 023 and the matching API changes):
// reliability factors, date of birth, rivalry engagement and player rivals, assistant language and support replies in
// the chat, admin policies, and the schema check.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyPenalties } from '../src/attendance/penalties.js';
import { playerRivalTier, rivalriesFrom, type Encounter } from '../src/ai/rivals.js';
import { sessionsOf } from '../src/ai/injury.js';
import { resetPoliciesCache } from '../src/admin/policies.js';
import { stopListening } from '../src/notifications/live.js';
import { missingMigrations } from '../src/schemaCheck.js';
import { app, pool, register, request, uniqueUser } from './helpers.js';

type Session = Awaited<ReturnType<typeof register>>;
const as = (s: Session) => ({ Authorization: `Bearer ${s.token}` });

let owner: Session;
let admin: Session;
let courtId: string;
let day = 200;

/** A past slot on the test court (each on its own day, so nothing overlaps). */
let recentDay = 1;
async function pastSlot(recent = false): Promise<string> {
  const { rows } = await pool.query<{ slot_id: string }>(
    `INSERT INTO slots (court_id, slot_date, start_time, end_time, price, status) VALUES ($1, app_now()::date - $2::int, '18:00', '19:00', 2000, 'Booked') RETURNING slot_id`,
    [courtId, recent ? recentDay++ : day++],
  );
  return rows[0]!.slot_id;
}

async function booking(userId: string, status = 'Completed', recent = false): Promise<string> {
  const slot = await pastSlot(recent);
  const { rows } = await pool.query<{ booking_id: string }>(
    `INSERT INTO bookings (user_id, slot_id, amount, booking_status, payment_status) VALUES ($1, $2, 2000, $3, 'Unpaid') RETURNING booking_id`,
    [userId, slot, status],
  );
  return rows[0]!.booking_id;
}

/** A payment for a booking; `hoursBefore` > 0 = paid that long before the session started (slot times are PKT). */
async function payment(userId: string, bookingId: string, status: string, hoursBefore: number | null): Promise<string> {
  const { rows } = await pool.query<{ payment_id: string }>(
    `INSERT INTO payments (booking_id, user_id, amount, payment_method, payment_status, paid_at)
     SELECT $1, $2, 2000, 'Bank Transfer', $3,
            CASE WHEN $4::numeric IS NULL THEN NULL
                 ELSE ((s.slot_date + s.start_time) AT TIME ZONE 'Asia/Karachi' AT TIME ZONE 'UTC') - make_interval(secs => $4::numeric * 3600) END
       FROM bookings b JOIN slots s ON s.slot_id = b.slot_id WHERE b.booking_id = $1
     RETURNING payment_id`,
    [bookingId, userId, status, hoursBefore],
  );
  return rows[0]!.payment_id;
}

const breakdown = async (userId: string) =>
  (await pool.query<{ score: number; late_cancellations: number; missed_payments: number; on_time_payments: number }>(
    'SELECT r.score, f.* FROM reliability_breakdown($1) r, reliability_factors($1) f',
    [userId],
  )).rows[0]!;

beforeAll(async () => {
  owner = await register(uniqueUser({ role: 'ground_owner' }));
  admin = await register(uniqueUser());
  await pool.query(`INSERT INTO user_roles (user_id, role_id) SELECT $1, role_id FROM roles WHERE role_name = 'Admin'`, [admin.user.id]);
  const f = await request(app).post('/api/grounds').set(as(owner)).send({
    name: 'Scope Check Arena', description: '', address: 'Street 3', city: 'F-7, Islamabad', phone: '051 3000003',
    email: 'scope@matchify.test', sportIds: ['sport_futsal'], status: 'active',
  });
  courtId = (await request(app).post('/api/courts').set(as(owner)).send({
    facilityId: f.body.id, name: 'Court S', sportId: 'sport_futsal', courtType: 'Turf', isIndoor: 'indoor', capacity: '10', pricePerHour: '2000', description: '', status: 'active',
  })).body.id;
});

afterAll(async () => {
  // Policies live in the shared test database: leave the defaults for the files that run next.
  await pool.query(`DELETE FROM platform_settings WHERE key = 'policies'`);
  resetPoliciesCache();
  await stopListening();
  await pool.end();
});

describe('migration 023 is required by the schema check', () => {
  it('reports nothing missing on a database with every migration', async () => {
    expect(await missingMigrations()).toEqual([]);
  });
});

describe('reliability: late cancellations and payment behaviour', () => {
  it('a player with none of the new events scores exactly as before', async () => {
    const p = await register();
    const b = await booking(p.user.id);
    await pool.query(`INSERT INTO booking_attendance (booking_id, status, marked_at) VALUES ($1, 'Absent', now())`, [b]);
    // 100 x (0 + 4) / (0 + 2 + 5) = 57, as before migration 023
    expect((await breakdown(p.user.id)).score).toBe(57);
  });

  it('a completed booking paid before the session raises it; one paid after the start does not', async () => {
    const p = await register();
    const late = await booking(p.user.id);
    await payment(p.user.id, late, 'Paid', -1); // paid an hour after it started (cash at the venue)
    expect(await breakdown(p.user.id)).toMatchObject({ score: 80, on_time_payments: 0 });
    const early = await booking(p.user.id);
    await payment(p.user.id, early, 'Paid', 5);
    // 100 x 4.5 / 5.5 = 82
    expect(await breakdown(p.user.id)).toMatchObject({ score: 82, on_time_payments: 1 });
    // A booking that didn't go ahead doesn't count, whatever was paid.
    const cancelled = await booking(p.user.id, 'Cancelled');
    await payment(p.user.id, cancelled, 'Refunded', 5);
    expect((await breakdown(p.user.id)).on_time_payments).toBe(1);
  });

  it('a late cancellation lowers it (and the stored copy), and stops counting once revoked', async () => {
    const p = await register();
    const b = await booking(p.user.id, 'Cancelled');
    const { rows: start } = await pool.query<{ s: string | null }>('SELECT reliability_score AS s FROM users WHERE user_id = $1', [p.user.id]);
    const before = Number(start[0]!.s ?? 80);
    const { recordLateCancellation } = await import('../src/attendance/penalties.js');
    await recordLateCancellation(p.user.id, b, pool);
    // 100 x 4 / (1 + 5) = 67
    expect(await breakdown(p.user.id)).toMatchObject({ score: 67, late_cancellations: 1 });
    const { rows } = await pool.query<{ reliability_score: string; delta: string }>(
      `SELECT u.reliability_score, pl.delta FROM users u JOIN penalty_log pl ON pl.user_id = u.user_id AND pl.reason = 'late_cancellation' WHERE u.user_id = $1`,
      [p.user.id],
    );
    expect(Number(rows[0]!.reliability_score)).toBe(67);
    expect(Number(rows[0]!.delta)).toBe(67 - before);
    const { rows: log } = await pool.query<{ log_id: string }>(`SELECT log_id FROM penalty_log WHERE user_id = $1 AND reason = 'late_cancellation'`, [p.user.id]);
    await pool.query(`INSERT INTO penalty_log (user_id, reason, score_before, score_after, delta, source) VALUES ($1, $2, 67, 67, 0, 'admin')`, [p.user.id, `revoked:${log[0]!.log_id}`]);
    expect(await breakdown(p.user.id)).toMatchObject({ score: 80, late_cancellations: 0 });
  });

  it('an unpaid bank-transfer hold lowers it, and the trigger refreshes the stored score', async () => {
    const p = await register();
    const b = await booking(p.user.id, 'Cancelled');
    const pay = await payment(p.user.id, b, 'Cancelled', null);
    await pool.query(`INSERT INTO payment_events (payment_id, booking_id, actor_role, event) VALUES ($1, $2, 'system', 'expired')`, [pay, b]);
    // 100 x 4 / (2 + 5) = 57
    expect(await breakdown(p.user.id)).toMatchObject({ score: 57, missed_payments: 1 });
    const { rows } = await pool.query<{ s: string }>('SELECT reliability_score AS s FROM users WHERE user_id = $1', [p.user.id]);
    expect(Number(rows[0]!.s)).toBe(57);
  });

  it('the API breakdown carries the three counts, for the player themself', async () => {
    const p = await register();
    const res = await request(app).get('/api/players/me/reliability').set(as(p));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ lateCancellations: 0, missedPayments: 0, onTimePayments: 0 });
    expect(res.body.formula).toContain('late cancellations');
  });
});

describe('date of birth (injury-risk age signal)', () => {
  it('is optional, validated, and only changes when sent', async () => {
    const p = await register();
    const me = await request(app).get('/api/users/me').set(as(p));
    expect(me.body.dateOfBirth).toBeNull();
    const body = { full_name: p.full_name, phone: p.phone };
    // Left out: the profile saves as before.
    expect((await request(app).patch('/api/users/me').set(as(p)).send(body)).status).toBe(200);
    expect((await request(app).patch('/api/users/me').set(as(p)).send({ ...body, date_of_birth: '1985-02-30' })).status).toBe(400);
    expect((await request(app).patch('/api/users/me').set(as(p)).send({ ...body, date_of_birth: '2024-01-01' })).status).toBe(400);
    expect((await request(app).patch('/api/users/me').set(as(p)).send({ ...body, date_of_birth: '1980-06-15' })).body.dateOfBirth).toBe('1980-06-15');
    expect((await request(app).patch('/api/users/me').set(as(p)).send(body)).body.dateOfBirth).toBe('1980-06-15');
    expect((await sessionsOf(p.user.id)).age).toBeGreaterThan(35);
    expect((await request(app).patch('/api/users/me').set(as(p)).send({ ...body, date_of_birth: null })).body.dateOfBirth).toBeNull();
  });
});

describe('rivalries: mutual engagement and player rivals', () => {
  const e = (a: string, b: string, sa: number, sb: number, date: string): Encounter => ({ a, b, scoreA: sa, scoreB: sb, date, groundId: null });
  it('five lopsided games are Top only when the teams rated each other', () => {
    const games = [0, 1, 2, 3, 4].map((i) => e('7', '8', 5, 0, `2026-11-1${i}`));
    expect(rivalriesFrom(games, '2026-12-01')[0]).toMatchObject({ tier: 'regular', mutual: false });
    const withMutual = rivalriesFrom(games, '2026-12-01', new Set(['7|8']))[0]!;
    expect(withMutual).toMatchObject({ tier: 'top', mutual: true });
    expect(withMutual.score).toBeGreaterThan(rivalriesFrom(games, '2026-12-01')[0]!.score);
  });

  it('player rival tiers follow how often they met and whether they reviewed each other', () => {
    expect([playerRivalTier(1, false), playerRivalTier(1, true), playerRivalTier(3, false), playerRivalTier(5, false), playerRivalTier(5, true)]).toEqual([
      null, 'casual', 'regular', 'regular', 'top',
    ]);
  });

  it('GET /rivals/players lists opponents from completed pickup matches with saved sides', async () => {
    const a = await register(uniqueUser({ full_name: 'Ahmed Raza' }));
    const b = await register(uniqueUser({ full_name: 'Bilal Shah' }));
    const mate = await register(uniqueUser({ full_name: 'Team Mate' }));
    for (let i = 0; i < 2; i++) {
      const bk = await booking(a.user.id);
      const { rows } = await pool.query<{ match_id: string }>(
        `INSERT INTO matches (booking_id, creator_id, title, max_players, match_status) VALUES ($1, $2, 'Pickup', 10, 'Completed') RETURNING match_id`,
        [bk, a.user.id],
      );
      await pool.query(
        `INSERT INTO match_players (match_id, user_id, team_side, player_status) VALUES ($1, $2, 1, 'Active'), ($1, $3, 2, 'Active'), ($1, $4, 1, 'Active')`,
        [rows[0]!.match_id, a.user.id, b.user.id, mate.user.id],
      );
      if (i === 0) {
        await pool.query(`INSERT INTO player_reviews (match_id, reviewer_id, reviewed_user_id, rating) VALUES ($1, $2, $3, 4), ($1, $3, $2, 5)`, [rows[0]!.match_id, a.user.id, b.user.id]);
      }
    }
    const res = await request(app).get('/api/rivals/players').set(as(a));
    expect(res.status).toBe(200);
    expect(res.body).toEqual([expect.objectContaining({ player: { id: b.user.id, name: 'Bilal Shah' }, played: 2, tier: 'regular', mutual: true })]);
    // A team mate (same side) is never a rival; and opting out hides you from others.
    expect(res.body.some((r: { player: { id: string } }) => r.player.id === mate.user.id)).toBe(false);
    await request(app).put('/api/rivals/opt-in').set(as(b)).send({ optIn: false });
    expect((await request(app).get('/api/rivals/players').set(as(a))).body).toEqual([]);
    expect((await request(app).get('/api/rivals/players')).status).toBe(401);
  });
});

describe('assistant: language from the app, and support replies in the chat', () => {
  it('answers in the language chosen in the app, whatever the message is written in', async () => {
    const p = await register();
    const auto = await request(app).post('/api/assistant/messages').set(as(p)).send({ message: 'How do I cancel a booking?' });
    expect(auto.body.language).toBe('en');
    const chosen = await request(app).post('/api/assistant/messages').set(as(p)).send({ message: 'How do I cancel a booking?', preferredLanguage: 'ur-roman' });
    expect(chosen.body.language).toBe('ur-roman');
    expect((await request(app).post('/api/assistant/messages').set(as(p)).send({ message: 'hi', preferredLanguage: 'fr' })).status).toBe(400);
  });

  it('the support team’s reply appears in the conversation the ticket came from', async () => {
    const p = await register();
    const first = await request(app).post('/api/assistant/messages').set(as(p)).send({ message: 'I was charged twice for my booking' });
    const conversationId = first.body.conversationId as string;
    const t = await request(app).post('/api/assistant/handoff').set(as(p)).send({ conversationId, category: 'payment', details: 'Charged twice' });
    expect(t.status).toBe(201);
    const reply = await request(app).patch(`/api/support/tickets/${t.body.id}`).set(as(admin)).send({ status: 'resolved', note: 'Refunded the second charge today.' });
    expect(reply.status).toBe(200);
    const conv = await request(app).get('/api/assistant/conversation').set(as(p));
    expect(conv.body.messages.at(-1)).toMatchObject({
      sender: 'assistant',
      route: 'handoff',
      text: `Support team (ticket #${t.body.id}, resolved): Refunded the second charge today.`,
      actions: [{ label: 'Open Support', path: '/support' }],
    });
  });
});

describe('admin policies', () => {
  const body = { penalties: { warnAfterNoShows: 1, suspendAfterNoShows: 1, windowDays: 30, suspensionDays: [3, 5, 9] }, noShow: { reminderAt: 0.4, ownerAlertAt: 0.7 } };

  it('only admins can read or change them; bad values are refused', async () => {
    const p = await register();
    expect((await request(app).get('/api/admin/policies').set(as(p))).status).toBe(403);
    const view = await request(app).get('/api/admin/policies').set(as(admin));
    expect(view.status).toBe(200);
    expect(view.body.policies).toEqual(view.body.defaults);
    expect(view.body.defaults).toEqual({ penalties: { warnAfterNoShows: 1, suspendAfterNoShows: 3, windowDays: 30, suspensionDays: [7, 14, 30] }, noShow: { reminderAt: 0.5, ownerAlertAt: 0.6 } });
    const bad = (over: object) => request(app).put('/api/admin/policies').set(as(admin)).send({ ...body, ...over });
    expect((await bad({ penalties: { ...body.penalties, suspensionDays: [9, 5, 3] } })).status).toBe(400);
    expect((await bad({ penalties: { ...body.penalties, warnAfterNoShows: 4, suspendAfterNoShows: 2 } })).status).toBe(400);
    expect((await bad({ noShow: { reminderAt: 1.2, ownerAlertAt: 0.7 } })).status).toBe(400);
  });

  it('a saved ladder is used for the next no-show, and reset brings back the defaults', async () => {
    const saved = await request(app).put('/api/admin/policies').set(as(admin)).send(body);
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ policies: body, updatedBy: expect.any(String) });
    const p = await register();
    const b = await booking(p.user.id, 'Completed', true); // inside the 30-day window
    await pool.query(`INSERT INTO booking_attendance (booking_id, status, marked_at) VALUES ($1, 'Absent', now())`, [b]);
    // One no-show inside the window now pauses booking, for the first pause length set above.
    expect(await applyPenalties(p.user.id, pool)).toMatchObject({ suspendedDays: 3 });
    const reset = await request(app).delete('/api/admin/policies').set(as(admin));
    expect(reset.body.policies).toEqual(reset.body.defaults);
  });
});
