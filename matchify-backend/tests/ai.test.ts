// Phase 7: the AI features. Most tests run without the AI service (the rule-based fallbacks every feature has); a small
// fake AI service checks the model paths and the circuit breaker.
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { keywordIntent } from '../src/assistant/intents.js';
import { detectLanguage } from '../src/assistant/language.js';
import { aiCall, resetAiClient } from '../src/ai/client.js';
import { resetLlm } from '../src/ai/llm/index.js';
import { scoreSessions, levelOf } from '../src/ai/injury.js';
import { noShowSweep, weeklySlotSuggestions } from '../src/ai/jobs.js';
import { locationScore, skillScore } from '../src/ai/matching.js';
import { rivalriesFrom, type Encounter } from '../src/ai/rivals.js';
import { config } from '../src/config.js';
import { app, pool, recordAttendance, register, request, uniqueUser, addPaymentAccount } from './helpers.js';

afterAll(async () => {
  await new Promise((r) => setTimeout(r, 300)); // let after-booking checks finish
  await pool.end();
});

type Session = Awaited<ReturnType<typeof register>>;
const as = (s: Session) => ({ Authorization: `Bearer ${s.token}` });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------ pure logic
describe('assistant language and keywords (used when the AI service is down)', () => {
  it('finds the topic from keywords', () => {
    expect(keywordIntent('show my bookings')).toBe('my_bookings');
    expect(keywordIntent('I want a refund')).toBe('refund_payment');
    expect(keywordIntent('how do I cancel?')).toBe('cancel_booking');
    expect(keywordIntent('talk to a human please')).toBe('human_agent');
    expect(keywordIntent('salam')).toBe('greeting');
    expect(keywordIntent('qwerty')).toBeNull();
  });
  it('tells English, Roman Urdu and Urdu apart', () => {
    expect(detectLanguage('How do I book a court?')).toBe('en');
    expect(detectLanguage('mujhe court book karna hai')).toBe('ur-roman');
    expect(detectLanguage('مجھے بکنگ کرنی ہے')).toBe('ur');
  });
});

describe('injury risk scoring', () => {
  const at = (day: number, hour: number, hours = 1) => ({ start: new Date(Date.UTC(2026, 0, day, hour)), end: new Date(Date.UTC(2026, 0, day, hour + hours)), sport: 'Futsal' });
  it('a normal week is Low', () => {
    const r = scoreSessions([at(1, 18), at(3, 18)], new Date(Date.UTC(2026, 0, 3, 18)));
    expect(r.level).toBe('Low');
    expect(r.advice).toBeNull();
    expect(r.week.sessions).toBe(2);
  });
  it('many sessions, back to back, with little rest is High or Critical, and age adds to it', () => {
    const heavy = [at(1, 8), at(1, 10), at(1, 20), at(2, 7), at(2, 9, 3), at(3, 8), at(3, 10), at(4, 8), at(5, 8), at(6, 8), at(7, 8)];
    const young = scoreSessions(heavy, new Date(Date.UTC(2026, 0, 7, 8)), 25);
    expect(['High', 'Critical']).toContain(young.level);
    expect(young.signals.map((s) => s.code)).toEqual(expect.arrayContaining(['short_recovery']));
    expect(scoreSessions(heavy, new Date(Date.UTC(2026, 0, 7, 8)), 45).score).toBeGreaterThanOrEqual(young.score);
  });
  it('levels follow the proposal’s bands', () => {
    expect([levelOf(30), levelOf(31), levelOf(60), levelOf(61), levelOf(80), levelOf(81)]).toEqual(['Low', 'Moderate', 'Moderate', 'High', 'High', 'Critical']);
  });
});

describe('rivalries', () => {
  const e = (a: string, b: string, sa: number, sb: number, date: string): Encounter => ({ a, b, scoreA: sa, scoreB: sb, date, groundId: null });
  it('one close game is casual, two games regular, five mostly close games top; old ones go inactive', () => {
    const r = rivalriesFrom(
      [e('1', '2', 3, 2, '2026-11-01'), e('1', '3', 5, 0, '2026-11-01'), e('1', '4', 1, 0, '2026-01-01'), e('1', '4', 0, 3, '2026-02-01'),
        ...[0, 1, 2, 3, 4].map((i) => e('5', '6', 2, i % 2 ? 2 : 1, `2026-11-1${i}`))],
      '2026-12-01',
    );
    const find = (a: string, b: string) => r.find((x) => x.a === a && x.b === b)!;
    expect(find('1', '2').tier).toBe('casual');
    expect(find('1', '3').tier).toBeNull(); // one lopsided game
    expect(find('1', '4')).toMatchObject({ tier: 'regular', active: false, winsA: 1, winsB: 1 });
    expect(find('5', '6')).toMatchObject({ tier: 'top', active: true, draws: 2, winsA: 3 });
    expect(r[0]!.a).toBe('5');
  });
});

