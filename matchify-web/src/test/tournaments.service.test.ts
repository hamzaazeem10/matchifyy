import { describe, expect, it } from 'vitest';
import { tournamentService } from '@/services/tournamentService';
import { teamService } from '@/services/teamService';
import { authService } from '@/services/authService';
import { courtService } from '@/services/courtService';
import { groundService } from '@/services/groundService';
import { notificationService } from '@/services/notificationService';
import { DEMO_ACCOUNTS } from '@/data/demoAccounts';
import { MIN_TOURNAMENT_TEAMS } from '@/types';
import { addDaysISO, todayISO } from '@/utils/slotTime';
import type { AuthUser, TournamentDetail } from '@/types';

const owner = DEMO_ACCOUNTS.ground_owner;
const captain = DEMO_ACCOUNTS.team_captain; // captains Margalla Strikers FC (futsal, team_001), already in Islamabad Futsal Cup
const player = DEMO_ACCOUNTS.player;

let n = 0;
async function newCaptain(sportId = 'sport_futsal'): Promise<{ user: AuthUser; teamId: string }> {
  const user = (await authService.register({ full_name: `Captain ${++n}`, email: `tour.test.${++n}@example.com`, phone: '0300 1234567', password: 'Matchify2026!', role: 'team_captain' })).user;
  const team = await teamService.create(user, { name: `Tour Test FC ${++n}`, sportId });
  return { user, teamId: team.id };
}

const futsalFacility = () => {
  const courts = courtService.getSnapshot().filter((c) => c.sport_id === 'sport_futsal' && c.status === 'active');
  return groundService.getSnapshot().find((g) => g.status === 'active' && courts.some((c) => c.ground_id === g.id)) as { id: string; name: string };
};
const newTournament = (maxTeams = 8, name = `Test Cup ${++n}`) =>
  tournamentService.create(owner, { facilityId: futsalFacility().id, sportId: 'sport_futsal', name, startDate: addDaysISO(todayISO(), 5), endDate: addDaysISO(todayISO(), 7), maxTeams });
const all = async (query: Parameters<typeof tournamentService.list>[0] = {}, viewer: AuthUser = player) => (await tournamentService.list({ pageSize: 100, ...query }, viewer)).data;
const latest = async (role: 'ground_owner' | 'team_captain') => (await notificationService.getAll(role))[0];
/** Notifications are stored per role, and every captain account in these tests shares one store, so look for it rather than assuming it is newest. */
const captainGot = async (title: string) => (await notificationService.getAll('team_captain')).filter((x) => x.title === title && x.category === 'tournament');

/** A new futsal tournament with four teams registered (the demo captain's among them if asked). */
async function fourTeamTournament(includeDemoCaptain = false) {
  const t = await newTournament(8);
  const entrants = await Promise.all([newCaptain(), newCaptain(), newCaptain(), ...(includeDemoCaptain ? [] : [newCaptain()])]);
  if (includeDemoCaptain) await tournamentService.registerTeam(captain, t.id, 'team_001');
  for (const e of entrants) await tournamentService.registerTeam(e.user, t.id, e.teamId);
  return { t, entrants };
}

/** Plays every game; if `favour` is a team id, that team wins whenever it plays. */
async function playAll(id: string, favour?: string): Promise<TournamentDetail> {
  let d = await tournamentService.getById(id, owner);
  for (;;) {
    const next = d.rounds?.flatMap((r) => r.matches).find((m) => m.state === 'ready');
    if (!next) return d;
    const bWins = next.b?.teamId === favour;
    d = await tournamentService.recordResult(owner, id, next.id, bWins ? 1 : 2, bWins ? 2 : 1);
  }
}

