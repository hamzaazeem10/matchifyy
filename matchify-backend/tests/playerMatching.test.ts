// Smart player matching (6.5): the scoring rule, "find a game" hard filters and ranking, join requests (duplicates,
// host-only answers, the last spot under concurrency, lapsing), notification dedupe and caps, and privacy.
// Local test database only; the venue sits at a coordinate no other test uses.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { config } from '../src/config.js';
import { notifyMatchFound } from '../src/ai/matching.js';
import { detectOpenMatches, scoreMatchForPlayer } from '../src/ai/openMatches.js';
import { sendOnce } from '../src/ai/notify.js';
import { expireJoinRequests } from '../src/matches/requests.js';
import { MATCH_FOUND_MAX } from '../src/ai/matchingConfig.js';
import { app, pool, register, request, uniqueUser } from './helpers.js';

type Session = Awaited<ReturnType<typeof register>>;
const as = (s: Session) => ({ Authorization: `Bearer ${s.token}` });
const tag = randomUUID().slice(0, 6);
const NEAR = { lat: -41.2 - Math.random() / 10, lng: 174.7 + Math.random() / 10 }; // nowhere near other fixtures
let owner: Session, admin: Session, host: Session;
let nearCourt = '', farCourt = '';
const grounds: string[] = [];

async function ground(lat: number, lng: number): Promise<string> {
  const g = await request(app).post('/api/grounds').set(as(owner)).send({ name: `Match ${tag} ${grounds.length}`, description: '', address: 'Road', city: `Block ${tag}, Matchabad`, phone: '051 1112222', email: 'm@m.pk', sportIds: ['sport_futsal'], status: 'active' });
  grounds.push(g.body.id);
  await request(app).patch(`/api/admin/facilities/${g.body.id}/review`).set(as(admin)).send({ decision: 'approved' });
  await pool.query('UPDATE grounds SET latitude = $2, longitude = $3 WHERE ground_id = $1', [g.body.id, lat, lng]);
  return (await request(app).post('/api/courts').set(as(owner)).send({ facilityId: g.body.id, name: 'A', sportId: 'sport_futsal', courtType: 'Turf', isIndoor: 'indoor', capacity: '10', pricePerHour: '3000', description: '' , status: 'active' })).body.id;
}

/** A booking of `who` on its own copy of `baseCourt`, `days` ahead at `start` for an hour. */
async function booking(who: Session, baseCourt: string, days: number, start = '18:00', sportId?: number): Promise<string> {
  const c = await pool.query<{ court_id: string }>(
    `INSERT INTO courts (ground_id, sport_id, court_name, price_per_hour) SELECT ground_id, coalesce($3, sport_id), $2, price_per_hour FROM courts WHERE court_id = $1 RETURNING court_id`,
    [baseCourt, `C-${randomUUID().slice(0, 8)}`, sportId ?? null],
  );
  const end = `${String(Number(start.slice(0, 2)) + 1).padStart(2, '0')}:00`;
  const s = await pool.query<{ slot_id: string }>(
    `INSERT INTO slots (court_id, slot_date, start_time, end_time, price, status) VALUES ($1, app_now()::date + $2::int, $3, $4, 3000, 'Available') RETURNING slot_id`,
    [c.rows[0]!.court_id, days, start, end],
  );
  const b = await pool.query<{ booking_id: string }>(
    `INSERT INTO bookings (user_id, slot_id, amount, booking_status, payment_status) VALUES ($1, $2, 3000, 'Confirmed', 'Paid') RETURNING booking_id`,
    [who.user.id, s.rows[0]!.slot_id],
  );
  return b.rows[0]!.booking_id;
}
async function match(o: { court?: string; days?: number; start?: string; skill?: string; max?: number; sportId?: number; by?: Session } = {}): Promise<string> {
  const by = o.by ?? host;
  const bookingId = await booking(by, o.court ?? nearCourt, o.days ?? 3, o.start ?? '18:00', o.sportId);
  const m = await request(app).post('/api/matches').set(as(by)).send({ bookingId, title: `Game ${tag}`, skillLevel: o.skill ?? 'Intermediate', maxPlayers: o.max ?? 6, description: '' });
  expect(m.status, JSON.stringify(m.body)).toBe(201);
  return String(m.body.id);
}
const player = async (level = 'Intermediate') => {
  const p = await register(uniqueUser());
  await request(app).put('/api/users/me/sports').set(as(p)).send([{ sportId: 'sport_futsal', level }]);
  return p;
};
const recommended = (p: Session, q: Record<string, unknown> = {}) =>
  request(app).get('/api/matches/recommended').query({ lat: NEAR.lat, lng: NEAR.lng, ...q }).set(as(p));