describe('player matching weights', () => {
  it('scores skill and distance as the proposal describes', () => {
    expect(skillScore('Intermediate', 'Intermediate')).toBe(1);
    expect(skillScore('Intermediate', 'Advanced')).toBeLessThan(1);
    expect(skillScore(null, 'Beginner')).toBe(1);
    expect([locationScore(3), locationScore(8), locationScore(20), locationScore(null)]).toEqual([1, 0.5, 0, 0.25]);
  });
});

// ------------------------------------------------------------------ with the database
let owner: Session;
let player: Session;
let other: Session;
let admin: Session;
let facilityId: string;
let courtId: string;
let day: string;
const slots: Record<number, string> = {};

async function book(s: Session, slotId: string) {
  const res = await request(app).post('/api/bookings').set(as(s)).send({ slot_id: slotId, payment_method: 'cash', idempotency_key: randomUUID() });
  expect(res.status).toBe(201);
  return res.body.booking.id as string;
}
const say = (s: Session, message: string, conversationId?: string) => request(app).post('/api/assistant/messages').set(as(s)).send({ message, conversationId });

beforeAll(async () => {
  owner = await register(uniqueUser({ role: 'ground_owner', full_name: 'Kamran Owner' }));
  await addPaymentAccount(owner.token);
  player = await register(uniqueUser({ full_name: 'Zara Iqbal' }));
  other = await register(uniqueUser({ full_name: 'Omar Other' }));
  admin = await register(uniqueUser({ full_name: 'Ayesha Admin' }));
  await pool.query(`UPDATE user_roles SET role_id = (SELECT role_id FROM roles WHERE lower(role_name) = 'admin') WHERE user_id = $1`, [admin.user.id]);
  admin = { ...admin, token: (await request(app).post('/api/auth/login').send({ email: admin.email, password: admin.password })).body.token };

  const f = await request(app).post('/api/grounds').set(as(owner)).send({
    name: 'AI Arena', description: '', address: 'Street 9', city: 'F-7, Islamabad', phone: '051 5000000', email: 'ai@matchify.test', sportIds: ['sport_futsal'], status: 'active',
  });
  facilityId = f.body.id;
  courtId = (await request(app).post('/api/courts').set(as(owner)).send({
    facilityId, name: 'Pitch A', sportId: 'sport_futsal', courtType: 'Turf', isIndoor: 'indoor', capacity: '10', pricePerHour: '3000', description: '', status: 'active',
  })).body.id;
  await pool.query(`UPDATE grounds SET approval_status = 'approved', latitude = 33.72, longitude = 73.05 WHERE ground_id = $1`, [facilityId]);
  day = (await pool.query<{ d: string }>(`SELECT (app_now() + interval '2 day')::date AS d`)).rows[0]!.d;
  for (const h of [16, 17, 18, 19, 20, 21]) {
    slots[h] = (await request(app).post('/api/slots').set(as(owner)).send({
      court_id: courtId, date: day, start_time: `${h}:00`, end_time: `${h + 1}:00`, price: 3000,
    })).body.id;
  }
});

