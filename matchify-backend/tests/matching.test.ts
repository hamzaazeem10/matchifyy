// Smart player matching (Phase 4): ranking players to complete a match, invitations and join requests with the
// availability re-checked at the moment of joining, capacity under concurrency, privacy and notifications.
// Local test database only; the AI service isn't configured (vitest.config), so this is the deterministic path.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { notifyMatchFound, skillScore, locationScore } from '../src/ai/matching.js';
import { config } from '../src/config.js';
import { app, pool, register, request, uniqueUser, fitCapacity } from './helpers.js';

// Players left by other test files share this database and would crowd the top-10 lists; matching skips simulated
// accounts, so they're marked simulated for this file only and restored afterwards (admin lists and stats count them).
let hidden: string[] = [];
afterAll(async () => {
  await new Promise((r) => setTimeout(r, 300));
  try {
    // Runs even when tests or beforeAll failed: everyone hidden for this file is shown again first.
    if (hidden.length) await pool.query('UPDATE users SET is_simulated = false WHERE user_id = ANY($1::bigint[])', [hidden]);
    // And the other way round: this file's well-matched players would crowd later files' lists.
    const mine = Object.values(p).map((s) => s.user.id);
    if (mine.length) await pool.query('UPDATE users SET is_simulated = true WHERE user_id = ANY($1::bigint[])', [mine]);
    // This file's matches would also crowd other files' match lists: close them (identified by this run's tag).
    await pool.query(`UPDATE matches SET match_status = 'Cancelled' WHERE title LIKE $1`, [`Match ${tag} %`]);
  } finally {
    await pool.end();
  }
});

type Session = Awaited<ReturnType<typeof register>>;
const as = (s: Session) => ({ Authorization: `Bearer ${s.token}` });
const tag = randomUUID().slice(0, 6);
const F7 = { lat: 33.7204, lng: 73.0561 };
const SADDAR = { lat: 33.5954, lng: 73.0512 };

interface Player {
  userId: string;
  name: string;
  skillLevel: string | null;
  reliabilityTier: 'Excellent' | 'Good' | 'Fair' | 'Low' | 'New';
  distanceKm: number | null;
  compatibility: number;
  breakdown: { location: number; skill: number; availability: number; reliability: number };
  reasons: string[];
  notes: string[];
  playedTogether: number;
}
interface Suggestions {
  players: Player[];
  spotsLeft: number;
  completion: { maxPlayers: number; players: number; spotsLeft: number; pendingInvitations: number; pendingRequests: number; canInviteMore: boolean };
}

let owner: Session, admin: Session, organizer: Session;
let groundId = '', courtA = '', courtB = '', courtC = '', badmintonCourt = '', day = '';
const p: Record<string, Session> = {};