describe('seeded tournaments', () => {
  it('cover every state, each hosted by a facility that offers the sport', async () => {
    const list = await all();
    expect(list).toHaveLength(5);
    expect(list.filter((t) => t.status === 'registration')).toHaveLength(2);
    expect(list.filter((t) => t.status === 'in_progress')).toHaveLength(1);
    const done = list.filter((t) => t.status === 'completed');
    expect(done).toHaveLength(2);
    expect(done.every((t) => t.championName)).toBe(true);

    const courts = courtService.getSnapshot();
    expect(list.every((t) => courts.some((c) => c.ground_id === t.facilityId && c.sport_id === t.sportId && c.status === 'active'))).toBe(true);
    expect(list.every((t) => t.teamsCount <= t.maxTeams)).toBe(true);
  });

  it('has open registration for one and a closed, un-drawn bracket for another', async () => {
    const [open, closed] = [(await all({ search: 'Islamabad Futsal Cup' }))[0], (await all({ search: 'G-11 Futsal Open' }))[0]];
    expect(open).toMatchObject({ status: 'registration', registrationOpen: true });
    expect(closed).toMatchObject({ status: 'registration', registrationOpen: false });
  });

  it('draws the in-progress bracket correctly: semi-finals played, the final ready', async () => {
    const t = await tournamentService.getById((await all({ status: 'in_progress' }))[0].id, player);
    expect(t.rounds?.map((r) => r.name)).toEqual(['Semi-final', 'Final']);
    expect(t.rounds?.[0].matches.every((m) => m.state === 'completed' && m.scoreA !== undefined)).toBe(true);
    expect(t.rounds?.[1].matches[0]).toMatchObject({ state: 'ready', round: 2 });
    expect(t.champion).toBeUndefined();
  });

  it('gives a five-team tournament byes in its bracket and a champion', async () => {
    const t = await tournamentService.getById((await all({ search: 'Winter Futsal Shield' }))[0].id, player);
    expect(t.teams).toHaveLength(5);
    expect(t.rounds?.map((r) => r.name)).toEqual(['Quarter-final', 'Semi-final', 'Final']);
    expect(t.rounds?.[0].matches.filter((m) => m.bye)).toHaveLength(3);
    expect(t.champion?.teamName).toBe(t.championName);
    expect(t.rounds?.flatMap((r) => r.matches).every((m) => m.state === 'completed')).toBe(true);
  });
});

describe('browsing', () => {
  it('filters by sport, status and search, ordering live tournaments first', async () => {
    expect((await all({ sportId: 'sport_cricket' })).every((t) => t.sportId === 'sport_cricket')).toBe(true);
    expect((await all({ status: 'completed' })).every((t) => t.status === 'completed')).toBe(true);
    expect((await all({ search: 'cricket cup' })).map((t) => t.name)).toEqual(['Margalla Cricket Cup']);
    const margalla = await all({ search: 'margalla' }); // search also matches the host facility's name
    expect(margalla.map((t) => t.name)).toContain('Margalla Cricket Cup');
    expect(margalla.every((t) => /margalla/i.test(`${t.name} ${t.facilityName} ${t.area}`))).toBe(true);
    expect(await all({ search: 'zzz-nothing' })).toEqual([]);
    const statuses = (await all()).map((t) => t.status);
    expect(statuses[0]).toBe('in_progress');
    expect(statuses.slice(-2)).toEqual(['completed', 'completed']);
  });

  it('paginates and reports unknown tournaments as not found', async () => {
    const p1 = await tournamentService.list({ pageSize: 2, page: 1 }, player);
    const p2 = await tournamentService.list({ pageSize: 2, page: 2 }, player);
    expect(p1.data).toHaveLength(2);
    expect(p2.data[0].id).not.toBe(p1.data[0].id);
    await expect(tournamentService.getById('nope', player)).rejects.toMatchObject({ statusCode: 404 });
  });

  it('shows each person how they relate: organizer, registered captain, or neither', async () => {
    const cup = { search: 'Islamabad Futsal Cup' };
    expect((await all(cup, owner))[0].relation).toBe('organizer');
    expect((await all(cup, captain))[0].relation).toBe('registered');
    expect((await all(cup, player))[0].relation).toBe('none');
  });
});