describe('chat assistant (keyword fallback, no AI service)', () => {
  let conversationId: string;

  it('answers from the user’s own data, with buttons', async () => {
    await book(player, slots[19]!);
    const hi = await say(player, 'hello');
    expect(hi.status).toBe(201);
    conversationId = hi.body.conversationId;
    expect(hi.body.route).toBe('script');
    expect(hi.body.messages[1].text).toContain('Hi Zara');
    expect(hi.body.messages[1].actions.length).toBeGreaterThan(0);

    const mine = await say(player, 'show my bookings', conversationId);
    expect(mine.body.conversationId).toBe(conversationId);
    expect(mine.body.messages[1].text).toContain('AI Arena, Pitch A');
    expect(mine.body.messages[1].actions).toEqual([{ label: 'My bookings', path: '/my-bookings' }]);
  });

  it('replies in Roman Urdu when asked in Roman Urdu', async () => {
    const r = await say(player, 'mera wallet balance kitna hai', conversationId);
    expect(r.body.intent).toBe('wallet');
    expect(r.body.messages[1].text).toMatch(/^Aap ke wallet mein PKR/);
  });

  it('says what it can help with when it doesn’t understand', async () => {
    const r = await say(player, 'qwerty zxcv', conversationId);
    expect(r.body.route).toBe('fallback');
    expect(r.body.messages[1].actions[0].handoff).toBeTruthy();
  });

  it('owners get owner answers', async () => {
    const r = await say(owner, 'show my bookings');
    expect(r.body.messages[1].text).toMatch(/bookings today and \d+ waiting/);
  });

  it('keeps the conversation, takes feedback, and only for your own messages', async () => {
    const conv = await request(app).get('/api/assistant/conversation').set(as(player));
    expect(conv.body.conversationId).toBe(conversationId);
    expect(conv.body.messages).toHaveLength(8);
    const answer = conv.body.messages[3];
    expect((await request(app).patch(`/api/assistant/messages/${answer.id}/feedback`).set(as(other)).send({ helpful: true })).status).toBe(404);
    expect((await request(app).patch(`/api/assistant/messages/${answer.id}/feedback`).set(as(player)).send({ helpful: true })).status).toBe(200);
    const { rows } = await pool.query<{ helpful: boolean | null }>('SELECT helpful FROM assistant_messages WHERE message_id IN ($1, $2) ORDER BY message_id', [conv.body.messages[2].id, answer.id]);
    expect(rows.map((r) => r.helpful)).toEqual([true, true]); // the question too, so it can teach the classifier
    expect((await say(other, 'hi', conversationId)).status).toBe(404);
  });

  it('hands over to support with the transcript, once; safety words raise the priority', async () => {
    await say(player, 'a player threatened me at the court', conversationId);
    const h = await request(app).post('/api/assistant/handoff').set(as(player)).send({ conversationId, category: 'complaint' });
    expect(h.status).toBe(201);
    expect(h.body).toMatchObject({ category: 'safety', priority: 'high' });
    expect((await request(app).post('/api/assistant/handoff').set(as(player)).send({ conversationId })).status).toBe(409);
    const note = await pool.query(`SELECT link FROM notifications WHERE user_id = $1 AND title = 'New high-priority support ticket'`, [admin.user.id]);
    expect(note.rows).toEqual([{ link: '/support' }]);

    const list = await request(app).get('/api/support/tickets').set(as(admin));
    // Other suites share the test database, so find this ticket rather than assume it's first.
    expect(list.body.find((x: { id: string }) => x.id === h.body.id)).toMatchObject({ priority: 'high', user: { name: 'Zara Iqbal' } });
    const detail = await request(app).get(`/api/support/tickets/${h.body.id}`).set(as(admin));
    expect(detail.body.transcript.length).toBeGreaterThanOrEqual(10);
    expect((await request(app).get(`/api/support/tickets/${h.body.id}`).set(as(other))).status).toBe(404);
    expect((await request(app).get('/api/support/tickets').set(as(other))).body).toEqual([]);
    expect((await request(app).patch(`/api/support/tickets/${h.body.id}`).set(as(player)).send({ status: 'resolved', note: 'done done' })).status).toBe(403);

    const noNote = await request(app).patch(`/api/support/tickets/${h.body.id}`).set(as(admin)).send({ status: 'resolved' });
    expect(noNote.status).toBe(400);
    const done = await request(app).patch(`/api/support/tickets/${h.body.id}`).set(as(admin)).send({ status: 'resolved', note: 'We spoke to the facility and the player.' });
    expect(done.body).toMatchObject({ status: 'resolved', resolutionNote: 'We spoke to the facility and the player.' });
    const told = await pool.query(`SELECT message, link FROM notifications WHERE user_id = $1 AND title = $2`, [player.user.id, `Support ticket #${h.body.id} resolved`]);
    expect(told.rows[0]).toEqual({ message: 'We spoke to the facility and the player.', link: '/support' });
  });

  it('admins label uncertain questions for retraining', async () => {
    const q = await request(app).get('/api/admin/assistant/questions').set(as(admin));
    const unsure = q.body.questions.find((x: { text: string }) => x.text === 'qwerty zxcv');
    expect(unsure).toBeTruthy();
    expect((await request(app).patch(`/api/admin/assistant/questions/${unsure.id}`).set(as(admin)).send({ intent: 'nonsense' })).status).toBe(400);
    expect((await request(app).patch(`/api/admin/assistant/questions/${unsure.id}`).set(as(admin)).send({ intent: 'ignore' })).status).toBe(200);
    expect((await request(app).get('/api/admin/assistant/questions').set(as(admin))).body.questions.some((x: { id: string }) => x.id === unsure.id)).toBe(false);
    expect((await request(app).get('/api/admin/assistant/questions').set(as(player))).status).toBe(403);
  });

  it('limits how fast one person can send messages', async () => {
    const spammer = await register(uniqueUser());
    let last = 0;
    for (let i = 0; i < 31; i++) last = (await say(spammer, `hello ${i}`)).status;
    expect(last).toBe(429);
  });
});