async function sportId(name: string) {
  return (await pool.query<{ sport_id: number }>('SELECT sport_id FROM sports WHERE sport_name = $1', [name])).rows[0]!.sport_id;
}
async function court(name: string, sport: string) {
  const c = await request(app).post('/api/courts').set(as(owner)).send({ facilityId: groundId, name, sportId: sport, courtType: 'Turf', isIndoor: 'indoor', capacity: fitCapacity(sport), pricePerHour: '2000', description: '', status: 'active' });
  expect(c.status, JSON.stringify(c.body)).toBe(201);
  return c.body.id as string;
}
async function slot(courtId: string, hour: number) {
  const s = await request(app).post('/api/slots').set(as(owner)).send({ court_id: courtId, date: day, start_time: `${hour}:00`, end_time: `${hour + 1}:00`, price: 2000 });
  expect(s.status, JSON.stringify(s.body)).toBe(201);
  return s.body.id as string;
}
async function book(s: Session, slotId: string) {
  const r = await request(app).post('/api/bookings').set(as(s)).send({ slot_id: slotId, payment_method: 'cash', idempotency_key: randomUUID() });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.booking.id as string;
}
async function newMatch(by: Session, courtId: string, hour: number, maxPlayers: number, skillLevel = 'Intermediate') {
  const bookingId = await book(by, await slot(courtId, hour));
  const m = await request(app).post('/api/matches').set(as(by)).send({ bookingId, title: `Match ${tag} ${hour}`, skillLevel, maxPlayers, description: '' });
  expect(m.status, JSON.stringify(m.body)).toBe(201);
  return String(m.body.id);
}
async function player(key: string, opts: { sport?: string; skill?: string; at?: { lat: number; lng: number }; attended?: number; absent?: number }) {
  const s = await register(uniqueUser({ full_name: `${key} Matchtest` }));
  p[key] = s;
  if (opts.sport && opts.skill) {
    await pool.query('INSERT INTO player_sports (user_id, sport_id, skill_level) VALUES ($1, $2, $3)', [s.user.id, await sportId(opts.sport), opts.skill]);
  }
  if (opts.at) await pool.query('UPDATE users SET latitude = $2, longitude = $3 WHERE user_id = $1', [s.user.id, opts.at.lat, opts.at.lng]);
  // Real attendance history: past futsal bookings marked present or absent by the venue.
  const marks = [...Array(opts.attended ?? 0).fill('Present'), ...Array(opts.absent ?? 0).fill('Absent')];
  for (const status of marks) {
    const { rows } = await pool.query<{ slot_id: string }>(
      `INSERT INTO slots (court_id, slot_date, start_time, end_time, price, status) VALUES ($1, app_now()::date - $2::int, '07:00', '08:00', 2000, 'Booked') RETURNING slot_id`,
      [courtA, pastDay++],
    );
    const { rows: b } = await pool.query<{ booking_id: string }>(
      `INSERT INTO bookings (user_id, slot_id, amount, booking_status, payment_status) VALUES ($1, $2, 2000, 'Completed', 'Paid') RETURNING booking_id`,
      [s.user.id, rows[0]!.slot_id],
    );
    await pool.query(`INSERT INTO booking_attendance (booking_id, status, marked_at, marked_by) VALUES ($1, $2, now(), $3)`, [b[0]!.booking_id, status, owner.user.id]);
  }
  return s;
}
const suggestions = async (matchId: string, s: Session = organizer) => {
  const r = await request(app).get(`/api/matches/${matchId}/suggested-players`).set(as(s));
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body as Suggestions;
};
const find = (sug: Suggestions, key: string) => sug.players.find((x) => x.userId === p[key]!.user.id);
const invite = (matchId: string, key: string, by: Session = organizer) => request(app).post(`/api/matches/${matchId}/invitations`).set(as(by)).send({ userId: p[key]!.user.id });
const invitationOf = async (matchId: string, key: string) =>
  (await pool.query<{ invitation_id: string }>(`SELECT invitation_id FROM match_invitations WHERE match_id = $1 AND user_id = $2 AND status = 'pending'`, [matchId, p[key]!.user.id])).rows[0]!.invitation_id;
const answer = (key: string, invitationId: string, status: 'accepted' | 'declined') => request(app).patch(`/api/matches/invitations/${invitationId}`).set(as(p[key]!)).send({ status });

let matchId = '';
let pastDay = 20; // each seeded past booking gets its own day, so slots never overlap

beforeAll(async () => {
  hidden = (await pool.query<{ user_id: string }>('UPDATE users SET is_simulated = true WHERE NOT coalesce(is_simulated, false) RETURNING user_id')).rows.map((r) => r.user_id);
  [owner, admin, organizer] = await Promise.all([register(uniqueUser({ role: 'ground_owner' })), register(uniqueUser()), register(uniqueUser({ full_name: 'Org Anizer' }))]);
  await pool.query(`INSERT INTO user_roles (user_id, role_id) SELECT $1, role_id FROM roles WHERE role_name = 'Admin'`, [admin.user.id]);
  day = (await pool.query<{ d: string }>(`SELECT to_char(app_now()::date + 2, 'YYYY-MM-DD') AS d`)).rows[0]!.d;
  const g = await request(app).post('/api/grounds').set(as(owner)).send({
    name: `Match Arena ${tag}`, description: '', address: 'Main Road', city: 'F-7, Islamabad', phone: '051 1112222', email: 'm@m.pk',
    sportIds: ['sport_futsal', 'sport_badminton'], status: 'active', latitude: String(F7.lat), longitude: String(F7.lng),
  });
  groundId = g.body.id;
  expect((await request(app).patch(`/api/admin/facilities/${groundId}/review`).set(as(admin)).send({ decision: 'approved' })).status).toBe(200);
  courtA = await court('A', 'sport_futsal');
  courtB = await court('B', 'sport_futsal');
  badmintonCourt = await court('Shuttle', 'sport_badminton');
  courtC = await court('C', 'sport_futsal');

  await player('near', { sport: 'Futsal', skill: 'Intermediate', at: F7, attended: 4 });
  await player('far', { sport: 'Futsal', skill: 'Intermediate', at: SADDAR, attended: 4 });
  await player('expert', { sport: 'Futsal', skill: 'Expert', at: F7, attended: 4 });
  await player('flaky', { sport: 'Futsal', skill: 'Intermediate', at: F7, attended: 1, absent: 3 });
  await player('fresh', { sport: 'Futsal', skill: 'Intermediate', at: F7 }); // no attendance record
  await player('noskill', { at: F7, attended: 2 }); // plays futsal (bookings) but never set a level
  await player('nowhere', { sport: 'Futsal', skill: 'Intermediate' }); // no area, no bookings
  await player('cricketer', { sport: 'Cricket', skill: 'Intermediate', at: F7 });
  await player('busy', { sport: 'Futsal', skill: 'Intermediate', at: F7 });
  await book(p.busy!, await slot(courtB, 18)); // overlaps the match below

  matchId = await newMatch(organizer, courtA, 18, 10);
});