describe('creating a tournament', () => {
  it('lets an owner create one at their own facility, open for registration', async () => {
    const t = await newTournament(8, 'Brand New Cup');
    expect(t).toMatchObject({ name: 'Brand New Cup', status: 'registration', registrationOpen: true, teamsCount: 0, maxTeams: 8, isOrganizer: true, relation: 'organizer', rounds: null });
    expect((await all({ search: 'Brand New Cup' })).map((x) => x.id)).toContain(t.id);
    expect(t.generate).toEqual({ allowed: false, reason: `You need at least ${MIN_TOURNAMENT_TEAMS} teams to start (0 registered).` });
  });

  it('is for owners only, at their own facility, for a sport it offers', async () => {
    const input = { facilityId: futsalFacility().id, sportId: 'sport_futsal', name: 'Valid Name', startDate: addDaysISO(todayISO(), 5), endDate: addDaysISO(todayISO(), 6), maxTeams: 8 };
    await expect(tournamentService.create(captain, input)).rejects.toMatchObject({ statusCode: 403 });
    await expect(tournamentService.create(player, input)).rejects.toMatchObject({ statusCode: 403 });
    await expect(tournamentService.create(owner, { ...input, facilityId: 'nope' })).rejects.toMatchObject({ statusCode: 403 });

    const courts = courtService.getSnapshot();
    const lacking = groundService.getSnapshot().find((g) => g.status === 'active' && !courts.some((c) => c.ground_id === g.id && c.sport_id === 'sport_cricket' && c.status === 'active'));
    if (lacking) await expect(tournamentService.create(owner, { ...input, facilityId: lacking.id, sportId: 'sport_cricket' })).rejects.toMatchObject({ statusCode: 422, message: expect.stringMatching(/no active Cricket court/) });
  });

  it('validates the name, dates and size', async () => {
    const input = { facilityId: futsalFacility().id, sportId: 'sport_futsal', name: 'Valid Name', startDate: addDaysISO(todayISO(), 5), endDate: addDaysISO(todayISO(), 6), maxTeams: 8 };
    await expect(tournamentService.create(owner, { ...input, name: 'ab' })).rejects.toMatchObject({ statusCode: 422 });
    await expect(tournamentService.create(owner, { ...input, name: '  islamabad   FUTSAL cup ' })).rejects.toMatchObject({ statusCode: 409 });
    await expect(tournamentService.create(owner, { ...input, startDate: '' })).rejects.toMatchObject({ statusCode: 422 });
    await expect(tournamentService.create(owner, { ...input, startDate: addDaysISO(todayISO(), -1) })).rejects.toMatchObject({ statusCode: 422, message: expect.stringMatching(/past/) });
    await expect(tournamentService.create(owner, { ...input, endDate: addDaysISO(todayISO(), 4) })).rejects.toMatchObject({ statusCode: 422, message: expect.stringMatching(/on or after/) });
    await expect(tournamentService.create(owner, { ...input, maxTeams: 6 })).rejects.toMatchObject({ statusCode: 422 });
  });
});

