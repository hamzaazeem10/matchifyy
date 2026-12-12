// Team balancing (Phase 7): the optimiser (even splits, missing data, odd counts, determinism, exact vs greedy) and the
// organizer-only API (suggestion, hand-arranged evaluation, membership changes). Local test database only.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { balanceTeams, pairKey, rate, type BalancePlayer } from '../src/ai/teamBalance.js';
import { app, pool, register, request, uniqueUser } from './helpers.js';

type Session = Awaited<ReturnType<typeof register>>;
const as = (s: Session) => ({ Authorization: `Bearer ${s.token}` });
const tag = randomUUID().slice(0, 6);
let groundId = '';

afterAll(async () => {
  await new Promise((r) => setTimeout(r, 300));
  try {
    if (groundId) await pool.query('UPDATE grounds SET is_active = false WHERE ground_id = $1', [groundId]);
    // This file's matches would otherwise appear in other files' match lists.
    await pool.query(`UPDATE matches SET match_status = 'Cancelled' WHERE title LIKE $1`, [`Teams ${tag} %`]);
  } finally {
    await pool.end();
  }
});

const P = (id: number, level: string | null, reviews = 0, avg: number | null = null): BalancePlayer => ({ userId: String(id), name: `P${id}`, skillLevel: level, reviews, averageRating: avg });
const ids = (t: { players: { userId: string }[] }) => t.players.map((p) => p.userId).sort();

