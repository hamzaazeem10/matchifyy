// Matches, teams, tournaments, leagues, profiles and player reviews.
// Some tests move slots to "a few hours ago" today, so they assume they are not run just after midnight (PKT).
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { app, pool, register, request, uniqueUser } from './helpers.js';

afterAll(() => pool.end());

type Session = Awaited<ReturnType<typeof register>>;
const as = (s: Session) => ({ Authorization: `Bearer ${s.token}` });

let owner: Session;
let organizer: Session;
let p1: Session;
let p2: Session;
let p3: Session;
let facilityId: string;
let courtId: string;
let day: string;
const slots: Record<number, string> = {};

async function lastNote(s: Session) {
  const { rows } = await pool.query<{ title: string; message: string; related_match_id: string | null }>(
    'SELECT title, message, related_match_id FROM notifications WHERE user_id = $1 ORDER BY notification_id DESC LIMIT 1',
    [s.user.id],
  );
  return rows[0];
}
async function bookingFor(s: Session, hour: number) {
  const res = await request(app).post('/api/bookings').set(as(s)).send({ slot_id: slots[hour], payment_method: 'cash', idempotency_key: randomUUID() });
  expect(res.status).toBe(201);
  return res.body.booking.id as string;
}
const createMatch = (s: Session, bookingId: string, extra: object = {}) =>
  request(app).post('/api/matches').set(as(s)).send({ bookingId, title: 'Friday night futsal', skillLevel: 'Intermediate', maxPlayers: 4, description: 'Friendly game', ...extra });
/** As if the session had been played: it started `hoursAgo` hours ago. */
async function playedSlot(hour: number, hoursAgo: number) {
  await pool.query(
    `UPDATE slots SET slot_date = (app_now() - $2 * interval '1 hour')::date,
                      start_time = date_trunc('minute', app_now() - $2 * interval '1 hour')::time,
                      end_time = date_trunc('minute', app_now() - $2 * interval '1 hour' + interval '1 hour')::time
      WHERE slot_id = $1`,
    [slots[hour], hoursAgo],
  );
}

beforeAll(async () => {
  owner = await register(uniqueUser({ role: 'ground_owner' }));
  organizer = await register(uniqueUser({ full_name: 'Omar Organizer' }));
  p1 = await register(uniqueUser({ full_name: 'Bilal Player' }));
  p2 = await register(uniqueUser({ full_name: 'Sana Player' }));
  p3 = await register(uniqueUser({ full_name: 'Rafay Player' }));
  const f = await request(app).post('/api/grounds').set(as(owner)).send({
    name: 'Community Arena', description: '', address: 'Street 2', city: 'F-10, Islamabad', phone: '051 4000000',
    email: 'c@matchify.test', sportIds: ['sport_futsal', 'sport_cricket'], status: 'active',
  });
  facilityId = f.body.id;
  courtId = (await request(app).post('/api/courts').set(as(owner)).send({
    facilityId, name: 'Court C', sportId: 'sport_futsal', courtType: 'Turf', isIndoor: 'indoor', capacity: '10', pricePerHour: '3000', description: '', status: 'active',
  })).body.id;
  await request(app).post('/api/courts').set(as(owner)).send({
    facilityId, name: 'Nets', sportId: 'sport_cricket', courtType: 'Turf', isIndoor: 'outdoor', capacity: '22', pricePerHour: '4000', description: '', status: 'active',
  });
  await pool.query(`UPDATE grounds SET approval_status = 'approved' WHERE ground_id = $1`, [facilityId]);
  day = (await pool.query<{ d: string }>(`SELECT (app_now() + interval '3 day')::date AS d`)).rows[0]!.d;
  for (const h of [8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19]) {
    slots[h] = (await request(app).post('/api/slots').set(as(owner)).send({
      court_id: courtId, date: day, start_time: `${String(h).padStart(2, '0')}:00`, end_time: `${String(h + 1).padStart(2, '0')}:00`, price: 3000,
    })).body.id;
  }
});