describe('registering a team', () => {
  it('lets a captain register a team of the right sport, and tells the owner', async () => {
    const t = await newTournament();
    const { user, teamId } = await newCaptain();
    const before = await tournamentService.getById(t.id, user);
    expect(before.registration).toMatchObject({ allowed: true, eligibleTeams: [{ id: teamId }], myRegisteredTeams: [] });

    const after = await tournamentService.registerTeam(user, t.id, teamId);
    expect(after).toMatchObject({ teamsCount: 1, relation: 'registered' });
    expect(after.teams[0]).toMatchObject({ teamId, seed: 1 });
    expect(after.registration).toMatchObject({ allowed: false, reason: 'Your team is already registered.', myRegisteredTeams: [{ id: teamId }] });
    expect(await latest('ground_owner')).toMatchObject({ category: 'tournament', title: 'Team registered' });
  });

  it('explains why not, in each case', async () => {
    const t = await newTournament();
    const cricket = await newCaptain('sport_cricket');
    const view = await tournamentService.getById(t.id, cricket.user);
    expect(view.registration.reason).toMatch(/don’t captain a Futsal team/);
    expect((await tournamentService.getById(t.id, player)).registration.reason).toBe('Only team captains can register a team.');
    expect((await tournamentService.getById(t.id, owner)).registration.allowed).toBe(false);
  });

  it('blocks the wrong sport, someone else’s team, duplicates, and a tournament that is full', async () => {
    const t = await newTournament(4);
    const cricket = await newCaptain('sport_cricket');
    await expect(tournamentService.registerTeam(cricket.user, t.id, cricket.teamId)).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/for Futsal teams/) });

    const a = await newCaptain();
    await expect(tournamentService.registerTeam(player, t.id, a.teamId)).rejects.toMatchObject({ statusCode: 403 });
    await expect(tournamentService.registerTeam((await newCaptain()).user, t.id, a.teamId)).rejects.toMatchObject({ statusCode: 403, message: expect.stringMatching(/team you captain/) });
    await tournamentService.registerTeam(a.user, t.id, a.teamId);
    await expect(tournamentService.registerTeam(a.user, t.id, a.teamId)).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/already registered/) });

    for (let i = 0; i < 3; i++) {
      const e = await newCaptain();
      await tournamentService.registerTeam(e.user, t.id, e.teamId);
    }
    const late = await newCaptain();
    await expect(tournamentService.registerTeam(late.user, t.id, late.teamId)).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/full/) });
    expect((await tournamentService.getById(t.id, late.user)).registration.reason).toBe('This tournament is full.');
  });

  it('is closed once the start date has passed, even without a bracket', async () => {
    const closed = (await all({ search: 'G-11 Futsal Open' }))[0];
    const { user, teamId } = await newCaptain();
    await expect(tournamentService.registerTeam(user, closed.id, teamId)).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/Registration has closed/) });
  });

  it('lets only the captain withdraw, and only before the bracket is set', async () => {
    const t = await newTournament();
    const a = await newCaptain();
    await tournamentService.registerTeam(a.user, t.id, a.teamId);
    await expect(tournamentService.withdrawTeam((await newCaptain()).user, t.id, a.teamId)).rejects.toMatchObject({ statusCode: 403 });
    await expect(tournamentService.withdrawTeam(a.user, t.id, a.teamId)).resolves.toMatchObject({ teamsCount: 0 });
    await expect(tournamentService.withdrawTeam(a.user, t.id, a.teamId)).rejects.toMatchObject({ statusCode: 404 });
    expect(await latest('ground_owner')).toMatchObject({ title: 'Team withdrew' });
  });
});