describe('suggestions, alternatives and injury risk', () => {
  it('suggests open slots at the player’s usual time and place', async () => {
    // The player's routine: three past sessions at 7 PM on the same weekday as `day`.
    for (const back of [7, 14, 21]) {
      const { rows } = await pool.query<{ slot_id: string }>(
        `INSERT INTO slots (court_id, slot_date, start_time, end_time, price, status) VALUES ($1, $2::date - $3::int, '19:00', '20:00', 3000, 'Booked') RETURNING slot_id`,
        [courtId, day, back],
      );
      await pool.query(`INSERT INTO bookings (user_id, slot_id, booking_status, amount) VALUES ($1, $2, 'Completed', 3000)`, [other.user.id, rows[0]!.slot_id]);
    }
    const r = await request(app).get('/api/ai/slot-suggestions').set(as(other));
    expect(r.status).toBe(200);
    expect(r.body.hasRoutine).toBe(true);
    expect(r.body.suggestions[0]).toMatchObject({ facilityName: 'AI Arena', date: day, startTime: expect.stringMatching(/^(18|20):00$/) }); // 19:00 is taken
    expect(r.body.suggestions[0].reasons.join(' ')).toMatch(/usually play/);
  });

  it('offers alternatives when a slot is taken', async () => {
    const r = await request(app).get('/api/ai/alternatives').query({ slot_id: slots[19] }).set(as(other));
    expect(r.status).toBe(200);
    expect(r.body.length).toBeGreaterThan(0);
    expect(r.body.map((s: { slotId: string }) => s.slotId)).not.toContain(slots[19]);
  });

  it('shows a player their own training load, including a slot they’re about to book', async () => {
    const now = await request(app).get('/api/ai/injury-risk').set(as(player));
    expect(now.body).toMatchObject({ level: expect.any(String), week: expect.any(Object) });
    const withSlot = await request(app).get('/api/ai/injury-risk').query({ slot_id: slots[20] }).set(as(player));
    expect(withSlot.body.score).toBeGreaterThanOrEqual(now.body.score);
  });

  it('recommends facilities even without the AI service', async () => {
    const r = await request(app).get('/api/ai/recommendations').set(as(other));
    expect(r.status).toBe(200);
    expect(r.body.find((x: { facility: { id: string } }) => x.facility.id === facilityId)?.reasons).toContain('Has your sport');
  });
});

describe('owner predictions (rule-based without the AI service)', () => {
  it('no-show risk only for the owner’s own bookings', async () => {
    const b = await book(other, slots[16]!);
    const r = await request(app).get('/api/ai/no-show').query({ booking_ids: b }).set(as(owner));
    expect(r.status).toBe(200);
    // This player has nothing marked yet: no estimate rather than a guess.
    expect(r.body[0]).toMatchObject({ bookingId: b, source: 'estimate', level: 'Unknown', probability: null, reasons: ['no attendance record yet'] });
    const stranger = await register(uniqueUser({ role: 'ground_owner' }));
    expect((await request(app).get('/api/ai/no-show').query({ booking_ids: b }).set(as(stranger))).body).toEqual([]);
    expect((await request(app).get('/api/ai/no-show').query({ booking_ids: b }).set(as(player))).status).toBe(403);
  });

  it('demand forecast from booking history', async () => {
    const r = await request(app).get('/api/ai/demand').query({ ground_id: facilityId, days: 3 }).set(as(owner));
    expect(r.status).toBe(200);
    expect(r.body[0]).toMatchObject({ facilityId, source: 'history' });
    expect(r.body[0].daily.find((d: { date: string }) => d.date === day)).toMatchObject({ slots: 6 });
  });

  it('admins see AI status; retraining needs the service', async () => {
    const s = await request(app).get('/api/ai/status').set(as(admin));
    expect(s.body.service).toEqual({ configured: false, reachable: false, available: false });
    expect(s.body.assistant.questions).toBeGreaterThan(5);
    expect((await request(app).post('/api/ai/retrain').set(as(admin)).send({})).status).toBe(403);
    expect((await request(app).get('/api/ai/status').set(as(owner))).status).toBe(403);
  });
});