describe('matches', () => {
  let bookingId: string;
  let matchId: string;

  it('the booking’s player organises a match from it', async () => {
    bookingId = await bookingFor(organizer, 18);
    expect((await createMatch(p1, bookingId)).status).toBe(403);
    expect((await createMatch(organizer, bookingId, { title: 'x' })).status).toBe(400);
    expect((await createMatch(organizer, bookingId, { maxPlayers: 11 })).body.message).toBe('Players must be between 2 and 10, the most this court holds.');
    expect((await createMatch(owner, bookingId)).status).toBe(403);

    const eligible = await request(app).get('/api/matches/eligible-bookings').set(as(organizer));
    expect(eligible.body.map((e: { booking: { id: string } }) => e.booking.id)).toContain(bookingId);
    expect(eligible.body[0].maxCapacity).toBe(10);

    const res = await createMatch(organizer, bookingId);
    expect(res.status).toBe(201);
    matchId = res.body.id;
    expect(res.body).toMatchObject({
      title: 'Friday night futsal', sportId: 'sport_futsal', facilityName: 'Community Arena', area: 'F-10', region: 'Islamabad',
      startTime: '18:00', organizerName: 'Omar Organizer', skillLevel: 'Intermediate', maxPlayers: 4, playersCount: 1, spotsLeft: 3,
      lifecycle: 'scheduled', relation: 'organizer', description: 'Friendly game', bookingReference: `BK-${10000 + Number(bookingId)}`,
    });
    expect(res.body.players).toEqual([expect.objectContaining({ name: 'Omar Organizer', isOrganizer: true })]);
    expect((await createMatch(organizer, bookingId)).body.message).toBe('This booking already has a match.');
    expect((await request(app).get('/api/matches/by-booking').set(as(organizer)).query({ booking_ids: bookingId })).body).toEqual({ [bookingId]: matchId });
  });

  it('other players find it with filters', async () => {
    const find = (q: object) => request(app).get('/api/matches').set(as(p1)).query(q);
    expect((await find({})).body.data.map((m: { id: string }) => m.id)).toContain(matchId);
    expect((await find({ region: 'Rawalpindi' })).body.data.map((m: { id: string }) => m.id)).not.toContain(matchId);
    expect((await find({ skillLevel: 'Advanced' })).body.data.map((m: { id: string }) => m.id)).not.toContain(matchId);
    expect((await find({ search: 'friday night', sportId: 'sport_futsal', onlyWithSpots: 'true' })).body.data.map((m: { id: string }) => m.id)).toContain(matchId);
    // The organizer's own match isn't in their "find" list but is in "mine".
    expect((await request(app).get('/api/matches').set(as(organizer))).body.data.map((m: { id: string }) => m.id)).not.toContain(matchId);
    expect((await request(app).get('/api/matches').set(as(organizer)).query({ scope: 'mine' })).body.data[0].id).toBe(matchId);
  });

  it('players ask to join; the organizer accepts or declines', async () => {
    const ask = (s: Session) => request(app).post(`/api/matches/${matchId}/requests`).set(as(s)).send({});
    const r1 = await ask(p1);
    expect(r1.status).toBe(201);
    expect(r1.body).toMatchObject({ relation: 'requested', requests: [] });
    expect(r1.body.myRequestId).toBeTruthy();
    expect((await ask(p1)).body.message).toBe('You’ve already asked to join this match.');
    expect(await lastNote(organizer)).toMatchObject({ title: 'New join request', related_match_id: matchId });
    expect((await ask(organizer)).status).toBe(422);
    await ask(p2);

    const seen = await request(app).get(`/api/matches/${matchId}`).set(as(organizer));
    expect(seen.body.pendingRequestsCount).toBe(2);
    const reqOf = (s: Session) => seen.body.requests.find((q: { playerId: string }) => q.playerId === s.user.id).id;
    expect((await request(app).patch(`/api/matches/requests/${reqOf(p1)}`).set(as(p2)).send({ status: 'accepted' })).status).toBe(403);
    const accepted = await request(app).patch(`/api/matches/requests/${reqOf(p1)}`).set(as(organizer)).send({ status: 'accepted' });
    expect(accepted.body.playersCount).toBe(2);
    expect(await lastNote(p1)).toMatchObject({ title: 'Request accepted' });
    await request(app).patch(`/api/matches/requests/${reqOf(p2)}`).set(as(organizer)).send({ status: 'rejected' });
    expect((await ask(p2)).body.message).toBe('The organizer declined your earlier request for this match.');

    // Withdraw and ask again.
    const r3 = await ask(p3);
    expect((await request(app).delete(`/api/matches/requests/${r3.body.myRequestId}`).set(as(p1))).status).toBe(403);
    expect((await request(app).delete(`/api/matches/requests/${r3.body.myRequestId}`).set(as(p3))).body).toEqual({ success: true });
    expect((await ask(p3)).status).toBe(201);
    const mine = await request(app).get('/api/matches/requests/mine').set(as(p3));
    expect(mine.body[0]).toMatchObject({ status: 'pending', match: { id: matchId, relation: 'requested' } });
  });

  it('never goes past its size', async () => {
    const detail = (await request(app).get(`/api/matches/${matchId}`).set(as(organizer))).body;
    const p3req = detail.requests.find((q: { playerId: string; status: string }) => q.playerId === p3.user.id && q.status === 'pending').id;
    await pool.query('UPDATE matches SET max_players = 2 WHERE match_id = $1', [matchId]);
    const full = await request(app).patch(`/api/matches/requests/${p3req}`).set(as(organizer)).send({ status: 'accepted' });
    expect(full.status).toBe(409);
    expect(full.body.message).toMatch(/The match is full/);
    await pool.query('UPDATE matches SET max_players = 4 WHERE match_id = $1', [matchId]);
    expect((await request(app).patch(`/api/matches/requests/${p3req}`).set(as(organizer)).send({ status: 'accepted' })).body.playersCount).toBe(3);
  });

  it('players can leave; the organizer cancels instead', async () => {
    expect((await request(app).delete(`/api/matches/${matchId}/players/me`).set(as(organizer))).status).toBe(422);
    const left = await request(app).delete(`/api/matches/${matchId}/players/me`).set(as(p3));
    expect(left.body).toMatchObject({ relation: 'none', playersCount: 2 });
    expect(await lastNote(organizer)).toMatchObject({ title: 'A player left' });
  });

  it('attendance once played: a no-show lowers the score; the organizer isn’t marked here', async () => {
    const early = await request(app).put(`/api/matches/${matchId}/attendance/${p1.user.id}`).set(as(organizer)).send({ attended: false });
    expect(early.body.message).toBe('You can mark attendance once the match has been played.');
    await request(app).patch(`/api/bookings/${bookingId}/confirm`).set(as(owner));
    await playedSlot(18, 3);

    const played = await request(app).get(`/api/matches/${matchId}`).set(as(organizer));
    expect(played.body).toMatchObject({ lifecycle: 'completed', canMarkAttendance: true, statusNote: 'This match has been played.' });
    expect((await request(app).put(`/api/matches/${matchId}/attendance/${p1.user.id}`).set(as(p1)).send({ attended: true })).status).toBe(403);
    expect((await request(app).put(`/api/matches/${matchId}/attendance/${organizer.user.id}`).set(as(organizer)).send({ attended: true })).status).toBe(422);

    const absent = await request(app).put(`/api/matches/${matchId}/attendance/${p1.user.id}`).set(as(organizer)).send({ attended: false });
    expect(absent.body.players.find((p: { playerId: string }) => p.playerId === p1.user.id).attendance).toBe('absent');
    const { rows } = await pool.query('SELECT reason, match_id, score_after FROM penalty_log WHERE user_id = $1', [p1.user.id]);
    expect(rows).toEqual([{ reason: 'match_no_show', match_id: matchId, score_after: 57 }]);
    expect(await lastNote(p1)).toMatchObject({ title: 'Marked as a no-show' });

    const cleared = await request(app).put(`/api/matches/${matchId}/attendance/${p1.user.id}`).set(as(organizer)).send({ attended: null });
    expect(cleared.body.players.find((p: { playerId: string }) => p.playerId === p1.user.id).attendance).toBe('not_marked');
    expect((await pool.query('SELECT reliability_score FROM users WHERE user_id = $1', [p1.user.id])).rows[0].reliability_score).toBe(80);

    const all = await request(app).post(`/api/matches/${matchId}/attendance/mark-all-present`).set(as(organizer));
    expect(all.body.players.filter((p: { isOrganizer: boolean }) => !p.isOrganizer).every((p: { attendance: string }) => p.attendance === 'present')).toBe(true);
    expect((await request(app).post(`/api/matches/${matchId}/attendance/mark-all-present`).set(as(organizer))).body.message).toBe('Everyone has already been marked.');
    expect((await request(app).post(`/api/matches/${matchId}/requests`).set(as(p3)).send({})).body.message).toBe('This match has already been played.');
  });

  it('cancelling the booking cancels the match, and its players hear about it', async () => {
    const b = await bookingFor(organizer, 16);
    const m = (await createMatch(organizer, b, { title: 'Cancelled game' })).body;
    const req1 = await request(app).post(`/api/matches/${m.id}/requests`).set(as(p2)).send({});
    expect(req1.status).toBe(201);
    await request(app).patch(`/api/matches/requests/${req1.body.myRequestId}`).set(as(organizer)).send({ status: 'accepted' });
    await request(app).patch(`/api/bookings/${b}/cancel`).set(as(organizer));
    const after = await request(app).get(`/api/matches/${m.id}`).set(as(p2));
    expect(after.body).toMatchObject({ lifecycle: 'cancelled', statusNote: 'This match was cancelled because its court booking was cancelled.' });
    expect(await lastNote(p2)).toMatchObject({ title: 'Match cancelled', related_match_id: m.id });
  });

  it('the organizer can cancel a match and keep the court', async () => {
    const b = await bookingFor(organizer, 15);
    const m = (await createMatch(organizer, b, { title: 'Called off' })).body;
    expect((await request(app).patch(`/api/matches/${m.id}/cancel`).set(as(p1))).status).toBe(403);
    const res = await request(app).patch(`/api/matches/${m.id}/cancel`).set(as(organizer));
    expect(res.body).toMatchObject({ lifecycle: 'cancelled', statusNote: 'The organizer cancelled this match.' });
    expect((await pool.query('SELECT booking_status FROM bookings WHERE booking_id = $1', [b])).rows[0].booking_status).toBe('Pending');
    // The booking can host a new match.
    expect((await createMatch(organizer, b, { title: 'Second try' })).status).toBe(201);
  });
});