describe('scoring rules', () => {
  it('skill and distance follow the proposal’s scale', () => {
    expect(skillScore('Intermediate', 'Intermediate')).toBe(1);
    expect(skillScore('Intermediate', 'Advanced')).toBe(0.7);
    expect(skillScore('Intermediate', 'Expert')).toBe(0.3);
    expect(skillScore('Intermediate', null)).toBe(0.5); // unknown: neutral, not a guess
    expect(skillScore(null, 'Expert')).toBe(1); // "any level"
    expect([locationScore(3), locationScore(8), locationScore(20), locationScore(null)]).toEqual([1, 0.5, 0, 0.25]);
  });
});

describe('suggested players', () => {
  it('needs the organizer: signed out 401, anyone else 403', async () => {
    expect((await request(app).get(`/api/matches/${matchId}/suggested-players`)).status).toBe(401);
    expect((await request(app).get(`/api/matches/${matchId}/suggested-players`).set(as(p.near!))).status).toBe(403);
  });

  it('works without the AI service (deterministic fallback)', async () => {
    expect(config.AI_SERVICE_URL).toBe('');
    expect((await suggestions(matchId)).players.length).toBeGreaterThan(0);
  });

  it('leaves out other sports, busy players and the organizer', async () => {
    const s = await suggestions(matchId);
    expect(find(s, 'cricketer')).toBeUndefined();
    expect(find(s, 'busy')).toBeUndefined();
    expect(s.players.some((x) => x.userId === organizer.user.id)).toBe(false);
  });

  it('ranks by skill fit, distance and real reliability', async () => {
    const s = await suggestions(matchId);
    const rank = (k: string) => s.players.findIndex((x) => x.userId === p[k]!.user.id);
    expect(rank('near')).toBeLessThan(rank('far'));
    expect(rank('near')).toBeLessThan(rank('expert'));
    expect(rank('near')).toBeLessThan(rank('flaky'));
    expect(find(s, 'near')).toMatchObject({ distanceKm: 0, reliabilityTier: expect.stringMatching(/^(Excellent|Good|Fair|Low)$/), skillLevel: 'Intermediate' });
    expect(find(s, 'near')!.reasons).toEqual(expect.arrayContaining(['Plays at Intermediate level, as this match asks', 'Under 1 km from the venue', 'Reliable: rarely misses a game']));
    expect(find(s, 'far')!.distanceKm).toBe(14); // rounded to whole km for privacy
    expect(find(s, 'flaky')!.breakdown.reliability).toBeLessThan(find(s, 'near')!.breakdown.reliability);
    expect(find(s, 'flaky')!.reasons.some((r) => r.startsWith('Reliable'))).toBe(false);
  });

  it('new players and missing data get flagged, never filled in', async () => {
    const s = await suggestions(matchId);
    expect(find(s, 'fresh')).toMatchObject({ reliabilityTier: 'New', notes: ['New player: no attendance record yet'] });
    expect(find(s, 'noskill')).toMatchObject({ skillLevel: null });
    expect(find(s, 'noskill')!.notes).toContain('Skill level not set');
    expect(find(s, 'nowhere')).toMatchObject({ distanceKm: null });
    expect(find(s, 'nowhere')!.notes).toContain('Area not known, so distance can’t be worked out');
    // A new player isn't ranked above a proven, equally suited one.
    const rank = (k: string) => s.players.findIndex((x) => x.userId === p[k]!.user.id);
    expect(rank('near')).toBeLessThan(rank('fresh'));
  });

  it('shows only what an organizer needs: no contact details', async () => {
    const s = await suggestions(matchId);
    for (const x of s.players) expect(Object.keys(x).sort()).toEqual(['breakdown', 'compatibility', 'distanceKm', 'name', 'notes', 'playedTogether', 'reasons', 'reliabilityTier', 'score', 'skillLevel', 'userId'].sort());
    expect(JSON.stringify(s)).not.toMatch(/@|phone|latitude|longitude/);
    // No numeric reliability for the organizer: the reliability criterion is a fixed value per tier.
    for (const x of s.players) expect([0.95, 0.8, 0.6, 0.3, 0.5]).toContain(x.breakdown.reliability);
  });

  it('reports how far the team is from complete', async () => {
    const s = await suggestions(matchId);
    expect(s.completion).toMatchObject({ maxPlayers: 10, spotsLeft: 10 - s.completion.players, pendingInvitations: 0, canInviteMore: true });
  });

  it('is empty, not an error, when nobody fits', async () => {
    const m = await newMatch(organizer, badmintonCourt, 10, 4);
    expect((await suggestions(m)).players).toEqual([]);
  });
});