describe('optimiser', () => {
  it('equal levels split evenly', () => {
    const b = balanceTeams([1, 2, 3, 4].map((i) => P(i, 'Intermediate')));
    expect(b).toMatchObject({ difference: 0, sizes: [2, 2], verdict: 'Very even', method: 'exhaustive search', evenness: 100 });
  });

  it('unequal levels: the two experts end up on different teams', () => {
    const b = balanceTeams([P(1, 'Expert'), P(2, 'Expert'), P(3, 'Beginner'), P(4, 'Beginner'), P(5, 'Beginner'), P(6, 'Beginner')]);
    expect(b.difference).toBe(0);
    for (const t of b.teams) expect(t.players.filter((p) => p.skillLevel === 'Expert')).toHaveLength(1);
  });

  it('missing levels count as the group’s middle level, are flagged, and are split between the teams', () => {
    const rated = rate([P(1, 'Beginner'), P(2, 'Advanced'), P(3, 'Advanced'), P(4, null)]);
    expect(rated.find((p) => p.userId === '4')).toMatchObject({ strength: 3, unknown: true });
    const b = balanceTeams([P(1, 'Intermediate'), P(2, 'Intermediate'), P(3, null), P(4, null)]);
    expect(b.teams.map((t) => t.unknownPlayers)).toEqual([1, 1]);
    expect(b.explanation.some((e) => /no level for this sport/.test(e))).toBe(true);
    expect(rate([P(1, null), P(2, null)]).every((p) => p.strength === 2)).toBe(true); // nobody known: neutral 2
  });

  it('peer ratings count only with 3+ reviews, and only a little', () => {
    const [few, many, poor] = rate([P(1, 'Intermediate', 2, 5), P(2, 'Intermediate', 5, 5), P(3, 'Intermediate', 5, 1)]);
    expect(few!.strength).toBe(2); // new player or few reviews: level only
    expect(many!.strength).toBe(2.5);
    expect(poor!.strength).toBe(1.5);
    expect(many!.basis).toMatch(/5\.0★ from 5 player reviews/);
  });

  it('odd counts: one team gets the extra player, as evenly as possible', () => {
    const b = balanceTeams([P(1, 'Advanced'), P(2, 'Intermediate'), P(3, 'Intermediate'), P(4, 'Beginner'), P(5, 'Beginner')]);
    expect(b.sizes).toEqual([3, 2]);
    expect(b.explanation.some((e) => /extra player/.test(e))).toBe(true);
  });

  it('same players in any order give the same teams', () => {
    const list = [P(7, 'Expert'), P(2, 'Beginner'), P(9, 'Advanced'), P(4, null), P(5, 'Intermediate'), P(1, 'Advanced', 4, 4.5)];
    const a = balanceTeams(list);
    const b = balanceTeams([...list].reverse());
    expect(a.teams.map(ids)).toEqual(b.teams.map(ids));
  });

  it('finds the true optimum (checked against every possible split)', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    const levels = ['Beginner', 'Intermediate', 'Advanced', 'Expert', null];
    for (let trial = 0; trial < 20; trial++) {
      const players = Array.from({ length: 2 + Math.floor(rnd() * 9) }, (_, i) => P(i + 1, levels[Math.floor(rnd() * levels.length)]!));
      const rated = rate(players);
      let best = Infinity;
      const half = Math.ceil(rated.length / 2);
      for (let m = 0; m < 1 << rated.length; m++) {
        const a = rated.filter((_, i) => m & (1 << i));
        if (a.length !== half) continue;
        const sa = a.reduce((s, p) => s + p.strength, 0);
        const sb = rated.reduce((s, p) => s + p.strength, 0) - sa;
        best = Math.min(best, Math.abs(sa - sb));
      }
      expect(balanceTeams(players).difference).toBeCloseTo(best, 6);
    }
  });

  it('22 players: exact and fast; more players: greedy with swaps, still even', () => {
    const levels = ['Beginner', 'Intermediate', 'Advanced', 'Expert'];
    const t0 = Date.now();
    const b22 = balanceTeams(Array.from({ length: 22 }, (_, i) => P(i + 1, levels[i % 4]!)));
    expect(Date.now() - t0).toBeLessThan(5000);
    expect(b22).toMatchObject({ method: 'exhaustive search', sizes: [11, 11] });
    const b30 = balanceTeams(Array.from({ length: 30 }, (_, i) => P(i + 1, levels[(i * 7) % 4]!)));
    expect(b30).toMatchObject({ method: 'greedy with swaps', sizes: [15, 15] });
    expect(b30.difference).toBeLessThanOrEqual(1);
  });

  it('keeps earlier team-mates apart when that costs no balance, but never trades balance for it', () => {
    const four = [1, 2, 3, 4].map((i) => P(i, 'Intermediate'));
    const apart = balanceTeams(four, new Map([[pairKey('1', '2'), 2]]));
    const sideOf = (b: typeof apart, id: string) => b.teams.findIndex((t) => t.players.some((p) => p.userId === id));
    expect(sideOf(apart, '1')).not.toBe(sideOf(apart, '2'));
    expect(apart).toMatchObject({ difference: 0, repeatedPairs: 0 });
    expect(apart.explanation.some((e) => /No one is on the same team as an earlier team-mate/.test(e))).toBe(true);
    // 1 and 2 are the two experts: splitting them is needed anyway; 3 and 4 (beginners) must then be apart too.
    const mixed = balanceTeams([P(1, 'Expert'), P(2, 'Beginner'), P(3, 'Expert'), P(4, 'Beginner')], new Map([[pairKey('1', '2'), 5]]));
    expect(mixed.difference).toBe(0);
    expect(mixed.repeatedPairs).toBe(0);
    const forced = balanceTeams([P(1, 'Expert'), P(2, 'Beginner'), P(3, 'Expert'), P(4, 'Beginner')], new Map([[pairKey('1', '2'), 1], [pairKey('3', '4'), 1]]));
    expect(forced.difference).toBe(0); // balance first: both even splits repeat a pair, so one stays
  });

  it('refuses fewer than 2 players', () => {
    expect(() => balanceTeams([P(1, 'Expert')])).toThrow();
  });
});