describe('drawing the bracket', () => {
  it('needs the owner and at least four teams, then seeds teams in the order they registered', async () => {
    const t = await newTournament();
    const { user, teamId } = await newCaptain();
    await tournamentService.registerTeam(user, t.id, teamId);
    await expect(tournamentService.generateBracket(owner, t.id)).rejects.toMatchObject({ statusCode: 422, message: expect.stringMatching(/at least 4 teams to start \(1 registered\)/) });
    await expect(tournamentService.generateBracket(user, t.id)).rejects.toMatchObject({ statusCode: 403 });

    const { t: full, entrants } = await fourTeamTournament();
    expect((await tournamentService.getById(full.id, owner)).generate).toEqual({ allowed: true });
    const drawn = await tournamentService.generateBracket(owner, full.id);
    expect(drawn).toMatchObject({ status: 'in_progress', registrationOpen: false });
    expect(drawn.rounds?.map((r) => r.name)).toEqual(['Semi-final', 'Final']);
    expect(drawn.rounds?.[0].matches[0].a).toMatchObject({ teamId: entrants[0].teamId, seed: 1 });
    expect(drawn.generate.reason).toMatch(/already been generated/);
    await expect(tournamentService.generateBracket(owner, full.id)).rejects.toMatchObject({ statusCode: 409 });
  });

  it('locks registration, and tells every captain the bracket is ready', async () => {
    const { t } = await fourTeamTournament(true);
    await tournamentService.generateBracket(owner, t.id);
    expect((await captainGot('Bracket published')).length).toBeGreaterThan(0);

    const late = await newCaptain();
    await expect(tournamentService.registerTeam(late.user, t.id, late.teamId)).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/fixtures have been drawn/) });
    await expect(tournamentService.withdrawTeam(captain, t.id, 'team_001')).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/can’t withdraw/) });
  });

  it('draws the seeded closed tournament, which has four teams but no bracket yet', async () => {
    const closed = (await all({ search: 'G-11 Futsal Open' }))[0];
    const before = await tournamentService.getById(closed.id, owner);
    expect(before).toMatchObject({ rounds: null, generate: { allowed: true } });
    const after = await tournamentService.generateBracket(owner, closed.id);
    expect(after.status).toBe('in_progress');
    expect(after.rounds?.flatMap((r) => r.matches)).toHaveLength(3);
  });
});

describe('entering results', () => {
  it('lets only the owner record a score, once the bracket exists', async () => {
    const t = await newTournament();
    await expect(tournamentService.recordResult(owner, t.id, 'r1-m0', 1, 0)).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/hasn’t been generated/) });
    const { t: full } = await fourTeamTournament();
    await tournamentService.generateBracket(owner, full.id);
    await expect(tournamentService.recordResult(captain, full.id, 'r1-m0', 1, 0)).rejects.toMatchObject({ statusCode: 403 });
    await expect(tournamentService.recordResult(owner, full.id, 'nope', 1, 0)).rejects.toMatchObject({ statusCode: 404 });
  });

  it('rejects a draw, bad scores, a game that isn’t ready, and a second result', async () => {
    const { t } = await fourTeamTournament();
    await tournamentService.generateBracket(owner, t.id);
    await expect(tournamentService.recordResult(owner, t.id, 'r1-m0', 2, 2)).rejects.toMatchObject({ statusCode: 422, message: expect.stringMatching(/needs a winner/) });
    await expect(tournamentService.recordResult(owner, t.id, 'r1-m0', -1, 2)).rejects.toMatchObject({ statusCode: 422 });
    await expect(tournamentService.recordResult(owner, t.id, 'r2-m0', 1, 0)).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/can’t be played yet/) });
    await tournamentService.recordResult(owner, t.id, 'r1-m0', 3, 1);
    await expect(tournamentService.recordResult(owner, t.id, 'r1-m0', 0, 1)).rejects.toMatchObject({ statusCode: 409, message: expect.stringMatching(/already has a result/) });
  });

  it('advances the winner, finishes with a champion, and updates the team records', async () => {
    const { t } = await fourTeamTournament(true);
    const before = (await teamService.getById('team_001', captain)).stats;
    await tournamentService.generateBracket(owner, t.id);

    const done = await playAll(t.id, 'team_001'); // the demo captain's team wins every game it plays
    expect(done).toMatchObject({ status: 'completed', champion: { teamId: 'team_001' } });
    expect(done.championName).toBe(done.champion?.teamName);
    expect(done.rounds?.flatMap((r) => r.matches).filter((m) => !m.bye).every((m) => m.winnerId && m.state === 'completed')).toBe(true);

    const after = (await teamService.getById('team_001', captain)).stats;
    expect(after).toMatchObject({ played: before.played + 2, wins: before.wins + 2, losses: before.losses }); // a semi-final and the final
  });

  it('tells both teams each result, and the whole field who won', async () => {
    const { t } = await fourTeamTournament(true);
    await tournamentService.generateBracket(owner, t.id);
    const first = (await tournamentService.getById(t.id, owner)).rounds?.[0].matches.find((m) => m.a?.teamId === 'team_001' || m.b?.teamId === 'team_001');
    await tournamentService.recordResult(owner, t.id, first?.id as string, first?.a?.teamId === 'team_001' ? 2 : 0, first?.a?.teamId === 'team_001' ? 0 : 2);
    expect((await captainGot('Match result')).some((x) => /Margalla Strikers FC/.test(x.message))).toBe(true);

    await playAll(t.id, 'team_001');
    expect((await captainGot('You won the tournament!')).some((x) => /Margalla Strikers FC are the .* champions/.test(x.message))).toBe(true);
  });

  it('lets the owner finish the seeded in-progress tournament by entering the final', async () => {
    const live = (await all({ status: 'in_progress' }))[0];
    const detail = await tournamentService.getById(live.id, owner);
    const final = detail.rounds?.[1].matches[0];
    expect(final?.state).toBe('ready');
    const done = await tournamentService.recordResult(owner, live.id, final?.id as string, 3, 1);
    expect(done.status).toBe('completed');
    expect(done.champion?.teamId).toBe(final?.a?.teamId);
  });
});

