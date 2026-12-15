// Migration 024 and what came with it: player photos, bios and the directory, upcoming events, tournament notices for
// whole teams, reminders, tournament history, adverts with admin approval, and the booking check before payment.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { announceTournament, eventReminderSweep } from '../src/events/announce.js';
import { app, pool, register, request, uniqueUser } from './helpers.js';

afterAll(() => pool.end());

type Session = Awaited<ReturnType<typeof register>>;
const as = (s: Session) => ({ Authorization: `Bearer ${s.token}` });
const get = (s: Session, path: string, query: object = {}) => request(app).get(`/api${path}`).set(as(s)).query(query);

/** The smallest real PNG: one transparent pixel. */
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

let owner: Session;
let stranger: Session;
let admin: Session;
let captain: Session;
let member: Session;
let solo: Session;
let facilityId: string;
let courtId: string;
let secondCourt: string;
let teamId: string;
let rivalTeam: string;
let rival: Session;
let today: string;

const plus = async (days: number) => (await pool.query<{ d: string }>(`SELECT (app_now()::date + $1::int)::text AS d`, [days])).rows[0]!.d;
const notes = async (s: Session) =>
  (await pool.query<{ title: string; message: string; link: string | null; notification_type: string }>('SELECT title, message, link, notification_type FROM notifications WHERE user_id = $1 ORDER BY notification_id DESC', [s.user.id])).rows;
const titles = async (s: Session) => (await notes(s)).map((n) => n.title);