describe('profiles and player reviews', () => {
  it('shows a player’s matches, teams and reliability, and who may review them', async () => {
    const res = await request(app).get(`/api/players/${p1.user.id}`).set(as(organizer));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ name: 'Bilal Player', role: 'player', isSelf: false, stats: { matchesPlayed: 1 }, canReview: { allowed: true } });
    expect(res.body.recentMatches[0]).toMatchObject({ attendance: 'present', match: { title: 'Friday night futsal' } });
    expect(res.body.reliability).toMatchObject({ attended: 1, noShows: 0 });
    expect((await request(app).get(`/api/players/${p1.user.id}`).set(as(p3))).body.canReview).toEqual({ allowed: false, reason: 'You can review players after you’ve played a match with them.' });
    expect((await request(app).get(`/api/players/${p1.user.id}`).set(as(p1))).body).toMatchObject({ isSelf: true, canReview: { allowed: false, reason: 'This is your own profile.' } });
    expect((await request(app).get('/api/players/99999999').set(as(p1))).status).toBe(404);
  });

  it('reviews: once, only after playing together; the rating feeds reliability', async () => {
    const review = (s: Session, who: Session, body: object) => request(app).post(`/api/players/${who.user.id}/reviews`).set(as(s)).send(body);
    expect((await review(p3, p1, { rating: 5 })).status).toBe(403);
    expect((await review(p1, p1, { rating: 5 })).status).toBe(422);
    expect((await review(organizer, p1, { rating: 0 })).status).toBe(400);
    const ok = await review(organizer, p1, { rating: 5, comment: 'On time, great passing.' });
    expect(ok.status).toBe(201);
    expect(ok.body[0]).toMatchObject({ reviewerName: 'Omar Organizer', rating: 5, comment: 'On time, great passing.' });
    expect((await review(organizer, p1, { rating: 4 })).body.message).toBe('You’ve already reviewed this player.');
    const profile = (await request(app).get(`/api/players/${p1.user.id}`).set(as(p3))).body;
    expect(profile.reviewSummary).toEqual({ average: 5, count: 1 });
    expect(profile.reliability.score).toBe(91); // 100 x 5/6 = 83, plus (5 - 3) x 4 = 8
    expect(await lastNote(p1)).toMatchObject({ title: 'New review' });
  });

  it('players set the sports they play and their level', async () => {
    const put = (body: object) => request(app).put('/api/users/me/sports').set(as(p1)).send(body);
    expect((await put([{ sportId: 'sport_futsal', level: 'Pro' }])).status).toBe(400);
    expect((await put([{ sportId: 'sport_curling', level: 'Beginner' }])).status).toBe(422);
    expect((await put([{ sportId: 'sport_futsal', level: 'Advanced' }, { sportId: 'sport_futsal', level: 'Beginner' }])).status).toBe(422);
    const saved = await put([{ sportId: 'sport_futsal', level: 'Advanced' }, { sportId: 'sport_padel', level: 'Beginner' }]);
    expect(saved.body).toEqual([
      { sportId: 'sport_futsal', sportName: 'Futsal', level: 'Advanced' },
      { sportId: 'sport_padel', sportName: 'Padel', level: 'Beginner' },
    ]);
    expect((await request(app).get(`/api/players/${p1.user.id}`).set(as(p2))).body.skills).toHaveLength(2);
  });
});