describe('smart notifications', () => {
  it('reminds a risky player 2 hours before and tells the owner once', async () => {
    const risky = await register(uniqueUser({ full_name: 'Risky Rafay' }));
    // A real record of missed sessions (a stored score alone is no longer taken as evidence).
    await recordAttendance(risky.user.id, courtId, owner.user.id, ['Absent', 'Absent', 'Absent', 'Absent', 'Present']);
    // Players with missed sessions can't pay cash at the venue (an existing rule): bank transfer, still unpaid.
    const res = await request(app).post('/api/bookings').set(as(risky)).send({ slot_id: slots[17], payment_method: 'bank_transfer', idempotency_key: randomUUID() });
    expect(res.status).toBe(201);
    const b = res.body.booking.id as string;
    await sleep(300); // after-booking check alerts the owner straight away
    await pool.query(
      `UPDATE slots SET slot_date = (app_now() + interval '90 minutes')::date, start_time = date_trunc('minute', app_now() + interval '90 minutes')::time,
              end_time = date_trunc('minute', app_now() + interval '150 minutes')::time WHERE slot_id = $1`,
      [slots[17]],
    );
    await noShowSweep();
    await noShowSweep();
    const mine = await pool.query(`SELECT 1 FROM notifications WHERE user_id = $1 AND title = 'See you soon?'`, [risky.user.id]);
    expect(mine.rowCount).toBe(1);
    const owners = await pool.query(`SELECT message FROM notifications WHERE user_id = $1 AND title = 'High no-show risk' AND related_booking_id = $2`, [owner.user.id, b]);
    expect(owners.rowCount).toBe(1);
    expect(owners.rows[0].message).toContain('Risky');
  });

  it('weekly slot suggestions go once, and respect the "Smart suggestions" setting', async () => {
    await pool.query(`UPDATE bookings SET booking_status = 'Cancelled' WHERE user_id = $1 AND booking_status IN ('Pending', 'Confirmed')`, [other.user.id]);
    // A second player with the same routine who switched smart suggestions off.
    const quiet = await register(uniqueUser({ full_name: 'Quiet Qasim' }));
    await pool.query(
      `INSERT INTO bookings (user_id, slot_id, booking_status, amount)
       SELECT $1, b.slot_id, 'Completed', 3000 FROM bookings b WHERE b.user_id = $2 AND b.booking_status = 'Completed'`,
      [quiet.user.id, other.user.id],
    );
    const prefs = (await request(app).get('/api/users/me/notification-preferences').set(as(quiet))).body;
    prefs.categories.suggestion.inApp = false;
    expect((await request(app).put('/api/users/me/notification-preferences').set(as(quiet)).send(prefs)).status).toBe(200);
    await weeklySlotSuggestions();
    await weeklySlotSuggestions();
    const got = (id: string) => pool.query(`SELECT 1 FROM notifications WHERE user_id = $1 AND title = 'Your usual time is open'`, [id]);
    expect((await got(other.user.id)).rowCount).toBe(1);
    expect((await got(quiet.user.id)).rowCount).toBe(0);
  });
});