describe('invitations', () => {
  it('only the organizer invites, only suggested players, and only once', async () => {
    expect((await invite(matchId, 'near', p.far!)).status).toBe(403);
    expect((await invite(matchId, 'cricketer')).status).toBe(409);
    expect((await invite(matchId, 'busy')).status).toBe(409);
    expect((await invite(matchId, 'near')).status).toBe(201);
    expect((await invite(matchId, 'near')).status).toBe(409); // duplicate
    const s = await suggestions(matchId);
    expect(find(s, 'near')).toBeUndefined();
    expect(s.completion.pendingInvitations).toBe(1);
    const { rows } = await pool.query(`SELECT 1 FROM notifications WHERE user_id = $1 AND title = 'You’re invited to a match'`, [p.near!.user.id]);
    expect(rows.length).toBe(1);
  });

  it('accepting joins the match and tells the organizer; answering twice is refused', async () => {
    const inv = await invitationOf(matchId, 'near');
    expect((await answer('far', inv, 'accepted')).status).toBe(404); // not their invitation
    expect((await answer('near', inv, 'accepted')).status).toBe(200);
    expect((await answer('near', inv, 'accepted')).status).toBe(409);
    const { rows } = await pool.query(`SELECT 1 FROM notifications WHERE user_id = $1 AND title = 'Invitation accepted'`, [organizer.user.id]);
    expect(rows.length).toBe(1);
  });

  it('re-checks availability when accepting: a booking made since the invitation blocks it', async () => {
    expect((await invite(matchId, 'expert')).status).toBe(201);
    const inv = await invitationOf(matchId, 'expert');
    await book(p.expert!, await slot(courtC, 18)); // now busy then
    const r = await answer('expert', inv, 'accepted');
    expect(r.status).toBe(409);
    expect(r.body.message).toMatch(/already have a booking/);
    const { rows } = await pool.query(`SELECT 1 FROM match_players WHERE match_id = $1 AND user_id = $2 AND player_status = 'Active'`, [matchId, p.expert!.user.id]);
    expect(rows.length).toBe(0);
  });
});

describe('join requests', () => {
  it('a duplicate request is refused, and accepting re-checks the player is still free', async () => {
    const m = await newMatch(organizer, courtA, 20, 6);
    expect((await request(app).post(`/api/matches/${m}/requests`).set(as(p.fresh!)).send({})).status).toBe(201);
    expect((await request(app).post(`/api/matches/${m}/requests`).set(as(p.fresh!)).send({})).status).toBe(409);
    await book(p.fresh!, await slot(courtB, 20)); // books a court at the same time after asking
    const { rows } = await pool.query<{ request_id: string }>(`SELECT request_id FROM join_requests WHERE match_id = $1 AND user_id = $2`, [m, p.fresh!.user.id]);
    const r = await request(app).patch(`/api/matches/requests/${rows[0]!.request_id}`).set(as(organizer)).send({ status: 'accepted' });
    expect(r.status).toBe(409);
    expect(r.body.message).toMatch(/already has a booking/);
  });

  it('accepting a request also settles that player’s pending invitation', async () => {
    const m = await newMatch(organizer, courtA, 21, 6);
    expect((await invite(m, 'noskill')).status).toBe(201);
    await request(app).post(`/api/matches/${m}/requests`).set(as(p.noskill!)).send({});
    const { rows } = await pool.query<{ request_id: string }>(`SELECT request_id FROM join_requests WHERE match_id = $1 AND user_id = $2`, [m, p.noskill!.user.id]);
    expect((await request(app).patch(`/api/matches/requests/${rows[0]!.request_id}`).set(as(organizer)).send({ status: 'accepted' })).status).toBe(200);
    const { rows: inv } = await pool.query<{ status: string }>(`SELECT status FROM match_invitations WHERE match_id = $1 AND user_id = $2`, [m, p.noskill!.user.id]);
    expect(inv[0]!.status).toBe('accepted');
  });
});