const ids = (r: { body: { data: { match: { id: string } }[] } }) => r.body.data.map((s) => String(s.match.id));

beforeAll(async () => {
  [owner, admin, host] = await Promise.all([register(uniqueUser({ role: 'ground_owner' })), register(uniqueUser()), register(uniqueUser())]);
  await pool.query(`INSERT INTO user_roles (user_id, role_id) SELECT $1, role_id FROM roles WHERE role_name = 'Admin'`, [admin.user.id]);
  nearCourt = await ground(NEAR.lat, NEAR.lng);
  farCourt = await ground(NEAR.lat + 0.5, NEAR.lng); // about 55 km north
  await pool.query('UPDATE users SET latitude = $2, longitude = $3 WHERE user_id = $1', [host.user.id, -41.123456, 174.654321]);
});
afterAll(async () => {
  try {
    await pool.query('UPDATE grounds SET is_active = false WHERE ground_id = ANY($1::bigint[])', [grounds]);
  } finally {
    await pool.end();
  }
});

describe('scoring rule (unit)', () => {
  const base = { matchSkill: 'Intermediate', playerSkill: 'Intermediate', distanceKm: 3, habit: false, organizerReliability: 80 };
  it.each([
    ['closer skill', { playerSkill: 'Intermediate' }, { playerSkill: 'Expert' }],
    ['usual playing time', { habit: true }, { habit: false }],
    ['shorter distance', { distanceKm: 2 }, { distanceKm: 8 }],
    ['more reliable organizer', { organizerReliability: 95 }, { organizerReliability: 30 }],
  ])('%s ranks higher', (_l, better, worse) => {
    expect(scoreMatchForPlayer({ ...base, ...better }).score).toBeGreaterThan(scoreMatchForPlayer({ ...base, ...worse }).score);
  });
  it('is deterministic, bounded and explains itself', () => {
    const a = scoreMatchForPlayer(base);
    expect(scoreMatchForPlayer(base)).toEqual(a);
    expect(a.score).toBeGreaterThan(0);
    expect(a.score).toBeLessThanOrEqual(1);
    expect(a.reasons.join(' ')).toMatch(/like you/);
    expect(scoreMatchForPlayer({ ...base, playerSkill: 'Beginner', matchSkill: 'Advanced' }).notes.join(' ')).toMatch(/Skill gap/);
    expect(scoreMatchForPlayer({ ...base, distanceKm: null }).notes.join(' ')).toMatch(/isn’t known/);
  });
});