// ------------------------------------------------------------------ teams
const captains: Session[] = [];
const teamIds: string[] = [];
const makeTeam = (s: Session, name: string, sportId = 'sport_futsal') => request(app).post('/api/teams').set(as(s)).send({ name, sportId });

describe('teams', () => {
  beforeAll(async () => {
    for (let i = 0; i < 6; i++) captains.push(await register(uniqueUser({ role: 'team_captain', full_name: `Captain ${'ABCDEF'[i]}` })));
  });

  it('only captains create teams, with unique names', async () => {
    expect((await makeTeam(p1, 'Player Team')).status).toBe(403);
    expect((await makeTeam(captains[0]!, 'X!')).status).toBe(400);
    const res = await makeTeam(captains[0]!, '  Falcons   FC ');
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ name: 'Falcons FC', sportId: 'sport_futsal', membersCount: 1, maxMembers: 20, relation: 'captain', stats: { played: 0, wins: 0, losses: 0, draws: 0 } });
    teamIds.push(res.body.id);
    expect((await makeTeam(captains[1]!, 'falcons fc', 'sport_cricket')).body.message).toBe('A team with this name already exists. Please choose another.');
    for (let i = 1; i < 6; i++) teamIds.push((await makeTeam(captains[i]!, `Team ${'ABCDEF'[i]} United`)).body.id);
  });

  it('players ask to join, captains answer, invite, remove; members leave', async () => {
    const team = teamIds[0]!;
    const asked = await request(app).post(`/api/teams/${team}/requests`).set(as(p1)).send({});
    expect(asked.body).toMatchObject({ relation: 'requested' });
    expect((await request(app).get('/api/teams').set(as(captains[0]!))).body.data[0].pendingRequestsCount).toBe(1);
    const detail = (await request(app).get(`/api/teams/${team}`).set(as(captains[0]!))).body;
    await request(app).patch(`/api/teams/requests/${detail.requests[0].id}`).set(as(captains[0]!)).send({ status: 'accepted' });
    expect(await lastNote(p1)).toMatchObject({ title: 'Welcome to the team' });

    const r2 = await request(app).post(`/api/teams/${team}/requests`).set(as(p2)).send({});
    await request(app).patch(`/api/teams/requests/${r2.body.myRequestId}`).set(as(captains[0]!)).send({ status: 'rejected' });
    expect((await request(app).post(`/api/teams/${team}/requests`).set(as(p2)).send({})).body.message).toBe('The captain declined your earlier request to join this team.');

    const search = await request(app).get(`/api/teams/${team}/player-search`).set(as(captains[0]!)).query({ q: 'Player' });
    expect(search.body).toEqual(expect.arrayContaining([
      { playerId: p1.user.id, name: 'Bilal Player', status: 'member', hint: expect.stringMatching(/^ha•••\d\d@matchify\.test$/) },
      { playerId: p3.user.id, name: 'Rafay Player', status: 'available', hint: expect.stringMatching(/^ha•••\d\d@matchify\.test$/) },
    ]));
    // An exact email finds someone whatever their name.
    const byEmail = await request(app).get(`/api/teams/${team}/player-search`).set(as(captains[0]!)).query({ q: p2.email.toUpperCase() });
    expect(byEmail.body.map((r: { playerId: string }) => r.playerId)).toEqual([p2.user.id]);
    expect((await request(app).get(`/api/teams/${team}/player-search`).set(as(p1)).query({ q: 'Player' })).status).toBe(403);

    await request(app).post(`/api/teams/${team}/invitations`).set(as(captains[0]!)).send({ player_id: p3.user.id });
    expect((await request(app).post(`/api/teams/${team}/invitations`).set(as(captains[0]!)).send({ player_id: p3.user.id })).body.message).toBe('You’ve already invited this player.');
    const invites = await request(app).get('/api/teams/invitations/mine').set(as(p3));
    expect(invites.body[0].team).toMatchObject({ name: 'Falcons FC', relation: 'invited' });
    expect((await request(app).patch(`/api/teams/invitations/${invites.body[0].id}`).set(as(p1)).send({ status: 'accepted' })).status).toBe(403);
    expect((await request(app).patch(`/api/teams/invitations/${invites.body[0].id}`).set(as(p3)).send({ status: 'accepted' })).body).toEqual({ teamId: team });

    const members = (await request(app).get(`/api/teams/${team}`).set(as(p3))).body;
    expect(members.members.map((m: { name: string }) => m.name)).toEqual(['Captain A', 'Bilal Player', 'Rafay Player']);
    expect((await request(app).delete(`/api/teams/${team}/members/me`).set(as(captains[0]!))).status).toBe(422);
    expect((await request(app).delete(`/api/teams/${team}/members/${captains[0]!.user.id}`).set(as(captains[0]!))).status).toBe(422);
    expect((await request(app).delete(`/api/teams/${team}/members/me`).set(as(p3))).body).toEqual({ success: true });
    expect(await lastNote(captains[0]!)).toMatchObject({ title: 'A member left' });
    expect((await request(app).get(`/api/players/${p1.user.id}/teams`).set(as(p2))).body[0].name).toBe('Falcons FC');
  });

  it('a full team takes nobody else', async () => {
    const team = teamIds[5]!;
    const { rows } = await pool.query<{ user_id: string }>(
      `INSERT INTO users (first_name, email, password_hash) SELECT 'Filler', 'filler' || g || '.' || $1 || '@matchify.test', 'x' FROM generate_series(1, 19) g RETURNING user_id`,
      [Date.now()],
    );
    for (const r of rows) {
      await pool.query(`INSERT INTO team_members (team_id, user_id, member_role, is_active) VALUES ($1, $2, 'Player', true) ON CONFLICT DO NOTHING`, [team, r.user_id]);
    }
    const n = (await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM team_members WHERE team_id = $1 AND is_active', [team])).rows[0]!.n;
    expect(n).toBeGreaterThanOrEqual(20);
    const res = await request(app).post(`/api/teams/${team}/requests`).set(as(await register(uniqueUser()))).send({});
    expect(res.body.message).toBe('This team is full.');
    await pool.query('UPDATE team_members SET is_active = false WHERE team_id = $1 AND user_id <> $2', [team, captains[5]!.user.id]);
  });
});