describe('match invitations', () => {
  it('the organizer invites a suggested player, who accepts and joins', async () => {
    const organizer = await register(uniqueUser({ full_name: 'Omar Organizer' }));
    const invitee = await register(uniqueUser({ full_name: 'Sana Suggested' }));
    await request(app).put('/api/users/me/sports').set(as(invitee)).send([{ sportId: 'sport_futsal', level: 'Intermediate' }]);
    // Suggestions are the top 10 of every player in the database, and other test files add players in parallel. So
    // that this test doesn't depend on who else exists, the invitee is a clear best fit, as a real top candidate would
    // be: lives at the venue, and attended two sessions here at this weekday and hour (usual time, Excellent tier).
    await pool.query('UPDATE users SET latitude = 33.72, longitude = 73.05 WHERE user_id = $1', [invitee.user.id]);
    for (const weeksAgo of [1, 2]) {
      const s = await pool.query<{ slot_id: string }>(
        `INSERT INTO slots (court_id, slot_date, start_time, end_time, price, status) VALUES ($1, $2::date - $3::int * 7, '21:00', '22:00', 3000, 'Available') RETURNING slot_id`,
        [courtId, day, weeksAgo],
      );
      const b = await pool.query<{ booking_id: string }>(
        `INSERT INTO bookings (user_id, slot_id, amount, booking_status, payment_status) VALUES ($1, $2, 3000, 'Completed', 'Paid') RETURNING booking_id`,
        [invitee.user.id, s.rows[0]!.slot_id],
      );
      await pool.query(`INSERT INTO booking_attendance (booking_id, status, marked_at) VALUES ($1, 'Present', now())`, [b.rows[0]!.booking_id]);
    }
    const bookingId = await book(organizer, slots[21]!);
    const m = await request(app).post('/api/matches').set(as(organizer)).send({ bookingId, title: 'Late futsal', skillLevel: 'Intermediate', maxPlayers: 4, description: '' });
    expect(m.status).toBe(201);
    const matchId = m.body.id;

    const sug = await request(app).get(`/api/matches/${matchId}/suggested-players`).set(as(organizer));
    expect(sug.body.weights).toEqual({ location: 0.25, skill: 0.3, availability: 0.25, reliability: 0.2 });
    const s = sug.body.players.find((p: { userId: string }) => p.userId === invitee.user.id);
    expect(s).toMatchObject({ breakdown: { skill: 1 } });
    expect(s).toMatchObject({ breakdown: { location: 1, availability: 1 }, reliabilityTier: 'Excellent' }); // the fixture took effect
    expect((await request(app).get(`/api/matches/${matchId}/suggested-players`).set(as(invitee))).status).toBe(403);

    const inv = await request(app).post(`/api/matches/${matchId}/invitations`).set(as(organizer)).send({ userId: invitee.user.id });
    expect(inv.status).toBe(201);
    expect((await request(app).post(`/api/matches/${matchId}/invitations`).set(as(organizer)).send({ userId: invitee.user.id })).status).toBe(409);
    expect((await request(app).post(`/api/matches/${matchId}/invitations`).set(as(organizer)).send({ userId: owner.user.id })).status).toBe(409);

    const mine = await request(app).get('/api/matches/invitations/mine').set(as(invitee));
    expect(mine.body[0]).toMatchObject({ invitedBy: 'Omar Organizer', match: { id: matchId } });
    expect((await request(app).patch(`/api/matches/invitations/${mine.body[0].id}`).set(as(other)).send({ status: 'accepted' })).status).toBe(404);
    const acc = await request(app).patch(`/api/matches/invitations/${mine.body[0].id}`).set(as(invitee)).send({ status: 'accepted' });
    expect(acc.status).toBe(200);
    expect(acc.body.playersCount).toBe(2);
    expect((await request(app).patch(`/api/matches/invitations/${mine.body[0].id}`).set(as(invitee)).send({ status: 'declined' })).status).toBe(409);
  });
});