async function makeSlot(court: string, date: string, hour: number, price = 3000): Promise<string> {
  const res = await request(app).post('/api/slots').set(as(owner)).send({ court_id: court, date, start_time: `${String(hour).padStart(2, '0')}:00`, end_time: `${String(hour + 1).padStart(2, '0')}:00`, price });
  if (res.status >= 300) throw new Error(`slot failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.id;
}
const makeTournament = async (name: string, startIn = 5, over: object = {}) =>
  request(app).post('/api/tournaments').set(as(owner)).send({ facilityId, sportId: 'sport_futsal', name, format: 'knockout', startDate: await plus(startIn), endDate: await plus(startIn + 1), maxTeams: 4, ...over });

beforeAll(async () => {
  owner = await register(uniqueUser({ role: 'ground_owner', full_name: 'Olive Owner' }));
  stranger = await register(uniqueUser({ role: 'ground_owner', full_name: 'Other Owner' }));
  admin = await register(uniqueUser({ full_name: 'Adam Admin' }));
  await pool.query('DELETE FROM user_roles WHERE user_id = $1', [admin.user.id]);
  await pool.query(`INSERT INTO user_roles (user_id, role_id) SELECT $1, role_id FROM roles WHERE role_name = 'Admin'`, [admin.user.id]);
  captain = await register(uniqueUser({ role: 'team_captain', full_name: 'Cara Captain' }));
  rival = await register(uniqueUser({ role: 'team_captain', full_name: 'Rita Rival' }));
  member = await register(uniqueUser({ full_name: 'Milo Member' }));
  solo = await register(uniqueUser({ full_name: 'Sami Solo' }));

  facilityId = (await request(app).post('/api/grounds').set(as(owner)).send({
    name: 'Events Arena', description: '', address: 'Street 9', city: 'F-11, Islamabad', phone: '051 4000000', email: 'e@matchify.test', sportIds: ['sport_futsal'], status: 'active',
  })).body.id;
  const court = async (name: string) => (await request(app).post('/api/courts').set(as(owner)).send({
    facilityId, name, sportId: 'sport_futsal', courtType: 'Turf', isIndoor: 'indoor', capacity: '10', pricePerHour: '3000', description: '', status: 'active',
  })).body.id as string;
  courtId = await court('Court 1');
  secondCourt = await court('Court 2');
  await pool.query(`UPDATE grounds SET approval_status = 'approved' WHERE ground_id = $1`, [facilityId]);
  today = await plus(0);

  teamId = (await request(app).post('/api/teams').set(as(captain)).send({ name: `Events FC ${Date.now()}`, sportId: 'sport_futsal' })).body.id;
  rivalTeam = (await request(app).post('/api/teams').set(as(rival)).send({ name: `Rivals FC ${Date.now()}`, sportId: 'sport_futsal' })).body.id;
  await pool.query(`INSERT INTO team_members (team_id, user_id, member_role, is_active) VALUES ($1, $2, 'Player', true)`, [teamId, member.user.id]);
});

describe('profile photo and bio', () => {
  it('stores a real picture, serves it to anyone with its address, and deletes the old one', async () => {
    const put = (image: unknown) => request(app).put('/api/users/me/photo').set(as(member)).send({ image });
    expect((await put('data:image/png;base64,aGVsbG8=')).status).toBe(400); // says PNG, isn't one
    expect((await put('data:image/svg+xml;base64,PHN2Zy8+')).status).toBe(400);
    expect((await request(app).put('/api/users/me/photo').send({ image: PNG })).status).toBe(401);

    const first = (await put(PNG)).body.photoUrl as string;
    expect(first).toMatch(/^\/api\/media\/[0-9a-f-]{36}$/);
    const img = await request(app).get(first);
    expect(img.status).toBe(200);
    expect(img.headers['content-type']).toBe('image/png');
    expect(img.headers['x-content-type-options']).toBe('nosniff');

    const second = (await put(PNG)).body.photoUrl as string;
    expect((await request(app).get(first)).status).toBe(404);
    expect((await get(member, '/users/me')).body.photoUrl).toBe(second);
    expect((await get(solo, `/players/${member.user.id}`)).body.photoUrl).toBe(second);
    expect((await get(captain, `/teams/${teamId}`)).body.members.find((m: { playerId: string }) => m.playerId === member.user.id).photoUrl).toBe(second);

    expect((await request(app).delete('/api/users/me/photo').set(as(member))).body).toEqual({ photoUrl: null });
    expect((await request(app).get(second)).status).toBe(404);
    expect((await request(app).get('/api/media/not-an-id')).status).toBe(404);
  });

  it('saves a bio, leaves it alone when it isn’t sent, and clears it when it’s empty', async () => {
    const patch = (body: object) => request(app).patch('/api/users/me').set(as(member)).send({ full_name: member.full_name, phone: member.phone, ...body });
    expect((await patch({ bio: '  Left winger.  ' })).body.bio).toBe('Left winger.');
    expect((await patch({})).body.bio).toBe('Left winger.');
    expect((await get(solo, `/players/${member.user.id}`)).body.bio).toBe('Left winger.');
    expect((await patch({ bio: 'x'.repeat(301) })).status).toBe(400);
    expect((await patch({ bio: '' })).body.bio).toBe('');
  });
});

describe('players by sport', () => {
  it('lists people by the sport and level they chose, with nothing private', async () => {
    const sports = (s: Session, list: object[]) => request(app).put('/api/users/me/sports').set(as(s)).send(list);
    await sports(solo, [{ sportId: 'sport_futsal', level: 'Beginner' }, { sportId: 'sport_padel', level: 'Advanced' }]);
    await sports(member, [{ sportId: 'sport_futsal', level: 'Advanced' }]);
    const ids = async (q: object) => (await get(captain, '/players', { pageSize: 60, ...q })).body.data.map((p: { id: string }) => p.id) as string[];

    expect(await ids({ sportId: 'sport_padel' })).toContain(solo.user.id);
    expect(await ids({ sportId: 'sport_padel' })).not.toContain(member.user.id);
    // Advanced at padel isn't advanced at futsal.
    expect(await ids({ sportId: 'sport_futsal', level: 'Advanced' })).toContain(member.user.id);
    expect(await ids({ sportId: 'sport_futsal', level: 'Advanced' })).not.toContain(solo.user.id);
    expect(await ids({ search: 'sami so' })).toContain(solo.user.id);
    expect(await ids({})).not.toContain(owner.user.id);

    const row = (await get(captain, '/players', { search: 'Sami Solo' })).body.data.find((p: { id: string }) => p.id === solo.user.id);
    expect(row.sports.map((s: { sportId: string }) => s.sportId).sort()).toEqual(['sport_futsal', 'sport_padel']);
    expect(JSON.stringify(row)).not.toMatch(/@|phone|score/i);
    expect((await request(app).get('/api/players')).status).toBe(401);
  });
});

describe('tournament notices', () => {
  let tid: string;

  it('a new tournament reaches people who play the sport, once, unless they switched suggestions off', async () => {
    await request(app).put('/api/users/me/notification-preferences').set(as(solo)).send({
      categories: Object.fromEntries(['booking', 'payment', 'match', 'tournament', 'join_request', 'suggestion', 'system'].map((c) => [c, { email: false, inApp: c !== 'suggestion' }])), promotionsEmail: false,
    });
    const res = await makeTournament('Notice Cup');
    expect(res.status).toBe(201);
    tid = res.body.id;
    await announceTournament(tid); // the request also does this in the background; nobody is told twice
    await announceTournament(tid);
    const mine = (await notes(member)).filter((n) => n.link === `/tournaments/${tid}`);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ title: 'New futsal tournament', notification_type: 'suggestion' });
    expect((await notes(solo)).some((n) => n.link === `/tournaments/${tid}`)).toBe(false);
    expect((await notes(owner)).some((n) => n.title === 'New futsal tournament')).toBe(false);
  });

  it('every player of a team hears about it, not only the captain', async () => {
    const enter = (s: Session, team: string) => request(app).post(`/api/tournaments/${tid}/teams`).set(as(s)).send({ team_id: team });
    expect((await enter(captain, teamId)).status).toBe(201);
    expect((await titles(member))[0]).toBe('You’re in a tournament');
    expect(await titles(captain)).not.toContain('You’re in a tournament'); // they did it themselves
    expect((await enter(rival, rivalTeam)).status).toBe(201);

    expect((await request(app).patch(`/api/tournaments/${tid}/cancel`).set(as(owner))).status).toBe(200);
    for (const s of [captain, member, rival]) expect((await titles(s))[0]).toBe('Tournament cancelled');
  });
});

describe('reminders', () => {
  it('both teams are reminded of a game in the next day, once, and again if it is moved', async () => {
    const { rows } = await pool.query<{ tournament_id: string }>(
      `INSERT INTO tournaments (organizer_id, ground_id, sport_id, tournament_name, registration_start, registration_end, tournament_start, tournament_end, entry_fee, max_teams, tournament_status, tournament_format)
       SELECT $1, $2, sport_id, 'Reminder Cup', app_now()::date - 7, app_now()::date, app_now()::date, app_now()::date + 2, 0, 4, 'Ongoing', 'SingleElimination' FROM sports WHERE sport_name = 'Futsal' RETURNING tournament_id`,
      [owner.user.id, facilityId],
    );
    const id = rows[0]!.tournament_id;
    for (const t of [teamId, rivalTeam]) await pool.query(`INSERT INTO tournament_teams (tournament_id, team_id, registration_status) VALUES ($1, $2, 'Approved')`, [id, t]);
    await pool.query(
      `INSERT INTO tournament_matches (tournament_id, round_name, match_number, round_no, slot_no, team1_id, team2_id, is_bye, match_status, scheduled_at)
       VALUES ($1, 'Final', 1, 1, 1, $2, $3, false, 'Scheduled', app_now() + interval '5 hours')`,
      [id, teamId, rivalTeam],
    );
    const count = async (s: Session) => (await titles(s)).filter((t) => t === 'Game coming up').length;
    await eventReminderSweep();
    await eventReminderSweep();
    for (const s of [captain, member, rival]) expect(await count(s)).toBe(1);
    await pool.query(`UPDATE tournament_matches SET scheduled_at = app_now() + interval '9 hours' WHERE tournament_id = $1`, [id]);
    await eventReminderSweep();
    expect(await count(member)).toBe(2);
    await pool.query(`UPDATE tournament_matches SET scheduled_at = app_now() + interval '3 days' WHERE tournament_id = $1`, [id]);
    await eventReminderSweep();
    expect(await count(member)).toBe(2); // too far ahead
  });
});

describe('upcoming events and history', () => {
  it('lists tournaments and open matches together, and says which are mine', async () => {
    const tid = (await makeTournament('Upcoming Cup', 20)).body.id;
    await request(app).post(`/api/tournaments/${tid}/teams`).set(as(captain)).send({ team_id: teamId });
    const slot = await makeSlot(courtId, await plus(2), 18);
    const booking = (await request(app).post('/api/bookings').set(as(solo)).send({ slot_id: slot, payment_method: 'cash', idempotency_key: randomUUID() })).body.booking;
    const match = await request(app).post('/api/matches').set(as(solo)).send({ bookingId: booking.id, title: 'Events kick-about', skillLevel: 'Beginner', maxPlayers: 4, description: '' });
    expect(match.status).toBe(201);

    const list = (await get(member, '/events/upcoming')).body as { path: string; kind: string; mine: boolean; date: string; startTime?: string }[];
    expect(list.find((e) => e.path === `/tournaments/${tid}`)).toMatchObject({ kind: 'tournament', mine: true, state: 'open', filled: 1, capacity: 4 });
    expect(list.find((e) => e.path === `/matches/${match.body.id}`)).toMatchObject({ kind: 'match', mine: false, startTime: '18:00' });
    const when = list.map((e) => `${e.date}${e.startTime ?? ''}`);
    expect(when).toEqual([...when].sort());
    // A tournament further ahead isn't pushed out by nearer matches.
    expect(((await get(member, '/events/upcoming', { limit: 3 })).body as { path: string }[]).some((e) => e.path === `/tournaments/${tid}`)).toBe(true);
    // The sport filter keeps only that sport. (Other test files may leave cricket events in the shared test database.)
    const cricket = (await get(member, '/events/upcoming', { sportId: 'sport_cricket' })).body as { path: string; sportId: string }[];
    expect(cricket.every((e) => e.sportId === 'sport_cricket')).toBe(true);
    expect(cricket.some((e) => e.path === `/tournaments/${tid}` || e.path === `/matches/${match.body.id}`)).toBe(false);
    expect((await get(owner, '/events/upcoming')).status).toBe(403);
  });

  it('gives each player the tournaments their teams entered, with the result', async () => {
    const mine = (await get(solo, `/players/${member.user.id}/tournaments`)).body as { name: string; status: string; teamId: string; played: number; champion: boolean }[];
    expect(mine.find((t) => t.name === 'Upcoming Cup')).toMatchObject({ status: 'registration', teamId, played: 0, champion: false });
    expect(mine.find((t) => t.name === 'Notice Cup')?.status).toBe('cancelled');
    expect((await get(solo, `/players/${solo.user.id}/tournaments`)).body).toEqual([]);
  });
});

describe('adverts', () => {
  const good = (over: object = {}) => ({ title: 'Half price mornings', body: 'All courts are half price before 11 AM.', facilityId, startsOn: today, endsOn: today, ...over });
  const post = (s: Session, body: object) => request(app).post('/api/adverts').set(as(s)).send(body);
  const active = async () => ((await get(solo, '/adverts/active')).body as { id: string }[]).map((a) => a.id);

  it('checks the text, dates, link and whose facility it is', async () => {
    expect((await post(solo, good())).status).toBe(403);
    expect((await post(stranger, good())).status).toBe(404);
    expect((await post(owner, good({ title: 'Hey' }))).status).toBe(400);
    expect((await post(owner, good({ facilityId: null }))).status).toBe(400);
    expect((await post(owner, good({ startsOn: await plus(-1) }))).status).toBe(400);
    expect((await post(owner, good({ endsOn: await plus(60) }))).body.message).toBe('An advert can run for at most 60 days.');
    for (const linkUrl of ['http://example.com', 'javascript:alert(1)', 'https://user:pass@example.com']) expect((await post(owner, good({ linkUrl }))).status, linkUrl).toBe(400);
    expect((await post(owner, good({ image: 'data:image/png;base64,aGVsbG8=' }))).status).toBe(400);
  });

  it('is shown only once approved, goes back for approval when edited, and can be taken down with a reason', async () => {
    const made = await post(owner, good({ image: PNG, linkUrl: 'https://example.com/offer' }));
    expect(made.status).toBe(201);
    const id = made.body.id as string;
    expect(made.body).toMatchObject({ status: 'pending', running: false, facilityName: 'Events Arena' });
    expect(await active()).not.toContain(id);
    expect((await notes(admin))[0]).toMatchObject({ title: 'Advert to review', link: '/admin/adverts' });

    const review = (s: Session, body: object) => request(app).patch(`/api/admin/adverts/${id}/review`).set(as(s)).send(body);
    expect((await review(owner, { decision: 'approved' })).status).toBe(403);
    expect((await review(admin, { decision: 'approved' })).body).toMatchObject({ status: 'approved', running: true });
    expect(await active()).toContain(id);
    const shown = ((await get(solo, '/adverts/active')).body as Record<string, unknown>[]).find((a) => a.id === id)!;
    expect(Object.keys(shown).sort()).toEqual(['body', 'facilityId', 'facilityName', 'id', 'imageUrl', 'linkUrl', 'title']);
    expect((await titles(owner))[0]).toBe('Advert approved');

    expect((await request(app).put(`/api/adverts/${id}`).set(as(stranger)).send(good())).status).toBe(404);
    const edited = await request(app).put(`/api/adverts/${id}`).set(as(owner)).send(good({ title: 'Half price evenings' }));
    expect(edited.body).toMatchObject({ status: 'pending', title: 'Half price evenings', imageUrl: made.body.imageUrl });
    expect(await active()).not.toContain(id);

    await review(admin, { decision: 'approved' });
    expect((await review(admin, { decision: 'rejected', reason: 'No' })).status).toBe(400);
    expect((await review(admin, { decision: 'rejected', reason: 'Please add the price.' })).body).toMatchObject({ status: 'rejected', reason: 'Please add the price.' });
    expect((await titles(owner))[0]).toBe('Advert taken down');
    expect((await request(app).patch(`/api/adverts/${id}/withdraw`).set(as(owner))).body.status).toBe('withdrawn');
    expect((await request(app).put(`/api/adverts/${id}`).set(as(owner)).send(good())).status).toBe(409);
  });

  it('lets an admin post without approval, hides adverts of a suspended owner, and caps how many can be open', async () => {
    const own = await post(admin, good({ facilityId: null, title: 'News from Matchify' }));
    expect(own.body).toMatchObject({ status: 'approved', running: true });
    for (let i = 0; i < 5; i++) expect((await post(owner, good({ title: `Offer number ${i}` }))).status).toBe(201);
    expect((await post(owner, good())).status).toBe(422);
    const { rows } = await pool.query<{ advert_id: string }>(`SELECT advert_id FROM adverts WHERE author_id = $1 AND status = 'pending' LIMIT 1`, [owner.user.id]);
    await request(app).patch(`/api/admin/adverts/${rows[0]!.advert_id}/review`).set(as(admin)).send({ decision: 'approved' });
    expect(await active()).toContain(rows[0]!.advert_id);
    await pool.query('UPDATE users SET is_active = false WHERE user_id = $1', [owner.user.id]);
    expect(await active()).not.toContain(rows[0]!.advert_id);
    await pool.query('UPDATE users SET is_active = true WHERE user_id = $1', [owner.user.id]);
  });
});

describe('checking a booking before paying', () => {
  it('reports a clash, a taken slot and the current price without booking anything', async () => {
    const date = await plus(4);
    const [a, b] = [await makeSlot(courtId, date, 10), await makeSlot(secondCourt, date, 10, 4000)];
    const check = (s: Session, slot: string) => get(s, '/bookings/check', { slot_id: slot });
    expect((await check(member, a)).body).toEqual({ ok: true, problems: [], price: 3000, cashAllowed: true });

    expect((await request(app).post('/api/bookings').set(as(member)).send({ slot_id: a, payment_method: 'cash', idempotency_key: randomUUID() })).status).toBe(201);
    const clash = (await check(member, b)).body;
    expect(clash).toMatchObject({ ok: false, price: 4000, problems: [{ code: 'clash', message: 'You already have a booking at Events Arena from 10:00 AM to 11:00 AM that day.' }] });
    expect((await check(captain, a)).body.problems[0].code).toBe('unavailable');
    expect((await check(owner, a)).status).toBe(403);
    expect((await check(member, '999999999')).body).toMatchObject({ ok: false, price: null });
  });

  it('never charges a price the player wasn’t shown, and leaves the slot open', async () => {
    const slot = await makeSlot(courtId, await plus(4), 12, 3500);
    const book = (expected_amount?: number) => request(app).post('/api/bookings').set(as(captain)).send({ slot_id: slot, payment_method: 'cash', idempotency_key: randomUUID(), ...(expected_amount === undefined ? {} : { expected_amount }) });
    const wrong = await book(3000);
    expect(wrong.status).toBe(422);
    expect(wrong.body.message).toMatch(/price of this slot changed/);
    expect((await get(captain, '/bookings/check', { slot_id: slot })).body.ok).toBe(true);
    expect((await book(3500)).status).toBe(201);
  });
});