// ------------------------------------------------------------------ tournaments
describe('tournaments: knockout', () => {
  let tid: string;
  const create = (body: object) =>
    request(app).post('/api/tournaments').set(as(owner)).send({ facilityId, sportId: 'sport_futsal', name: 'Community Cup', format: 'knockout', startDate: day, endDate: day, maxTeams: 8, ...body });

  it('a facility owner creates one at their own venue', async () => {
    expect((await create({ maxTeams: 6 })).body.message).toBe('Choose 4, 8 or 16 teams.');
    expect((await create({ startDate: '2020-01-01', endDate: '2020-01-02' })).body.message).toBe('The start date can’t be in the past.');
    expect((await create({ sportId: 'sport_padel' })).body.message).toBe('Community Arena has no active Padel court.');
    expect((await request(app).post('/api/tournaments').set(as(captains[0]!)).send({})).status).toBe(403);
    const res = await create({});
    expect(res.status).toBe(201);
    tid = res.body.id;
    expect(res.body).toMatchObject({ format: 'knockout', status: 'registration', registrationOpen: true, isOrganizer: true, teamsCount: 0, rounds: null, generate: { allowed: false } });
    expect((await create({ name: 'community cup' })).body.message).toBe('A tournament with this name already exists.');
  });

  it('captains register teams of the right sport; a player can’t play for two teams', async () => {
    const reg = (s: Session, teamId: string) => request(app).post(`/api/tournaments/${tid}/teams`).set(as(s)).send({ team_id: teamId });
    const cricket = (await makeTeam(captains[1]!, 'Cricket Kings', 'sport_cricket')).body.id;
    expect((await reg(captains[1]!, cricket)).body.message).toBe('This tournament is for Futsal teams.');
    expect((await reg(captains[1]!, teamIds[0]!)).status).toBe(403);
    expect((await reg(p1, teamIds[0]!)).status).toBe(403);

    // Bilal is on Falcons FC; put him on Team B United too, then Team B can't join after Falcons.
    await pool.query(`INSERT INTO team_members (team_id, user_id, member_role, is_active) VALUES ($1, $2, 'Player', true)`, [teamIds[1], p1.user.id]);
    expect((await reg(captains[0]!, teamIds[0]!)).status).toBe(201);
    expect((await reg(captains[1]!, teamIds[1]!)).body.message).toBe('Bilal Player already plays for Falcons FC in this tournament.');
    await pool.query('UPDATE team_members SET is_active = false WHERE team_id = $1 AND user_id = $2', [teamIds[1], p1.user.id]);
    for (let i = 1; i < 5; i++) expect((await reg(captains[i]!, teamIds[i]!)).status).toBe(201);

    const seen = await request(app).get(`/api/tournaments/${tid}`).set(as(captains[4]!));
    expect(seen.body).toMatchObject({ teamsCount: 5, relation: 'registered', registration: { allowed: false, reason: 'Your team is already registered.' } });
    const out = await request(app).delete(`/api/tournaments/${tid}/teams/${teamIds[4]}`).set(as(captains[4]!));
    expect(out.body.teamsCount).toBe(4);
    expect((await reg(captains[4]!, teamIds[4]!)).body.teamsCount).toBe(5);
  });

  it('draws a seeded bracket with byes', async () => {
    expect((await request(app).post(`/api/tournaments/${tid}/bracket`).set(as(captains[0]!))).status).toBe(403);
    const res = await request(app).post(`/api/tournaments/${tid}/bracket`).set(as(owner));
    expect(res.status).toBe(201);
    expect(res.body.status).toBe('in_progress');
    expect(res.body.rounds.map((r: { name: string }) => r.name)).toEqual(['Quarter-final', 'Semi-final', 'Final']);
    const qf = res.body.rounds[0].matches;
    expect(qf.filter((m: { bye: boolean }) => m.bye)).toHaveLength(3);
    const live = qf.find((m: { bye: boolean }) => !m.bye);
    expect([live.a.seed, live.b.seed].sort()).toEqual([4, 5]);
    expect((await request(app).post(`/api/tournaments/${tid}/teams`).set(as(captains[5]!)).send({ team_id: teamIds[5] })).body.message).toBe('Registration is closed. The fixtures have been drawn.');
    expect((await request(app).delete(`/api/tournaments/${tid}/teams/${teamIds[0]}`).set(as(captains[0]!))).status).toBe(409);
    expect(await lastNote(captains[2]!)).toMatchObject({ title: 'Bracket published' });
  });

  it('the draw schedules every game on the tournament day, an hour apart; the organizer can move one', async () => {
    let t = (await request(app).get(`/api/tournaments/${tid}`).set(as(owner))).body;
    type Game = { id: string; bye: boolean; scheduledAt?: string; state: string };
    const games: Game[] = t.rounds.flatMap((r: { matches: Game[] }) => r.matches);
    expect(games.filter((g) => g.bye).every((g) => g.scheduledAt === undefined)).toBe(true);
    const times = games.filter((g) => !g.bye).map((g) => g.scheduledAt);
    expect(times).toEqual([`${day}T10:00`, `${day}T11:00`, `${day}T12:00`, `${day}T13:00`]);

    const live = games.find((g) => !g.bye && g.state === 'ready')!;
    const move = (s: Session, body: object, id = live.id) => request(app).put(`/api/tournaments/${tid}/fixtures/${id}/schedule`).set(as(s)).send(body);
    expect((await move(captains[0]!, { date: day, time: '17:00' })).status).toBe(403);
    expect((await move(owner, { date: '2020-01-01', time: '17:00' })).status).toBe(422);
    expect((await move(owner, { date: day, time: '25:00' })).status).toBe(400);
    expect((await move(owner, { date: day, time: '11:00' })).body.message).toBe('Another game of this tournament starts at that time. Choose another time.');
    expect((await move(owner, { date: day, time: '17:00' }, games.find((g) => g.bye)!.id)).body.message).toBe('A bye isn’t played, so it has no time.');
    const moved = await move(owner, { date: day, time: '17:30' });
    expect(moved.status).toBe(200);
    t = moved.body;
    expect(t.rounds[0].matches.find((g: Game) => g.id === live.id).scheduledAt).toBe(`${day}T17:30`);
    expect((await lastNote(captains[3]!))!.title).toBe('Game time set');
  });

  it('owners list only the tournaments they host; players see every public one', async () => {
    const stranger = await register(uniqueUser({ role: 'ground_owner' }));
    expect((await request(app).get('/api/tournaments').set(as(stranger)).query({ status: 'all' })).body.total).toBe(0);
    expect((await request(app).get('/api/tournaments').set(as(owner)).query({ status: 'all' })).body.data.some((x: { id: string }) => x.id === tid)).toBe(true);
    expect((await request(app).get('/api/tournaments').set(as(p1)).query({ status: 'all', search: 'community cup' })).body.data.some((x: { id: string }) => x.id === tid)).toBe(true);
  });

  it('plays through to a champion; results are final', async () => {
    const put = (id: string, a: number, b: number) => request(app).put(`/api/tournaments/${tid}/fixtures/${id}`).set(as(owner)).send({ score_a: a, score_b: b });
    let t = (await request(app).get(`/api/tournaments/${tid}`).set(as(owner))).body;
    const semiPending = t.rounds[1].matches.find((m: { state: string }) => m.state === 'pending');
    expect((await put(semiPending.id, 1, 0)).body.message).toBe('This game can’t be played yet. Both teams must be decided first.');
    const qf = t.rounds[0].matches.find((m: { bye: boolean }) => !m.bye);
    expect((await put(qf.id, 2, 2)).body.message).toBe('A knockout game needs a winner. Enter a score where one team is ahead.');
    expect((await put(qf.id, 100, 2)).status).toBe(400);
    expect((await put(qf.id, 3, 1)).status).toBe(200);
    expect((await put(qf.id, 3, 1)).body.message).toBe('This game already has a result.');

    for (;;) {
      t = (await request(app).get(`/api/tournaments/${tid}`).set(as(owner))).body;
      const ready = t.rounds.flatMap((r: { matches: { state: string; id: string }[] }) => r.matches).find((m: { state: string }) => m.state === 'ready');
      if (!ready) break;
      await put(ready.id, 2, 1);
    }
    expect(t.status).toBe('completed');
    expect(t.champion.teamName).toBeTruthy();
    expect(t.championName).toBe(t.champion.teamName);
    const championTeam = (await request(app).get(`/api/teams/${t.champion.teamId}`).set(as(p1))).body;
    expect(championTeam.stats.wins).toBeGreaterThanOrEqual(2);
    expect(championTeam.stats.played).toBe(championTeam.stats.wins);
    const list = await request(app).get('/api/tournaments').set(as(p1)).query({ status: 'completed', search: 'community cup' });
    expect(list.body.data[0]).toMatchObject({ id: tid, status: 'completed' });

    // A finished game can't be moved; the champion tops the leaderboard with its title.
    const final = t.rounds.at(-1).matches[0];
    expect((await request(app).put(`/api/tournaments/${tid}/fixtures/${final.id}/schedule`).set(as(owner)).send({ date: day, time: '20:00' })).body.message).toBe('This tournament has finished.');
    const board = await request(app).get('/api/tournaments/leaderboard').set(as(p1)).query({ sportId: 'sport_futsal', limit: 100 });
    expect(board.status).toBe(200);
    const top = board.body.find((r: { teamId: string }) => r.teamId === t.champion.teamId);
    expect(top).toMatchObject({ titles: 1, lost: 0, tournaments: 1 });
    expect(top.won).toBe(championTeam.stats.wins);
    expect(board.body[0].titles).toBeGreaterThanOrEqual(1);
    expect((await request(app).get('/api/tournaments/leaderboard').set(as(p1)).query({ sportId: 'nope' })).status).toBe(422);
  });
});