describe('rivals', () => {
  it('teams that played a close game become rivals and can challenge each other to a rematch', async () => {
    const capA = await register(uniqueUser({ role: 'team_captain', full_name: 'Ali Captain' }));
    const capB = await register(uniqueUser({ role: 'team_captain', full_name: 'Bilal Captain' }));
    const team = async (s: Session, name: string) =>
      (await request(app).post('/api/teams').set(as(s)).send({ name, sportId: 'sport_futsal', description: '' })).body.id as string;
    const a = await team(capA, 'Falcons');
    const b = await team(capB, 'Hawks');
    expect(a && b).toBeTruthy();
    // A confirmed past rematch, 3–2: one close game.
    const { rows } = await pool.query<{ slot_id: string }>(
      `INSERT INTO slots (court_id, slot_date, start_time, end_time, price, status) VALUES ($1, app_now()::date - 5, '18:00', '19:00', 3000, 'Booked') RETURNING slot_id`,
      [courtId],
    );
    await pool.query(
      `INSERT INTO team_challenges (challenger_team_id, challenged_team_id, proposed_by, proposed_slot_ids, chosen_slot_id, status, challenger_score, challenged_score, result_by_team_id, result_confirmed_at)
       VALUES ($1, $2, $3, ARRAY[$4]::bigint[], $4, 'played', 3, 2, $1, now())`,
      [a, b, capA.user.id, rows[0]!.slot_id],
    );
    const view = await request(app).get('/api/rivals').set(as(capA));
    expect(view.body.rivals[0]).toMatchObject({ rival: { name: 'Hawks' }, tier: 'casual', active: true, record: { wins: 1, losses: 0, played: 1, close: 1 } });

    expect((await request(app).post('/api/rivals/challenges').set(as(capB)).send({ teamId: a, rivalTeamId: b, slotIds: [slots[18]] })).status).toBe(403);
    const ch = await request(app).post('/api/rivals/challenges').set(as(capA)).send({ teamId: a, rivalTeamId: b, slotIds: [slots[18], slots[20]], message: 'Rematch?' });
    expect(ch.status).toBe(201);
    expect((await request(app).post('/api/rivals/challenges').set(as(capA)).send({ teamId: a, rivalTeamId: b, slotIds: [slots[18]] })).status).toBe(409);
    expect((await pool.query(`SELECT 1 FROM notifications WHERE user_id = $1 AND title = 'Rematch challenge received'`, [capB.user.id])).rowCount).toBe(1);

    expect((await request(app).patch(`/api/rivals/challenges/${ch.body.id}`).set(as(capA)).send({ action: 'accept', slotId: slots[18] })).status).toBe(403);
    expect((await request(app).patch(`/api/rivals/challenges/${ch.body.id}`).set(as(capB)).send({ action: 'accept', slotId: slots[16] })).status).toBe(400);
    expect((await request(app).patch(`/api/rivals/challenges/${ch.body.id}`).set(as(capB)).send({ action: 'accept', slotId: slots[18] })).status).toBe(200);
    expect((await request(app).patch(`/api/rivals/challenges/${ch.body.id}`).set(as(capB)).send({ action: 'result', myScore: 1, rivalScore: 0 })).status).toBe(422); // not played yet

    // Opting out hides the rivalry and stops challenges.
    await request(app).put('/api/rivals/opt-in').set(as(capB)).send({ optIn: false });
    expect((await request(app).get('/api/rivals').set(as(capA))).body.rivals).toEqual([]);
    const lb = await request(app).get('/api/rivals/leaderboard').set(as(capA));
    expect(lb.body.some((r: { teamA: { id: string } }) => [a, b].includes(r.teamA.id))).toBe(false);
  });

  it('a captain can block one rival: no rivalry, no challenges either way, until it is lifted', async () => {
    const capA = await register(uniqueUser({ role: 'team_captain', full_name: 'Adil Captain' }));
    const capB = await register(uniqueUser({ role: 'team_captain', full_name: 'Basit Captain' }));
    const team = async (s: Session, name: string) =>
      (await request(app).post('/api/teams').set(as(s)).send({ name, sportId: 'sport_futsal', description: '' })).body.id as string;
    const a = await team(capA, 'Kites');
    const b = await team(capB, 'Crows');
    const { rows } = await pool.query<{ slot_id: string }>(
      `INSERT INTO slots (court_id, slot_date, start_time, end_time, price, status) VALUES ($1, app_now()::date - 6, '18:00', '19:00', 3000, 'Booked') RETURNING slot_id`,
      [courtId],
    );
    await pool.query(
      `INSERT INTO team_challenges (challenger_team_id, challenged_team_id, proposed_by, proposed_slot_ids, chosen_slot_id, status, challenger_score, challenged_score, result_by_team_id, result_confirmed_at)
       VALUES ($1, $2, $3, ARRAY[$4]::bigint[], $4, 'played', 3, 2, $1, now())`,
      [a, b, capA.user.id, rows[0]!.slot_id],
    );
    const challenge = (s: Session, from: string, to: string) => request(app).post('/api/rivals/challenges').set(as(s)).send({ teamId: from, rivalTeamId: to, slotIds: [slots[20]] });
    const view = async (s: Session) => (await request(app).get('/api/rivals').set(as(s))).body;
    const pending = await challenge(capA, a, b);
    expect(pending.status).toBe(201);

    const block = (s: Session) => request(app).post('/api/rivals/blocks').set(as(s)).send({ teamId: b, rivalTeamId: a });
    expect((await block(capA)).status).toBe(403); // not that team's captain
    expect((await block(capB)).status).toBe(201);
    expect((await block(capB)).status).toBe(201); // again changes nothing

    const mine = await view(capB);
    expect(mine).toMatchObject({ rivals: [], blocked: [{ teamId: b, rival: { id: a, name: 'Kites' } }] });
    expect(mine.challenges.find((c: { id: string }) => c.id === pending.body.id).status).toBe('declined');
    expect(await view(capA)).toMatchObject({ rivals: [], blocked: [] }); // the other side isn't told
    const refused = await challenge(capA, a, b);
    expect(refused.status).toBe(409);
    expect(refused.body.message).toMatch(/isn’t taking challenges/);
    expect((await challenge(capB, b, a)).body.message).toMatch(/Unblock/);

    expect((await request(app).delete(`/api/rivals/blocks/${b}/${a}`).set(as(capA))).status).toBe(403);
    expect((await request(app).delete(`/api/rivals/blocks/${b}/${a}`).set(as(capB))).status).toBe(200);
    expect((await view(capB)).rivals).toHaveLength(1);
    expect((await challenge(capA, a, b)).status).toBe(201);
  });
});