describe('leagues', () => {
  const newLeague = (maxTeams = 4) =>
    tournamentService.create(owner, { facilityId: futsalFacility().id, sportId: 'sport_futsal', name: `Test League ${++n}`, format: 'league', startDate: addDaysISO(todayISO(), 5), endDate: addDaysISO(todayISO(), 9), maxTeams });

  it('offers league sizes, and needs only 3 teams', async () => {
    await expect(newLeague(16)).rejects.toMatchObject({ statusCode: 422, message: 'Choose 4, 6, 8 or 10 teams.' });
    const t = await newLeague(6);
    expect(t).toMatchObject({ format: 'league', standings: [], rounds: null, generate: { allowed: false, reason: 'You need at least 3 teams to start (0 registered).' } });
  });

  it('draws a round robin, counts draws, and crowns the top of the table', async () => {
    const t = await newLeague(4);
    const entrants = await Promise.all([newCaptain(), newCaptain(), newCaptain(), newCaptain()]);
    for (const e of entrants) await tournamentService.registerTeam(e.user, t.id, e.teamId);
    const drawn = await tournamentService.generateBracket(owner, t.id);
    expect(drawn.rounds?.map((r) => r.name)).toEqual(['Matchday 1', 'Matchday 2', 'Matchday 3']);
    const games = drawn.rounds?.flatMap((r) => r.matches) ?? [];
    expect(games).toHaveLength(6);
    expect(new Set(games.map((g) => [g.a?.teamId, g.b?.teamId].sort().join('|'))).size).toBe(6);
    expect((await captainGot('Fixtures published')).length).toBeGreaterThan(0);

    const top = entrants[0].teamId;
    let d = drawn;
    for (const g of games) {
      const topIsA = g.a?.teamId === top;
      const topIsB = g.b?.teamId === top;
      d = await tournamentService.recordResult(owner, t.id, g.id, topIsA ? 3 : topIsB ? 0 : 1, topIsB ? 3 : topIsA ? 0 : 1);
    }
    await expect(tournamentService.recordResult(owner, t.id, games[0].id, 1, 0)).rejects.toMatchObject({ statusCode: 409 });
    expect(d.status).toBe('completed');
    expect(d.champion?.teamId).toBe(top);
    expect(d.standings?.[0]).toMatchObject({ teamId: top, played: 3, won: 3, points: 9, goalDifference: 9 });
    expect(d.standings?.slice(1).every((s) => s.drawn === 2 && s.points === 2)).toBe(true);
    const drawGame = d.rounds?.flatMap((r) => r.matches).find((m) => m.scoreA === m.scoreB);
    expect(drawGame).toMatchObject({ state: 'completed', winnerId: undefined });
  });
});

