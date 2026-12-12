import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/** With VITE_LIVE_MODULES including "community", matches, teams, tournaments and profiles use the backend. */
const respond = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const player = { id: '7', full_name: 'Player', email: 'p@x.pk', role: 'player' as const };
const owner = { id: '5', full_name: 'Owner', email: 'o@x.pk', role: 'ground_owner' as const };

let fetchMock: ReturnType<typeof vi.fn>;
let m: {
  matchService: typeof import('@/services/matchService').matchService;
  teamService: typeof import('@/services/teamService').teamService;
  tournamentService: typeof import('@/services/tournamentService').tournamentService;
  profileService: typeof import('@/services/profileService').profileService;
  settingsService: typeof import('@/services/settingsService').settingsService;
};

beforeAll(async () => {
  vi.stubEnv('VITE_LIVE_MODULES', 'auth,venues,bookings,people,community');
  vi.resetModules();
  fetchMock = vi.fn(async () => respond({}));
  vi.stubGlobal('fetch', fetchMock);
  m = {
    matchService: (await import('@/services/matchService')).matchService,
    teamService: (await import('@/services/teamService')).teamService,
    tournamentService: (await import('@/services/tournamentService')).tournamentService,
    profileService: (await import('@/services/profileService')).profileService,
    settingsService: (await import('@/services/settingsService')).settingsService,
  };
});

afterAll(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

const lastCall = () => {
  const [url, init] = fetchMock.mock.calls.at(-1) as [string, RequestInit];
  return { url, method: init.method ?? 'GET', body: init.body ? JSON.parse(String(init.body)) : undefined };
};

describe('live community module', () => {
  it('matches', async () => {
    await m.matchService.list({ scope: 'find', region: 'Islamabad', page: 1 }, player);
    expect(lastCall().url).toBe('/api/matches?scope=find&region=Islamabad&page=1');
    await m.matchService.create(player, { bookingId: '3', title: 'Futsal', skillLevel: 'Beginner', maxPlayers: 6, description: '' });
    expect(lastCall()).toMatchObject({ url: '/api/matches', method: 'POST', body: { bookingId: '3', maxPlayers: 6 } });
    await m.matchService.requestToJoin(player, '9');
    expect(lastCall()).toMatchObject({ url: '/api/matches/9/requests', method: 'POST' });
    await m.matchService.respond(player, '4', 'accepted');
    expect(lastCall()).toEqual({ url: '/api/matches/requests/4', method: 'PATCH', body: { status: 'accepted' } });
    await m.matchService.setAttendance(player, '9', '12', false);
    expect(lastCall()).toEqual({ url: '/api/matches/9/attendance/12', method: 'PUT', body: { attended: false } });
    await m.matchService.cancelMatch(player, '9');
    expect(lastCall()).toMatchObject({ url: '/api/matches/9/cancel', method: 'PATCH' });
  });

  it('teams', async () => {
    await m.teamService.invite(player, '2', '15');
    expect(lastCall()).toEqual({ url: '/api/teams/2/invitations', method: 'POST', body: { player_id: '15' } });
    await m.teamService.respondToInvitation(player, '8', 'declined');
    expect(lastCall()).toEqual({ url: '/api/teams/invitations/8', method: 'PATCH', body: { status: 'declined' } });
    await m.teamService.leave(player, '2');
    expect(lastCall()).toMatchObject({ url: '/api/teams/2/members/me', method: 'DELETE' });
  });

  it('tournaments and leagues', async () => {
    await m.tournamentService.create(owner, { facilityId: '1', sportId: 'sport_futsal', name: 'League', format: 'league', startDate: '2027-01-01', endDate: '2027-01-05', maxTeams: 6 });
    expect(lastCall()).toMatchObject({ url: '/api/tournaments', method: 'POST', body: { format: 'league', maxTeams: 6 } });
    await m.tournamentService.recordResult(owner, '3', '44', 1, 1);
    expect(lastCall()).toEqual({ url: '/api/tournaments/3/fixtures/44', method: 'PUT', body: { score_a: 1, score_b: 1 } });
    await m.tournamentService.cancel(owner, '3');
    expect(lastCall()).toMatchObject({ url: '/api/tournaments/3/cancel', method: 'PATCH' });
    await m.tournamentService.scheduleGame(owner, '3', '44', '2027-01-10', '18:30');
    expect(lastCall()).toEqual({ url: '/api/tournaments/3/fixtures/44/schedule', method: 'PUT', body: { date: '2027-01-10', time: '18:30' } });
    await m.tournamentService.leaderboard('sport_futsal');
    expect(lastCall()).toMatchObject({ url: '/api/tournaments/leaderboard?sportId=sport_futsal', method: 'GET' });
  });

  it('profiles, player reviews and my sports', async () => {
    await m.profileService.getProfile('12', player);
    expect(lastCall().url).toBe('/api/players/12');
    await m.profileService.createReview(player, '12', { rating: 4, comment: 'Good game' });
    expect(lastCall()).toEqual({ url: '/api/players/12/reviews', method: 'POST', body: { rating: 4, comment: 'Good game' } });
    await m.settingsService.saveMySports(player, [{ sportId: 'sport_futsal', level: 'Advanced' }]);
    expect(lastCall()).toEqual({ url: '/api/users/me/sports', method: 'PUT', body: [{ sportId: 'sport_futsal', level: 'Advanced' }] });
  });
});