// ------------------------------------------------------------------ with a (fake) AI service
describe('with the AI service', () => {
  let server: Server;
  let mode: 'ok' | 'down' = 'ok';
  const calls: string[] = [];

  beforeAll(async () => {
    server = createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        calls.push(req.url!);
        const groq = req.url!.startsWith('/openai/');
        if (groq ? req.headers.authorization !== 'Bearer test-groq-key' : req.headers['x-api-key'] !== 'test-key') return void res.writeHead(401).end();
        if (mode === 'down') return void res.writeHead(503).end();
        const json = (x: unknown) => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(x));
        const b = body ? JSON.parse(body) : {};
        if (req.url === '/chatbot/classify') {
          return json(/court/.test(b.message) ? { intent: 'pricing', confidence: 0.91, alternatives: [] } : { intent: 'teams', confidence: 0.3, alternatives: [{ intent: 'tournaments', confidence: 0.2 }] });
        }
        // A stand-in for Groq's chat API (the backend calls the language model itself now).
        if (req.url === '/openai/v1/chat/completions') {
          const last = b.messages.at(-1).content as string;
          if (/weather/.test(last)) return void res.writeHead(500).end();
          const name = /The user is (\w+)/.exec(b.messages[0].content)?.[1];
          return json({ choices: [{ message: { content: `LLM answer for ${name}` } }] });
        }
        if (req.url === '/predict/no-show') return json({ predictions: b.booking_ids.map((id: string) => ({ booking_id: id, probability: 0.42, reasons: ['booked at the last minute'] })) });
        json({});
      });
    });
    await new Promise<void>((r) => server.listen(0, r));
    (config as { AI_SERVICE_URL: string }).AI_SERVICE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    (config as { AI_API_KEY: string }).AI_API_KEY = 'test-key';
    Object.assign(config, { AI_PROVIDER: 'groq', GROQ_API_KEY: 'test-groq-key', GROQ_BASE_URL: `${config.AI_SERVICE_URL}/openai/v1` });
    resetAiClient();
    resetLlm();
  });
  afterAll(async () => {
    (config as { AI_SERVICE_URL: string }).AI_SERVICE_URL = '';
    Object.assign(config, { AI_PROVIDER: 'none', GROQ_API_KEY: '' });
    resetAiClient();
    resetLlm();
    await new Promise((r) => server.close(r));
  });

  it('confident questions get the scripted answer; unsure ones go to the LLM, then to "did you mean"', async () => {
    const s = await say(player, 'how much is a court');
    expect(s.body).toMatchObject({ intent: 'pricing', route: 'script' });
    const llm = await say(player, 'something odd');
    expect(llm.body.route).toBe('llm');
    expect(llm.body.messages[1].text).toBe('LLM answer for Zara');
    const clarify = await say(player, 'weather today');
    expect(clarify.body.route).toBe('clarify');
    expect(clarify.body.messages[1].actions.map((a: { label: string }) => a.label)).toEqual(['Teams', 'Tournaments', 'Talk to support']);
  });

  it('no-show scores come from the model and are cached on the booking', async () => {
    const b = await book(other, slots[20]!);
    await sleep(200);
    calls.length = 0;
    const r = await request(app).get('/api/ai/no-show').query({ booking_ids: b }).set(as(owner));
    expect(r.body[0]).toMatchObject({ probability: 0.42, level: 'Medium', source: 'model', reasons: ['booked at the last minute'] });
    expect(calls).not.toContain('/predict/no-show'); // scored right after booking, still fresh
  });

  it('when the service fails, the circuit opens and fallbacks answer', async () => {
    mode = 'down';
    for (let i = 0; i < 3; i++) await aiCall('/chatbot/classify', { message: 'x' });
    calls.length = 0;
    const r = await say(player, 'show my bookings');
    expect(r.body.route).toBe('script'); // keywords
    expect(calls).toEqual([]); // didn't even try
    mode = 'ok';
  });
});