describe('tournaments: league', () => {
  it('everyone plays everyone; draws count; the table decides the champion', async () => {
    const res = await request(app).post('/api/tournaments').set(as(owner)).send({ facilityId, sportId: 'sport_futsal', name: 'Community League', format: 'league', startDate: day, endDate: day, maxTeams: 4 });
    expect(res.status).toBe(201);
    const tid = res.body.id;
    expect((await request(app).post('/api/tournaments').set(as(owner)).send({ facilityId, sportId: 'sport_futsal', name: 'Bad League', format: 'league', startDate: day, endDate: day, maxTeams: 16 })).body.message).toBe('Choose 4, 6, 8 or 10 teams.');
    for (let i = 0; i < 4; i++) await request(app).post(`/api/tournaments/${tid}/teams`).set(as(captains[i]!)).send({ team_id: teamIds[i] });
    expect((await request(app).post(`/api/tournaments/${tid}/teams`).set(as(captains[5]!)).send({ team_id: teamIds[5] })).body.message).toBe('This tournament is full.');

    const drawn = await request(app).post(`/api/tournaments/${tid}/bracket`).set(as(owner));
    expect(drawn.body.rounds.map((r: { name: string }) => r.name)).toEqual(['Matchday 1', 'Matchday 2', 'Matchday 3']);
    const games = drawn.body.rounds.flatMap((r: { matches: { id: string; a: { teamId: string }; b: { teamId: string } }[] }) => r.matches);
    expect(games).toHaveLength(6);
    const pairs = new Set(games.map((g: { a: { teamId: string }; b: { teamId: string } }) => [g.a.teamId, g.b.teamId].sort().join('-')));
    expect(pairs.size).toBe(6);
    expect(drawn.body.standings).toHaveLength(4);

    // Team 0 wins everything; every other game is a 1-1 draw.
    let t = drawn.body;
    for (const g of games) {
      const aIsZero = g.a.teamId === teamIds[0];
      const bIsZero = g.b.teamId === teamIds[0];
      t = (await request(app).put(`/api/tournaments/${tid}/fixtures/${g.id}`).set(as(owner)).send(aIsZero ? { score_a: 2, score_b: 0 } : bIsZero ? { score_a: 0, score_b: 2 } : { score_a: 1, score_b: 1 })).body;
    }
    expect(t.status).toBe('completed');
    expect(t.champion.teamId).toBe(teamIds[0]);
    expect(t.standings[0]).toMatchObject({ teamId: teamIds[0], played: 3, won: 3, drawn: 0, lost: 0, goalsFor: 6, goalsAgainst: 0, goalDifference: 6, points: 9 });
    expect(t.standings.slice(1).every((s: { points: number; drawn: number }) => s.points === 2 && s.drawn === 2)).toBe(true);
  });

  it('organizers can cancel a tournament that hasn’t finished', async () => {
    const res = await request(app).post('/api/tournaments').set(as(owner)).send({ facilityId, sportId: 'sport_futsal', name: 'Rained Out Cup', format: 'knockout', startDate: day, endDate: day, maxTeams: 4 });
    await request(app).post(`/api/tournaments/${res.body.id}/teams`).set(as(captains[2]!)).send({ team_id: teamIds[2] });
    expect((await request(app).patch(`/api/tournaments/${res.body.id}/cancel`).set(as(captains[2]!))).status).toBe(403);
    const cancelled = await request(app).patch(`/api/tournaments/${res.body.id}/cancel`).set(as(owner));
    expect(cancelled.body).toMatchObject({ status: 'cancelled', canCancel: false, registration: { allowed: false } });
    expect(await lastNote(captains[2]!)).toMatchObject({ title: 'Tournament cancelled' });
  });

  it('disbanding a team ends memberships but keeps its results', async () => {
    const team = teamIds[0]!;
    const res = await request(app).delete(`/api/teams/${team}`).set(as(captains[0]!));
    expect(res.body).toEqual({ success: true });
    expect((await request(app).get(`/api/teams/${team}`).set(as(p1))).status).toBe(404);
    expect(await lastNote(p1)).toMatchObject({ title: 'Team disbanded' });
    const { rows } = await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM tournament_matches WHERE winner_team_id = $1', [team]);
    expect(rows[0]!.n).toBeGreaterThan(0);
  });
});