describe('find a game', () => {
  it('applies the hard filters, ranks by fit, breaks ties by start time, and never leaks coordinates', async () => {
    const p = await player('Intermediate');
    const good = await match({ days: 3, skill: 'Intermediate' });
    const later = await match({ days: 5, skill: 'Intermediate' }); // same fit, later start
    const stretch = await match({ days: 6, skill: 'Advanced' });
    const full = await match({ days: 3, start: '10:00', max: 2 });
    const filler = await player();
    await request(app).post(`/api/matches/${full}/requests`).set(as(filler)).send({});
    const fr = (await request(app).get('/api/matches/requests/mine').set(as(filler))).body;
    const frId = (Array.isArray(fr) ? fr : fr.data).find((r: { match: { id: string } }) => String(r.match.id) === full)?.id;
    expect((await request(app).patch(`/api/matches/requests/${frId}`).set(as(host)).send({ status: 'accepted' })).status).toBe(200);
    const clash = await match({ days: 4, start: '18:00' });
    await booking(p, nearCourt, 4, '18:00'); // p is busy then
    const far = await match({ court: farCourt, days: 3 });
    const other = (await pool.query<{ sport_id: number }>(`SELECT sport_id FROM sports WHERE sport_id <> (SELECT sport_id FROM courts WHERE court_id = $1) LIMIT 1`, [nearCourt])).rows[0]!.sport_id;
    const wrongSport = await match({ days: 3, start: '12:00', sportId: other });
    const past = await match({ days: 3, start: '08:00' });
    await pool.query(`UPDATE slots SET slot_date = app_now()::date - 1 WHERE slot_id = (SELECT b.slot_id FROM matches m JOIN bookings b ON b.booking_id = m.booking_id WHERE m.match_id = $1)`, [past]);

    const r = await recommended(p, { limit: 50 });
    expect(r.status).toBe(200);
    expect(r.body.source).toBe('rules');
    const mine = ids(r).filter((id) => [good, later, stretch, full, clash, far, wrongSport, past].includes(id));
    expect(mine).toEqual([good, later, stretch]);
    const first = r.body.data.find((s: { match: { id: string } }) => String(s.match.id) === good);
    expect(first).toMatchObject({ spotsLeft: 5, distanceKm: 0, organizer: { reliabilityTier: 'New' } });
    expect(Object.keys(first.breakdown).sort()).toEqual(['availability', 'location', 'reliability', 'skill']);
    expect(first.reasons.length).toBeGreaterThan(0);
    const text = JSON.stringify(r.body);
    expect(text).not.toContain('41.123456'); // the host's home coordinates
    expect(text).not.toMatch(/home_lat|org_score|player_skill|"email"|"phone"/);
    expect(await detectOpenMatches()).toEqual(expect.arrayContaining([{ matchId: good, spotsLeft: 5 }]));
    expect((await detectOpenMatches()).some((m) => m.matchId === full || m.matchId === past)).toBe(false);
  });

  it('a player paused for no-shows gets nothing, with the end date; bad params are 400; signed out is 401', async () => {
    const p = await player();
    await pool.query(`INSERT INTO penalty_log (user_id, reason, score_before, score_after, delta, source) VALUES ($1, 'suspension:7', 80, 80, 0, 'system')`, [p.user.id]);
    const r = await recommended(p);
    expect(r.body.data).toEqual([]);
    expect(r.body.suspendedUntil).toBeTruthy();
    expect((await recommended(p, { radius_km: 500 })).status).toBe(400);
    expect((await request(app).get('/api/matches/recommended').query({ lat: 1 }).set(as(p))).status).toBe(400);
    expect((await recommended(p, { foo: 1 })).status).toBe(400);
    expect((await request(app).get('/api/matches/recommended')).status).toBe(401);
  });
});