describe('capacity', () => {
  it('two players accepting the last spot at once: exactly one gets in', async () => {
    const m = await newMatch(organizer, courtA, 15, 2); // organizer + 1 spot
    expect((await invite(m, 'far')).status).toBe(201);
    expect((await invite(m, 'flaky')).status).toBe(201);
    const [a, b] = await Promise.all([answer('far', await invitationOf(m, 'far'), 'accepted'), answer('flaky', await invitationOf(m, 'flaky'), 'accepted')]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const { rows } = await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM match_players WHERE match_id = $1 AND player_status = 'Active'`, [m]);
    expect(rows[0]!.n).toBe(2);
    // Full now: no suggestions, no invitations, no join requests.
    const s = await suggestions(m);
    expect(s).toMatchObject({ players: [], completion: { spotsLeft: 0, canInviteMore: false } });
    expect((await invite(m, 'nowhere')).status).toBe(409);
    expect((await request(app).post(`/api/matches/${m}/requests`).set(as(p.nowhere!)).send({})).status).toBe(409);
  });

  it('one player accepting two overlapping matches at the same moment joins only one', async () => {
    const other = await register(uniqueUser({ full_name: `Second Organiser ${tag}` }));
    const m1 = await newMatch(organizer, courtA, 16, 6);
    const m2 = await newMatch(other, courtB, 16, 6);
    expect((await invite(m1, 'far')).status).toBe(201);
    expect((await invite(m2, 'far', other)).status).toBe(201);
    const [a, b] = await Promise.all([answer('far', await invitationOf(m1, 'far'), 'accepted'), answer('far', await invitationOf(m2, 'far'), 'accepted')]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const { rows } = await pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM match_players WHERE user_id = $1 AND player_status = 'Active' AND match_id = ANY($2::bigint[])`,
      [p.far!.user.id, [m1, m2]],
    );
    expect(rows[0]!.n).toBe(1);
  });

  it('caps open invitations at two per free spot', async () => {
    const m = await newMatch(organizer, courtA, 13, 2);
    expect((await invite(m, 'far')).status).toBe(201);
    expect((await invite(m, 'nowhere')).status).toBe(201);
    const third = await invite(m, 'flaky');
    expect(third.status).toBe(409);
    expect((await suggestions(m)).completion.canInviteMore).toBe(false);
  });
});

describe('match-found notifications', () => {
  it('go to well-matched players once, never twice for the same match, within the daily limit', async () => {
    const m = await newMatch(organizer, courtA, 11, 8); // creating a match already notifies (up to 2 a day per player)
    await new Promise((r) => setTimeout(r, 800)); // that runs after the response: let it finish before clearing the log
    const ids = Object.values(p).map((s) => s.user.id);
    const { rows: before } = await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM ai_notification_log WHERE kind = 'match_found' AND user_id = ANY($1::bigint[])`, [ids]);
    expect(before[0]!.n).toBeLessThanOrEqual(ids.length * 2); // the daily limit held across this file's matches
    await pool.query(`DELETE FROM ai_notification_log WHERE kind = 'match_found' AND user_id = ANY($1::bigint[])`, [ids]);
    const first = await notifyMatchFound(m);
    expect(first).toBeGreaterThan(0);
    expect(await notifyMatchFound(m)).toBe(0);
    const { rows } = await pool.query<{ user_id: string }>(`SELECT user_id::text FROM notifications WHERE title = 'A match near you needs players' AND message LIKE $1`, [`Match ${tag} 11%`]);
    expect(rows.some((r) => r.user_id === p.cricketer!.user.id)).toBe(false);
  });
});