describe('cancelling', () => {
  it('only the host can cancel, and every registered captain is told', async () => {
    const { t } = await fourTeamTournament();
    await expect(tournamentService.cancel(captain, t.id)).rejects.toMatchObject({ statusCode: 403 });
    const cancelled = await tournamentService.cancel(owner, t.id);
    expect(cancelled).toMatchObject({ status: 'cancelled', canCancel: false, registrationOpen: false, generate: { allowed: false } });
    expect((await captainGot('Tournament cancelled')).length).toBeGreaterThan(0);
    await expect(tournamentService.cancel(owner, t.id)).rejects.toMatchObject({ statusCode: 409 });
    expect((await all({ status: 'cancelled' })).map((x) => x.id)).toContain(t.id);
  });
});

describe('game times', () => {
  it('drawing the fixtures gives every game a time inside the tournament dates, and never two at once', async () => {
    const { t } = await fourTeamTournament();
    const d = await tournamentService.generateBracket(owner, t.id);
    const games = d.rounds!.flatMap((r) => r.matches).filter((m) => !m.bye);
    expect(games.every((m) => m.scheduledAt && m.scheduledAt.slice(0, 10) >= t.startDate && m.scheduledAt.slice(0, 10) <= t.endDate)).toBe(true);
    expect(new Set(games.map((m) => m.scheduledAt)).size).toBe(games.length);
    expect(games[0]!.scheduledAt).toBe(`${t.startDate}T10:00`);
  });

  it('only the host moves a game, inside the dates, never onto another game’s time, and not once it has a result', async () => {
    const { t, entrants } = await fourTeamTournament();
    let d = await tournamentService.generateBracket(owner, t.id);
    const [first, second] = d.rounds![0]!.matches;
    await expect(tournamentService.scheduleGame(entrants[0]!.user, t.id, first!.id, t.startDate, '18:00')).rejects.toMatchObject({ statusCode: 403 });
    await expect(tournamentService.scheduleGame(owner, t.id, first!.id, addDaysISO(t.endDate, 1), '18:00')).rejects.toMatchObject({ statusCode: 422 });
    await expect(tournamentService.scheduleGame(owner, t.id, first!.id, second!.scheduledAt!.slice(0, 10), second!.scheduledAt!.slice(11))).rejects.toMatchObject({ statusCode: 409 });
    d = await tournamentService.scheduleGame(owner, t.id, first!.id, t.endDate, '19:30');
    expect(d.rounds![0]!.matches[0]!.scheduledAt).toBe(`${t.endDate}T19:30`);
    d = await tournamentService.recordResult(owner, t.id, first!.id, 2, 1);
    await expect(tournamentService.scheduleGame(owner, t.id, first!.id, t.endDate, '20:30')).rejects.toThrow('This game already has a result.');
  });
});

describe('owner’s list and the leaderboard', () => {
  it('an owner lists only the tournaments they host', async () => {
    const mine = await all({}, owner);
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((t) => t.relation === 'organizer')).toBe(true);
  });

  it('ranks teams by titles, then wins; champions of finished tournaments are on top', async () => {
    const board = await tournamentService.leaderboard();
    expect(board.length).toBeGreaterThan(0);
    expect(board[0]!.titles).toBeGreaterThanOrEqual(1);
    expect(board.map((r) => r.rank)).toEqual(board.map((_, i) => i + 1));
    for (let i = 1; i < board.length; i++) {
      const [a, b] = [board[i - 1]!, board[i]!];
      expect(a.titles > b.titles || (a.titles === b.titles && a.won >= b.won)).toBe(true);
    }
    const cricket = await tournamentService.leaderboard('sport_cricket');
    expect(cricket.every((r) => r.sportName === 'Cricket')).toBe(true);
  });
});