describe('API', () => {
  let owner: Session, admin: Session, organizer: Session, stranger: Session;
  let courtId = '';
  let hour = 8;
  const players: Session[] = [];

  async function newMatch(levels: (string | null)[]) {
    const day = (await pool.query<{ d: string }>(`SELECT to_char(app_now()::date + 4, 'YYYY-MM-DD') AS d`)).rows[0]!.d;
    const s = await request(app).post('/api/slots').set(as(owner)).send({ court_id: courtId, date: day, start_time: `${String(hour).padStart(2, '0')}:00`, end_time: `${String(hour).padStart(2, '0')}:45`, price: 2000 });
    hour++;
    const b = await request(app).post('/api/bookings').set(as(organizer)).send({ slot_id: s.body.id, payment_method: 'cash', idempotency_key: randomUUID() });
    const m = await request(app).post('/api/matches').set(as(organizer)).send({ bookingId: b.body.booking.id, title: `Teams ${tag} ${hour}`, skillLevel: 'Intermediate', maxPlayers: 12, description: '' });
    expect(m.status, JSON.stringify(m.body)).toBe(201);
    const futsal = (await pool.query<{ sport_id: number }>(`SELECT sport_id FROM sports WHERE sport_name = 'Futsal'`)).rows[0]!.sport_id;
    for (const level of levels) {
      const p = await register(uniqueUser({ full_name: `Tb ${tag}` }));
      players.push(p);
      if (level) await pool.query('INSERT INTO player_sports (user_id, sport_id, skill_level) VALUES ($1, $2, $3)', [p.user.id, futsal, level]);
      await pool.query(`INSERT INTO match_players (match_id, user_id, is_captain, player_status) VALUES ($1, $2, false, 'Active')`, [m.body.id, p.user.id]);
    }
    return String(m.body.id);
  }
  const suggest = (id: string, s: Session = organizer) => request(app).get(`/api/matches/${id}/teams/suggestion`).set(as(s));
  const evaluate = (id: string, teamA: string[], teamB: string[], s: Session = organizer) => request(app).post(`/api/matches/${id}/teams/evaluate`).set(as(s)).send({ teamA, teamB });

  beforeAll(async () => {
    [owner, admin, organizer, stranger] = await Promise.all([register(uniqueUser({ role: 'ground_owner' })), register(uniqueUser()), register(uniqueUser()), register(uniqueUser())]);
    await pool.query(`INSERT INTO user_roles (user_id, role_id) SELECT $1, role_id FROM roles WHERE role_name = 'Admin'`, [admin.user.id]);
    const g = await request(app).post('/api/grounds').set(as(owner)).send({ name: `Teams Arena ${tag}`, description: '', address: 'Road', city: `Block ${tag}, Teamabad`, phone: '051 1112222', email: 't@t.pk', sportIds: ['sport_futsal'], status: 'active' });
    groundId = g.body.id;
    expect((await request(app).patch(`/api/admin/facilities/${groundId}/review`).set(as(admin)).send({ decision: 'approved' })).status).toBe(200);
    courtId = (await request(app).post('/api/courts').set(as(owner)).send({ facilityId: groundId, name: 'A', sportId: 'sport_futsal', courtType: 'Turf', isIndoor: 'indoor', capacity: '12', pricePerHour: '2000', description: '', status: 'active' })).body.id;
  });

  it('the organizer (or an admin) gets an even split of everyone in; others are refused', async () => {
    const id = await newMatch(['Expert', 'Beginner', 'Beginner', 'Advanced', null]);
    const r = await suggest(id);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.players).toBe(6); // the organizer plays too
    expect(r.body.balance.sizes).toEqual([3, 3]);
    expect((await suggest(id, admin)).status).toBe(200);
    expect((await suggest(id, players[0]!)).status).toBe(403);
    expect((await suggest(id, stranger)).status).toBe(403);
    expect((await request(app).get(`/api/matches/${id}/teams/suggestion`)).status).toBe(401);
    const keys = Object.keys(r.body.balance.teams[0].players[0]).sort();
    expect(keys).toEqual(['averageRating', 'basis', 'name', 'reviews', 'skillLevel', 'strength', 'unknown', 'userId'].sort());
    expect(JSON.stringify(r.body)).not.toMatch(/@|phone/);
  });

  it('evaluates a hand-made swap, and refuses arrangements that don’t match who is in', async () => {
    const id = await newMatch(['Expert', 'Beginner', 'Intermediate']);
    const { balance } = (await suggest(id)).body;
    const a: string[] = balance.teams[0].players.map((p: { userId: string }) => p.userId);
    const b: string[] = balance.teams[1].players.map((p: { userId: string }) => p.userId);
    const swapped = await evaluate(id, [b[0]!, ...a.slice(1)], [a[0]!, ...b.slice(1)]);
    expect(swapped.status).toBe(200);
    expect(swapped.body.balance.method).toBe('arranged by the organizer');
    expect(swapped.body.balance.difference).toBeGreaterThanOrEqual(balance.difference); // the optimum can't be beaten
    expect((await evaluate(id, [a[0]!, a[0]!], b)).status).toBe(400); // duplicate
    expect((await evaluate(id, a, [...b, stranger.user.id])).status).toBe(409); // not in the match
    expect((await evaluate(id, a.slice(1), b)).status).toBe(409); // someone left out
    expect((await evaluate(id, [...a, ...b.slice(1)], [b[0]!])).status).toBe(400); // sizes 3 apart
    expect((await evaluate(id, a, b, players[players.length - 1]!)).status).toBe(403);
  });

  it('a player joining after the teams were made makes the old arrangement invalid', async () => {
    const id = await newMatch(['Intermediate', 'Intermediate', 'Advanced']);
    const { balance } = (await suggest(id)).body;
    const late = await register(uniqueUser());
    await pool.query(`INSERT INTO match_players (match_id, user_id, is_captain, player_status) VALUES ($1, $2, false, 'Active')`, [id, late.user.id]);
    const r = await evaluate(id, balance.teams[0].players.map((p: { userId: string }) => p.userId), balance.teams[1].players.map((p: { userId: string }) => p.userId));
    expect(r.status).toBe(409);
    expect(r.body.message).toMatch(/Generate the teams again/);
    expect((await suggest(id)).body.players).toBe(5);
  });

  it('needs at least 2 players, and only before the match', async () => {
    const solo = await newMatch([]);
    expect((await suggest(solo)).status).toBe(409);
    const id = await newMatch(['Beginner']);
    expect((await request(app).patch(`/api/matches/${id}/cancel`).set(as(organizer)).send({})).status).toBe(200);
    expect((await suggest(id)).status).toBe(409);
  });

  const save = (id: string, teamA: string[], teamB: string[], s: Session = organizer) => request(app).put(`/api/matches/${id}/teams`).set(as(s)).send({ teamA, teamB });
  const teamsOf = (id: string, s: Session = organizer) => request(app).get(`/api/matches/${id}/teams`).set(as(s));
  const split = (b: { teams: { players: { userId: string }[] }[] }) => [b.teams[0]!.players.map((p) => p.userId), b.teams[1]!.players.map((p) => p.userId)] as const;

  it('the organizer saves after confirming; everyone in the match sees the teams and each player is told theirs', async () => {
    const id = await newMatch(['Expert', 'Beginner', 'Advanced']);
    const [a, b] = split((await suggest(id)).body.balance);
    const member = players[players.length - 1]!;
    expect((await save(id, a, b, member)).status).toBe(403);
    expect((await teamsOf(id, member)).body).toMatchObject({ savedAt: null, teams: null });
    const r = await save(id, a, b);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.teams.map((t: { players: unknown[] }) => t.players.length).sort()).toEqual([2, 2]);
    const seen = await teamsOf(id, member);
    expect(seen.status).toBe(200);
    expect(seen.body).toMatchObject({ outOfDate: false, unassigned: [] });
    expect(JSON.stringify(seen.body)).not.toMatch(/@|phone|strength/);
    expect((await teamsOf(id, stranger)).status).toBe(403);
    const told = await pool.query(`SELECT 1 FROM notifications WHERE user_id = $1 AND title = 'Teams are set' AND related_match_id = $2`, [member.user.id, id]);
    expect(told.rowCount).toBe(1);
    // Saving again replaces the teams (here: swapped sides).
    expect((await save(id, b, a)).status).toBe(200);
    const after = (await teamsOf(id)).body;
    expect(after.teams[0].players.map((p: { userId: string }) => p.userId).sort()).toEqual([...b].sort());
  });

  it('a stale arrangement can’t be saved; a player joining or rejoining afterwards is listed as not on a team', async () => {
    const id = await newMatch(['Intermediate', 'Intermediate', 'Advanced']);
    const [a, b] = split((await suggest(id)).body.balance);
    expect((await save(id, a, b)).status).toBe(200);
    const late = await register(uniqueUser({ full_name: `Late ${tag}` }));
    await pool.query(`INSERT INTO match_players (match_id, user_id, is_captain, player_status) VALUES ($1, $2, false, 'Active')`, [id, late.user.id]);
    expect((await save(id, a, b)).status).toBe(409); // the players changed
    // Someone who was on a team leaves and rejoins later: the old team doesn't silently come back.
    const back = a.find((u) => u !== organizer.user.id)!;
    await pool.query(`UPDATE match_players SET player_status = 'Left' WHERE match_id = $1 AND user_id = $2`, [id, back]);
    await new Promise((r) => setTimeout(r, 20));
    await pool.query(`UPDATE match_players SET player_status = 'Active', joined_at = CURRENT_TIMESTAMP WHERE match_id = $1 AND user_id = $2`, [id, back]);
    const t = (await teamsOf(id)).body;
    expect(t.outOfDate).toBe(true);
    expect(t.unassigned.map((p: { userId: string }) => p.userId).sort()).toEqual([late.user.id, back].sort());
  });

  it('two saves at the same moment: one arrangement wins whole, never a mix', async () => {
    const id = await newMatch(['Expert', 'Beginner', 'Advanced', 'Intermediate', 'Beginner']);
    const [a, b] = split((await suggest(id)).body.balance);
    const results = await Promise.all([save(id, a, b), save(id, b, a)]);
    expect(results.every((r) => r.status === 200)).toBe(true);
    const { rows } = await pool.query<{ side: number; n: number }>(`SELECT team_side AS side, count(*)::int AS n FROM match_players WHERE match_id = $1 AND player_status = 'Active' GROUP BY 1 ORDER BY 1`, [id]);
    expect(rows.map((r) => r.n).sort()).toEqual([3, 3]);
    const t = (await teamsOf(id)).body.teams.map((x: { players: { userId: string }[] }) => x.players.map((p) => p.userId).sort());
    expect([JSON.stringify([[...a].sort(), [...b].sort()]), JSON.stringify([[...b].sort(), [...a].sort()])]).toContain(JSON.stringify(t));
  });

  it('saved teams are remembered: the next match keeps earlier team-mates apart when it can', async () => {
    const id1 = await newMatch(['Intermediate', 'Intermediate', 'Intermediate']); // organizer + 3, all equal
    const four = (await suggest(id1)).body.balance;
    const [a, b] = split(four);
    expect((await save(id1, a, b)).status).toBe(200);
    // The same four in a new match: they must be mixed so no earlier pair is together again.
    const ids = [...a, ...b].filter((u) => u !== organizer.user.id);
    const id2 = await newMatch([]);
    for (const u of ids) await pool.query(`INSERT INTO match_players (match_id, user_id, is_captain, player_status) VALUES ($1, $2, false, 'Active')`, [id2, u]);
    const next = (await suggest(id2)).body.balance;
    expect(next.repeatedPairs).toBe(0);
    expect(next.explanation.some((e: string) => /earlier team-mate/.test(e))).toBe(true);
  });

  it('cannot save once the match is cancelled', async () => {
    const id = await newMatch(['Beginner', 'Advanced']);
    const [a, b] = split((await suggest(id)).body.balance);
    await request(app).patch(`/api/matches/${id}/cancel`).set(as(organizer)).send({});
    expect((await save(id, a, b)).status).toBe(409);
  });

  it('the same match gives the same teams every time', async () => {
    const id = await newMatch(['Expert', 'Advanced', 'Beginner', null, 'Intermediate']);
    const first = (await suggest(id)).body.balance;
    const again = (await suggest(id)).body.balance;
    expect(again.teams.map(ids)).toEqual(first.teams.map(ids));
  });
});