describe('join requests', () => {
  it('duplicates are 409, unknown fields 400, only the host answers (403)', async () => {
    const m = await match({ days: 7 });
    const p = await player();
    expect((await request(app).post(`/api/matches/${m}/requests`).set(as(p)).send({ note: 'x' })).status).toBe(400);
    expect((await request(app).post(`/api/matches/${m}/requests`).set(as(p)).send({})).status).toBe(201);
    expect((await request(app).post(`/api/matches/${m}/requests`).set(as(p)).send({})).status).toBe(409);
    const rid = (await pool.query<{ request_id: string }>('SELECT request_id FROM join_requests WHERE match_id = $1 AND user_id = $2', [m, p.user.id])).rows[0]!.request_id;
    expect((await request(app).patch(`/api/matches/requests/${rid}`).set(as(p)).send({ status: 'accepted' })).status).toBe(403);
    expect((await request(app).patch(`/api/matches/requests/${rid}`).set(as(host)).send({ status: 'accepted', extra: 1 })).status).toBe(400);
  });

  it('CONCURRENCY: two approvals for the last spot, exactly one gets it; the other request lapses and is told', async () => {
    const m = await match({ days: 8, max: 2 });
    const [a, b] = await Promise.all([player(), player()]);
    for (const p of [a, b]) expect((await request(app).post(`/api/matches/${m}/requests`).set(as(p)).send({})).status).toBe(201);
    const rids = (await pool.query<{ request_id: string }>('SELECT request_id FROM join_requests WHERE match_id = $1 ORDER BY request_id', [m])).rows.map((r) => r.request_id);
    const results = await Promise.all(rids.map((rid) => request(app).patch(`/api/matches/requests/${rid}`).set(as(host)).send({ status: 'accepted' })));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status >= 400 && r.status < 500)).toHaveLength(1);
    const players = await pool.query(`SELECT 1 FROM match_players WHERE match_id = $1 AND player_status = 'Active'`, [m]);
    expect(players.rowCount).toBe(2); // host + one
    const statuses = (await pool.query<{ request_status: string }>('SELECT request_status FROM join_requests WHERE match_id = $1', [m])).rows.map((r) => r.request_status).sort();
    expect(statuses).toEqual(['Accepted', 'Cancelled']);
    const told = await pool.query(`SELECT 1 FROM notifications WHERE title = 'Join request closed' AND user_id = ANY($1::bigint[])`, [[a.user.id, b.user.id]]);
    expect(told.rowCount).toBe(1);
  });

  it('pending requests lapse when the match starts or is cancelled; running it again changes nothing', async () => {
    const started = await match({ days: 9 });
    const cancelled = await match({ days: 10 });
    const p = await player();
    await request(app).post(`/api/matches/${started}/requests`).set(as(p)).send({});
    await request(app).post(`/api/matches/${cancelled}/requests`).set(as(p)).send({});
    await pool.query(`UPDATE slots SET slot_date = app_now()::date - 1 WHERE slot_id = (SELECT b.slot_id FROM matches m JOIN bookings b ON b.booking_id = m.booking_id WHERE m.match_id = $1)`, [started]);
    expect(await expireJoinRequests(pool, started)).toBe(1);
    expect(await expireJoinRequests(pool, started)).toBe(0);
    expect((await request(app).patch(`/api/matches/${cancelled}/cancel`).set(as(host)).send({})).status).toBe(200);
    const st = (await pool.query<{ request_status: string }>('SELECT request_status FROM join_requests WHERE user_id = $1', [p.user.id])).rows.map((r) => r.request_status);
    expect(st).toEqual(['Cancelled', 'Cancelled']);
  });

  it('rate limits join requests per player (429)', async () => {
    const p = await player();
    (config as { RATE_LIMIT: boolean }).RATE_LIMIT = true;
    try {
      let last = 0;
      for (let i = 0; i < 11; i++) last = (await request(app).post('/api/matches/999999999/requests').set(as(p)).send({})).status;
      expect(last).toBe(429);
    } finally {
      (config as { RATE_LIMIT: boolean }).RATE_LIMIT = false;
    }
  });
});

describe('notifications', () => {
  it('a match is announced to at most the cap, once per player, and a player gets at most the daily limit', async () => {
    const m = await match({ days: 11 });
    const fans = await Promise.all(Array.from({ length: MATCH_FOUND_MAX + 2 }, () => player()));
    await pool.query('UPDATE users SET latitude = $2, longitude = $3 WHERE user_id = ANY($1::bigint[])', [fans.map((f) => f.user.id), NEAR.lat, NEAR.lng]);
    const first = await notifyMatchFound(m);
    expect(first).toBeLessThanOrEqual(MATCH_FOUND_MAX);
    expect(await notifyMatchFound(m)).toBe(0); // deduplicated
    const p = await player();
    const sent = [];
    for (let i = 0; i < 3; i++) sent.push(await sendOnce(p.user.id, 'match_found', `test-${tag}-${i}`, { type: 'suggestion', title: 't', message: 'm', dailyLimit: 2 }));
    expect(sent).toEqual([true, true, false]);
  });
});
