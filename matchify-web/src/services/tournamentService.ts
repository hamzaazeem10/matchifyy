import { api, ApiRequestError, isLive, mockDelay } from './api';
import { courtService } from './courtService';
import { groundService } from './groundService';
import { matchService } from './matchService';
import { notifyUser, playerDirectory } from './people';
import { teamService } from './teamService';
import { isFacilityVisible } from '@/data/moderation';
import { recordGame } from '@/data/tournamentResults';
import { sportsCatalog } from '@/data/sportsData';
import { applyResult, buildFixtures, championOf, isReady, roundName } from '@/utils/bracket';
import type { Fixture } from '@/utils/bracket';
import { leagueStandings, planLeague } from '@/utils/league';
import type { LeagueGame } from '@/utils/league';
import { parseLocation } from '@/utils/location';
import { formatDateLabel } from '@/utils/formatters';
import { addDaysISO, todayISO } from '@/utils/slotTime';
import { planSchedule } from '@/utils/tournament';
import { minTeamsFor, sizesFor } from '@/types';
import type {
  AuthUser,
  BracketMatch,
  BracketRound,
  BracketSide,
  FacilityWithDetails,
  LeaderboardRow,
  StandingRow,
  TournamentDetail,
  TournamentFormat,
  TournamentHistoryItem,
  TournamentInput,
  TournamentListResult,
  TournamentQuery,
  TournamentStatus,
  TournamentSummary,
} from '@/types';


/** Live when VITE_LIVE_MODULES includes 'community' (or 'all'). */
const communityMock = () => !isLive('community');
// ---------------------------------------------------------------------------
// MOCK. The `tournaments` table is real; registration, the bracket, results and capacity are not stored yet (see
// docs/BACKEND_REQUIREMENTS.md). Rules that matter: only the facility's owner runs a tournament; only a team's captain
// registers it, and only for the tournament's sport; the bracket is single elimination and needs 4+ teams; a knockout
// game needs a winner; once the bracket is set, nobody can join or leave.
// ---------------------------------------------------------------------------

export const DEFAULT_TOURNAMENT_PAGE_SIZE = 9;

interface StoredTournament {
  id: string;
  ground_id: string;
  name: string;
  sport_id: string;
  start_date: string;
  end_date: string;
  created_at: string;
  maxTeams: number;
  generated: boolean;
  format: TournamentFormat;
  cancelled?: boolean;
}
interface Registration {
  id: string;
  tournament_id: string;
  team_id: string;
  registered_at: string;
}
interface Store {
  tournaments: StoredTournament[];
  registrations: Registration[];
  fixtures: Record<string, Fixture[]>;
  /** League games by tournament. */
  league: Record<string, LeagueGame[]>;
  /** Game times by game id ("YYYY-MM-DDTHH:MM"). */
  times: Record<string, string>;
}

function hash(value: string): number {
  let h = 0;
  for (let i = 0; i < value.length; i++) h = (h * 31 + value.charCodeAt(i)) | 0;
  return Math.abs(h);
}

/** Plays every game that can be played (or every game before the final), with deterministic scores and no draws. */
function playOut(fixtures: Fixture[], through: 'final' | 'semis', key: string): Fixture[] {
  const finalRound = Math.max(...fixtures.map((f) => f.round));
  let current = fixtures;
  for (;;) {
    const next = current.find((f) => isReady(f) && (through === 'final' || f.round < finalRound));
    if (!next) return current;
    const h = hash(`${next.id}${key}`);
    const a = 1 + (h % 5);
    let b = 1 + ((h >> 3) % 5);
    if (a === b) b += 1;
    current = applyResult(current, next.id, a, b).fixtures;
  }
}

function seedStore(): Store {
  const facilities = groundService.getSnapshot().filter((g) => g.status === 'active');
  const courts = courtService.getSnapshot().filter((c) => c.status === 'active');
  const hostFor = (sportId: string) => (facilities.find((f) => courts.some((c) => c.ground_id === f.id && c.sport_id === sportId)) ?? facilities[0]).id;
  const out: Store = { tournaments: [], registrations: [], fixtures: {}, league: {}, times: {} };
  const today = todayISO();

  const specs: { name: string; sport: string; start: number; end: number; max: number; teams: string[]; state: 'open' | 'semis' | 'done' | 'unset' }[] = [
    { name: 'Islamabad Futsal Cup', sport: 'sport_futsal', start: 10, end: 12, max: 8, teams: ['team_001', 'team_008', 'team_009'], state: 'open' },
    { name: 'Margalla Cricket Cup', sport: 'sport_cricket', start: -2, end: 3, max: 4, teams: ['team_003', 'team_007', 'team_012', 'team_013'], state: 'semis' },
    { name: 'Saddar Cricket Classic', sport: 'sport_cricket', start: -40, end: -38, max: 4, teams: ['team_007', 'team_003', 'team_013', 'team_012'], state: 'done' },
    { name: 'Winter Futsal Shield', sport: 'sport_futsal', start: -70, end: -67, max: 8, teams: ['team_008', 'team_001', 'team_009', 'team_010', 'team_011'], state: 'done' },
    { name: 'G-11 Futsal Open', sport: 'sport_futsal', start: -1, end: 1, max: 8, teams: ['team_008', 'team_009', 'team_010', 'team_011'], state: 'unset' },
  ];

  specs.forEach((spec, i) => {
    const id = `tour_${String(i + 1).padStart(3, '0')}`;
    const generated = spec.state === 'semis' || spec.state === 'done';
    out.tournaments.push({ id, ground_id: hostFor(spec.sport), name: spec.name, sport_id: spec.sport, start_date: addDaysISO(today, spec.start), end_date: addDaysISO(today, spec.end), created_at: addDaysISO(today, spec.start - 20), maxTeams: spec.max, generated, format: 'knockout' });
    spec.teams.forEach((teamId, j) => out.registrations.push({ id: `reg_${id}_${j}`, tournament_id: id, team_id: teamId, registered_at: new Date(Date.now() - (60 - j) * 3_600_000 * 24).toISOString() }));
    if (generated) {
      out.fixtures[id] = playOut(buildFixtures(spec.teams), spec.state === 'done' ? 'final' : 'semis', id);
      scheduleGames(out, out.fixtures[id], addDaysISO(today, spec.start), addDaysISO(today, spec.end));
    }
  });
  return out;
}

/** Gives freshly drawn games their first times (the backend does the same when it draws). */
function scheduleGames(target: Store, games: { id: string; round: number; bye?: boolean }[], start: string, end: string): void {
  const from = start > todayISO() ? start : todayISO();
  const times = planSchedule(games.map((g) => ({ round: g.round, bye: !!g.bye })), from, end < from ? from : end);
  games.forEach((g, i) => {
    const at = times[i];
    if (at) target.times[g.id] = at;
  });
}

let store: Store | null = null;
function data(): Store {
  if (!store) store = seedStore();
  return store;
}

const facilityOf = (t: StoredTournament): FacilityWithDetails => groundService.getSnapshot().find((g) => g.id === t.ground_id) as FacilityWithDetails;
const sportName = (id: string) => sportsCatalog.find((s) => s.id === id)?.name ?? 'Sport';
const teamName = (id: string) => teamService.peekTeam(id)?.name ?? 'Team';

function registered(t: StoredTournament): Registration[] {
  return data().registrations.filter((r) => r.tournament_id === t.id).sort((a, b) => a.registered_at.localeCompare(b.registered_at));
}

/** Everyone in a team, the captain included, each once. */
function peopleIn(teamId: string): string[] {
  const captainId = teamService.peekTeam(teamId)?.captainId;
  return [...new Set([...(captainId ? [captainId] : []), ...teamService.peekMemberIds(teamId)])];
}

/** Tells the whole team, not only the captain. `except` is whoever did it and doesn't need telling. */
function notifyTeam(teamId: string, title: string, message: string, tournamentId: string, except?: string): void {
  peopleIn(teamId).filter((id) => id !== except).forEach((id) => notifyUser(id, 'tournament', title, message, `/tournaments/${tournamentId}`));
}

/** League table for a tournament, from the games played so far. */
function tableOf(t: StoredTournament): StandingRow[] {
  return leagueStandings(registered(t).map((r) => r.team_id), data().league[t.id] ?? [], teamName);
}

/** Knockout: whoever won the final. League: top of the table once every game has been played. */
function championFor(t: StoredTournament): string | undefined {
  if (t.format === 'league') {
    const games = data().league[t.id];
    return games && games.length > 0 && games.every((g) => g.scoreA !== undefined) ? tableOf(t)[0]?.teamId : undefined;
  }
  const fixtures = data().fixtures[t.id];
  return fixtures ? championOf(fixtures) : undefined;
}

function summarize(t: StoredTournament, viewer: AuthUser): TournamentSummary {
  const facility = facilityOf(t);
  const champion = championFor(t);
  const status: TournamentStatus = t.cancelled ? 'cancelled' : champion ? 'completed' : t.generated ? 'in_progress' : 'registration';
  const teamIds = registered(t).map((r) => r.team_id);
  const mine = teamService.peekCaptainedTeams(viewer.id);
  const { area, region } = parseLocation(facility.city);

  return {
    id: t.id,
    name: t.name,
    format: t.format,
    sportId: t.sport_id,
    sportName: sportName(t.sport_id),
    facilityId: facility.id,
    facilityName: facility.name,
    area,
    region,
    startDate: t.start_date,
    endDate: t.end_date,
    maxTeams: t.maxTeams,
    teamsCount: teamIds.length,
    status,
    registrationOpen: !t.generated && !t.cancelled && todayISO() < t.start_date,
    championName: champion ? teamName(champion) : undefined,
    relation: facility.owner_id === viewer.id ? 'organizer' : teamIds.some((id) => mine.includes(id)) ? 'registered' : 'none',
  };
}

function detail(t: StoredTournament, viewer: AuthUser): TournamentDetail {
  const summary = summarize(t, viewer);
  const regs = registered(t);
  const seeds = new Map(regs.map((r, i) => [r.team_id, i + 1]));
  const side = (teamId: string | null): BracketSide | null => (teamId ? { teamId, teamName: teamName(teamId), seed: seeds.get(teamId) ?? 0 } : null);
  const fixtures = t.format === 'knockout' ? data().fixtures[t.id] : undefined;
  const totalRounds = fixtures ? Math.max(...fixtures.map((f) => f.round)) : 0;
  const league = t.format === 'league' ? data().league[t.id] : undefined;

  const leagueRounds: BracketRound[] | null = league
    ? [...new Set(league.map((g) => g.round))].map((round) => ({
        round,
        name: `Matchday ${round}`,
        matches: league
          .filter((g) => g.round === round)
          .map(
            (g): BracketMatch => ({
              id: g.id,
              round: g.round,
              slot: g.slot,
              a: side(g.teamA),
              b: side(g.teamB),
              scoreA: g.scoreA,
              scoreB: g.scoreB,
              winnerId: g.scoreA === undefined || g.scoreA === g.scoreB ? undefined : (g.scoreA as number) > (g.scoreB as number) ? g.teamA : g.teamB,
              bye: false,
              scheduledAt: data().times[g.id],
              state: g.scoreA !== undefined ? 'completed' : 'ready',
            })
          ),
      }))
    : null;

  const rounds: BracketRound[] | null = leagueRounds ?? (fixtures
    ? Array.from({ length: totalRounds }, (_, i) => i + 1).map((round) => ({
        round,
        name: roundName(round, totalRounds),
        matches: fixtures
          .filter((f) => f.round === round)
          .sort((a, b) => a.slot - b.slot)
          .map(
            (f): BracketMatch => ({
              id: f.id,
              round: f.round,
              slot: f.slot,
              a: side(f.teamA),
              b: side(f.teamB),
              scoreA: f.scoreA,
              scoreB: f.scoreB,
              winnerId: f.winner,
              bye: f.bye,
              scheduledAt: f.bye ? undefined : data().times[f.id],
              state: f.winner ? 'completed' : f.teamA && f.teamB ? 'ready' : 'pending',
            })
          ),
      }))
    : null);

  const championId = championFor(t);
  const isOrganizer = summary.relation === 'organizer';
  const captained = teamService.peekCaptainedTeams(viewer.id);
  const registeredIds = new Set(regs.map((r) => r.team_id));
  const eligibleTeams = captained.filter((id) => teamService.peekTeam(id)?.sportId === t.sport_id && !registeredIds.has(id)).map((id) => ({ id, name: teamName(id) }));

  let registrationReason: string | undefined;
  if (viewer.role !== 'team_captain') registrationReason = 'Only team captains can register a team.';
  else if (t.cancelled) registrationReason = 'This tournament was cancelled.';
  else if (t.generated) registrationReason = 'Registration is closed. The fixtures have been drawn.';
  else if (!summary.registrationOpen) registrationReason = 'Registration has closed.';
  else if (regs.length >= t.maxTeams) registrationReason = 'This tournament is full.';
  else if (eligibleTeams.length === 0) registrationReason = captained.some((id) => teamService.peekTeam(id)?.sportId === t.sport_id) ? 'Your team is already registered.' : `You don’t captain a ${summary.sportName} team. This tournament is for ${summary.sportName} teams.`;

  const min = minTeamsFor(t.format);
  const generate = !isOrganizer
    ? { allowed: false }
    : t.cancelled
      ? { allowed: false, reason: 'This tournament was cancelled.' }
      : t.generated
        ? { allowed: false, reason: t.format === 'league' ? 'The fixtures have already been drawn.' : 'The bracket has already been generated.' }
        : regs.length < min
          ? { allowed: false, reason: `You need at least ${min} teams to start (${regs.length} registered).` }
          : { allowed: true };

  return {
    ...summary,
    teams: regs.map((r, i) => ({ teamId: r.team_id, teamName: teamName(r.team_id), captainName: teamService.peekTeam(r.team_id)?.captainName ?? '', seed: i + 1 })),
    rounds,
    standings: t.format === 'league' ? tableOf(t) : undefined,
    champion: championId ? { teamId: championId, teamName: teamName(championId) } : undefined,
    isOrganizer,
    canCancel: isOrganizer && (summary.status === 'registration' || summary.status === 'in_progress'),
    generate,
    registration: {
      allowed: !registrationReason,
      reason: registrationReason,
      eligibleTeams: registrationReason ? [] : eligibleTeams,
      myRegisteredTeams: captained.filter((id) => registeredIds.has(id)).map((id) => ({ id, name: teamName(id) })),
    },
  };
}

function find(id: string): StoredTournament {
  const t = data().tournaments.find((x) => x.id === id);
  if (!t) throw new ApiRequestError('Tournament not found. It may have been removed.', 404);
  return t;
}

function requireOrganizer(t: StoredTournament, viewer: AuthUser): void {
  if (facilityOf(t).owner_id !== viewer.id) throw new ApiRequestError('Only the facility that hosts this tournament can do that.', 403);
}

const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(new Date(v).getTime());

/** A player's results in one tournament, from the games their team has finished. */
function recordOf(t: StoredTournament, teamId: string) {
  const games =
    t.format === 'league'
      ? (data().league[t.id] ?? []).filter((g) => g.scoreA !== undefined).map((g) => ({ a: g.teamA, b: g.teamB, winner: g.scoreA === g.scoreB ? null : g.scoreA! > g.scoreB! ? g.teamA : g.teamB, round: 0 }))
      : (data().fixtures[t.id] ?? []).filter((f) => f.winner && !f.bye).map((f) => ({ a: f.teamA, b: f.teamB, winner: f.winner ?? null, round: f.round }));
  const mine = games.filter((g) => g.a === teamId || g.b === teamId);
  const won = mine.filter((g) => g.winner === teamId).length;
  const drawn = mine.filter((g) => g.winner === null).length;
  const rounds = Math.max(0, ...(data().fixtures[t.id] ?? []).map((f) => f.round));
  const furthest = Math.max(0, ...mine.map((g) => g.round));
  return { played: mine.length, won, drawn, lost: mine.length - won - drawn, ...(t.format !== 'league' && furthest > 0 ? { lastRound: roundName(furthest, rounds) } : {}) };
}

export const tournamentService = {
  /** Mock-only: has a team this player is in entered the tournament? */
  peekIsEntered(tournamentId: string, playerId: string): boolean {
    const t = data().tournaments.find((x) => x.id === tournamentId);
    return !!t && registered(t).some((r) => peopleIn(r.team_id).includes(playerId));
  },

  /** The tournaments a player's teams entered, newest first, with how it went. */
  async historyOf(playerId: string, viewer: AuthUser): Promise<TournamentHistoryItem[]> {
    if (communityMock()) {
      const items = data().tournaments.flatMap((t) => {
        const s = summarize(t, viewer);
        return registered(t)
          .filter((r) => peopleIn(r.team_id).includes(playerId))
          .map((r): TournamentHistoryItem => ({
            id: t.id, name: t.name, sportId: t.sport_id, sportName: s.sportName, facilityName: s.facilityName, startDate: t.start_date, endDate: t.end_date, format: t.format, status: s.status,
            teamId: r.team_id, teamName: teamName(r.team_id), champion: championFor(t) === r.team_id, ...recordOf(t, r.team_id),
          }));
      });
      return mockDelay(items.sort((a, b) => b.startDate.localeCompare(a.startDate)), 300);
    }
    return api.get<TournamentHistoryItem[]>(`/players/${playerId}/tournaments`);
  },

  async list(query: TournamentQuery, viewer: AuthUser): Promise<TournamentListResult> {
    if (communityMock()) {
      const needle = query.search?.trim().toLowerCase();
      const order: Record<TournamentStatus, number> = { in_progress: 0, registration: 1, completed: 2, cancelled: 3 };
      const filtered = data()
        .tournaments.map((t) => summarize(t, viewer))
        // Owners manage the tournaments they host, so their list holds only those.
        .filter((t) => viewer.role !== 'ground_owner' || t.relation === 'organizer')
        .filter((t) => !query.sportId || query.sportId === 'all' || t.sportId === query.sportId)
        .filter((t) => !query.status || query.status === 'all' || t.status === query.status)
        .filter((t) => !needle || [t.name, t.facilityName, t.area, t.sportName].join(' ').toLowerCase().includes(needle))
        .sort((a, b) => order[a.status] - order[b.status] || (a.status === 'completed' || a.status === 'cancelled' ? b.endDate.localeCompare(a.endDate) : a.startDate.localeCompare(b.startDate)));

      const pageSize = query.pageSize ?? DEFAULT_TOURNAMENT_PAGE_SIZE;
      const total = filtered.length;
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      const page = Math.min(Math.max(1, query.page ?? 1), totalPages);
      return mockDelay({ data: filtered.slice((page - 1) * pageSize, page * pageSize), page, pageSize, total, totalPages }, 400);
    }
    return api.get<TournamentListResult>('/tournaments', { params: { ...query } });
  },

  async getById(id: string, viewer: AuthUser): Promise<TournamentDetail> {
    if (communityMock()) return mockDelay(detail(find(id), viewer), 350);
    return api.get<TournamentDetail>(`/tournaments/${id}`);
  },

  /** A facility owner creates a tournament at one of their own facilities, for a sport that facility offers. */
  async create(viewer: AuthUser, input: TournamentInput): Promise<TournamentDetail> {
    if (communityMock()) {
      if (viewer.role !== 'ground_owner') throw new ApiRequestError('Only facility owners can create tournaments.', 403);
      const facility = groundService.getSnapshot().find((g) => g.id === input.facilityId);
      if (!facility || facility.owner_id !== viewer.id) throw new ApiRequestError('Choose one of your own facilities.', 403);
      if (facility.status !== 'active' || !isFacilityVisible(facility.id)) throw new ApiRequestError('This facility isn’t open for tournaments right now. It may be awaiting approval.', 409);
      if (!courtService.getSnapshot().some((c) => c.ground_id === facility.id && c.sport_id === input.sportId && c.status === 'active')) {
        throw new ApiRequestError(`${facility.name} has no active ${sportName(input.sportId)} court.`, 422);
      }
      const name = input.name.trim().replace(/\s+/g, ' ');
      if (name.length < 3 || name.length > 60) throw new ApiRequestError('Give the tournament a name between 3 and 60 characters.', 422);
      if (data().tournaments.some((t) => t.name.toLowerCase() === name.toLowerCase())) throw new ApiRequestError('A tournament with this name already exists.', 409);
      if (!isDate(input.startDate) || !isDate(input.endDate)) throw new ApiRequestError('Enter a start and end date.', 422);
      if (input.startDate < todayISO()) throw new ApiRequestError('The start date can’t be in the past.', 422);
      if (input.endDate < input.startDate) throw new ApiRequestError('The end date must be on or after the start date.', 422);
      const format = input.format ?? 'knockout';
      if (!sizesFor(format).includes(input.maxTeams)) throw new ApiRequestError(format === 'league' ? 'Choose 4, 6, 8 or 10 teams.' : 'Choose 4, 8 or 16 teams.', 422);

      const t: StoredTournament = { id: `tour_new_${Math.random().toString(36).slice(2, 8)}`, ground_id: facility.id, name, sport_id: input.sportId, start_date: input.startDate, end_date: input.endDate, created_at: new Date().toISOString(), maxTeams: input.maxTeams, generated: false, format };
      data().tournaments.push(t);
      // Players of this sport hear about it (Smart suggestions, as on the server).
      playerDirectory()
        .filter((p) => p.playerId !== viewer.id && (matchService.peekPlayedSports(p.playerId, 20).includes(t.sport_id) || teamService.peekTeamSports(p.playerId).includes(t.sport_id)))
        .forEach((p) => notifyUser(p.playerId, 'suggestion', `New ${sportName(t.sport_id).toLowerCase()} tournament`, `${t.name} at ${facility.name} starts ${formatDateLabel(t.start_date)}. Registration is open for ${t.maxTeams} teams.`, `/tournaments/${t.id}`));
      return mockDelay(detail(t, viewer), 500);
    }
    return api.post<TournamentDetail>('/tournaments', input);
  },

  async registerTeam(viewer: AuthUser, tournamentId: string, teamId: string): Promise<TournamentDetail> {
    if (communityMock()) {
      const t = find(tournamentId);
      const team = teamService.peekTeam(teamId);
      if (!team) throw new ApiRequestError('That team no longer exists.', 404);
      if (viewer.role !== 'team_captain' || team.captainId !== viewer.id) throw new ApiRequestError('You can only register a team you captain.', 403);
      if (team.sportId !== t.sport_id) throw new ApiRequestError(`This tournament is for ${sportName(t.sport_id)} teams.`, 409);
      if (t.cancelled) throw new ApiRequestError('This tournament was cancelled.', 409);
      if (t.generated) throw new ApiRequestError('Registration is closed. The fixtures have been drawn.', 409);
      if (todayISO() >= t.start_date) throw new ApiRequestError('Registration has closed.', 409);
      if (data().registrations.some((r) => r.tournament_id === t.id && r.team_id === teamId)) throw new ApiRequestError('This team is already registered.', 409);
      if (registered(t).length >= t.maxTeams) throw new ApiRequestError('This tournament is full.', 409);

      data().registrations.push({ id: `reg_new_${Math.random().toString(36).slice(2, 8)}`, tournament_id: t.id, team_id: teamId, registered_at: new Date().toISOString() });
      notifyUser(facilityOf(t).owner_id, 'tournament', 'Team registered', `${team.name} registered for ${t.name}.`, `/tournaments/${t.id}`);
      notifyTeam(teamId, 'You’re in a tournament', `Your captain entered ${team.name} in ${t.name} at ${facilityOf(t).name}, starting ${formatDateLabel(t.start_date)}.`, t.id, viewer.id);
      return mockDelay(detail(t, viewer), 400);
    }
    return api.post<TournamentDetail>(`/tournaments/${tournamentId}/teams`, { team_id: teamId });
  },

  async withdrawTeam(viewer: AuthUser, tournamentId: string, teamId: string): Promise<TournamentDetail> {
    if (communityMock()) {
      const t = find(tournamentId);
      const team = teamService.peekTeam(teamId);
      if (!team || team.captainId !== viewer.id) throw new ApiRequestError('You can only withdraw a team you captain.', 403);
      if (!data().registrations.some((r) => r.tournament_id === t.id && r.team_id === teamId)) throw new ApiRequestError('This team isn’t registered.', 404);
      if (t.generated || t.cancelled) throw new ApiRequestError('The fixtures have been drawn, so teams can’t withdraw now.', 409);
      store = { ...data(), registrations: data().registrations.filter((r) => !(r.tournament_id === t.id && r.team_id === teamId)) };
      notifyUser(facilityOf(t).owner_id, 'tournament', 'Team withdrew', `${team.name} withdrew from ${t.name}.`, `/tournaments/${t.id}`);
      notifyTeam(teamId, 'Team withdrew', `Your captain withdrew ${team.name} from ${t.name}.`, t.id, viewer.id);
      return mockDelay(detail(t, viewer), 400);
    }
    return api.delete<TournamentDetail>(`/tournaments/${tournamentId}/teams/${teamId}`);
  },

  /** The owner closes registration and draws the bracket: teams are seeded in the order they registered. */
  async generateBracket(viewer: AuthUser, tournamentId: string): Promise<TournamentDetail> {
    if (communityMock()) {
      const t = find(tournamentId);
      requireOrganizer(t, viewer);
      if (t.cancelled) throw new ApiRequestError('This tournament was cancelled.', 409);
      if (t.generated) throw new ApiRequestError(t.format === 'league' ? 'The fixtures have already been drawn.' : 'The bracket has already been generated.', 409);
      const regs = registered(t);
      const min = minTeamsFor(t.format);
      if (regs.length < min) throw new ApiRequestError(`You need at least ${min} teams to start (${regs.length} registered).`, 422);

      if (t.format === 'league') data().league[t.id] = planLeague(regs.map((r) => r.team_id));
      else data().fixtures[t.id] = buildFixtures(regs.map((r) => r.team_id));
      scheduleGames(data(), t.format === 'league' ? data().league[t.id]! : data().fixtures[t.id]!, t.start_date, t.end_date);
      t.generated = true;
      const what = t.format === 'league' ? 'fixtures are' : 'bracket is';
      regs.forEach((r) => notifyTeam(r.team_id, t.format === 'league' ? 'Fixtures published' : 'Bracket published', `The ${t.name} ${what} ready. Check your first game.`, t.id));
      return mockDelay(detail(t, viewer), 500);
    }
    return api.post<TournamentDetail>(`/tournaments/${tournamentId}/bracket`, {});
  },

  /** The owner enters a final score. A game needs a winner, results can't be changed, and both teams are told. */
  async recordResult(viewer: AuthUser, tournamentId: string, fixtureId: string, scoreA: number, scoreB: number): Promise<TournamentDetail> {
    if (communityMock()) {
      const t = find(tournamentId);
      requireOrganizer(t, viewer);
      if (t.cancelled) throw new ApiRequestError('This tournament was cancelled.', 409);
      if (t.format === 'league') return mockDelay(recordLeagueResult(t, viewer, fixtureId, scoreA, scoreB), 400);
      const fixtures = data().fixtures[t.id];
      if (!t.generated || !fixtures) throw new ApiRequestError('The bracket hasn’t been generated yet.', 409);
      if (!fixtures.some((f) => f.id === fixtureId)) throw new ApiRequestError('That game doesn’t exist.', 404);

      let applied;
      try {
        applied = applyResult(fixtures, fixtureId, scoreA, scoreB);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Couldn’t save that result.';
        throw new ApiRequestError(message, /already|can’t be played/.test(message) ? 409 : 422);
      }
      data().fixtures[t.id] = applied.fixtures;
      recordGame(applied.winner, applied.loser);

      const { fixture } = applied;
      const line = `${teamName(fixture.teamA as string)} ${fixture.scoreA}–${fixture.scoreB} ${teamName(fixture.teamB as string)}`;
      [fixture.teamA, fixture.teamB].forEach((id) => id && notifyTeam(id, 'Match result', `${t.name}: ${line}.`, t.id));
      const champion = championOf(applied.fixtures);
      if (champion) announceChampion(t, champion);
      return mockDelay(detail(t, viewer), 400);
    }
    return api.put<TournamentDetail>(`/tournaments/${tournamentId}/fixtures/${fixtureId}`, { score_a: scoreA, score_b: scoreB });
  },

  /** The host sets or moves a game's date and time, inside the tournament's dates and before it has a result. */
  async scheduleGame(viewer: AuthUser, tournamentId: string, fixtureId: string, date: string, time: string): Promise<TournamentDetail> {
    if (communityMock()) {
      const t = find(tournamentId);
      requireOrganizer(t, viewer);
      const status = summarize(t, viewer).status;
      if (status === 'cancelled') throw new ApiRequestError('This tournament was cancelled.', 409);
      if (status === 'completed') throw new ApiRequestError('This tournament has finished.', 409);
      if (!t.generated) throw new ApiRequestError('Draw the fixtures first, then set the times.', 409);
      const knockout = data().fixtures[t.id]?.find((f) => f.id === fixtureId);
      const league = data().league[t.id]?.find((g) => g.id === fixtureId);
      if (!knockout && !league) throw new ApiRequestError('That game doesn’t exist.', 404);
      if (knockout?.bye) throw new ApiRequestError('A bye isn’t played, so it has no time.', 409);
      if (knockout?.winner || league?.scoreA !== undefined) throw new ApiRequestError('This game already has a result.', 409);
      if (!isDate(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new ApiRequestError('Choose a date and time.', 422);
      if (date < t.start_date || date > t.end_date) throw new ApiRequestError(`Choose a date from ${t.start_date} to ${t.end_date}.`, 422);
      const at = `${date}T${time}`;
      if (Object.entries(data().times).some(([id, v]) => v === at && id !== fixtureId && (data().fixtures[t.id]?.some((f) => f.id === id) || data().league[t.id]?.some((g) => g.id === id)))) {
        throw new ApiRequestError('Another game of this tournament starts at that time. Choose another time.', 409);
      }
      data().times[fixtureId] = at;
      return mockDelay(detail(t, viewer), 300);
    }
    return api.put<TournamentDetail>(`/tournaments/${tournamentId}/fixtures/${fixtureId}/schedule`, { date, time });
  },

  /** Teams ranked across every tournament and league: titles, then wins, goal difference and goals scored. */
  async leaderboard(sportId?: string): Promise<LeaderboardRow[]> {
    if (communityMock()) {
      const rows = new Map<string, LeaderboardRow>();
      const row = (teamId: string, sport: string) => {
        if (!rows.has(teamId)) rows.set(teamId, { rank: 0, teamId, teamName: teamName(teamId), sportName: sportName(sport), titles: 0, tournaments: 0, played: 0, won: 0, drawn: 0, lost: 0, goalsFor: 0, goalsAgainst: 0, goalDifference: 0 });
        return rows.get(teamId)!;
      };
      const game = (sport: string, a: string, b: string, sa: number, sb: number) => {
        const [x, y] = [row(a, sport), row(b, sport)];
        x.played++; y.played++;
        x.goalsFor += sa; x.goalsAgainst += sb; y.goalsFor += sb; y.goalsAgainst += sa;
        if (sa > sb) { x.won++; y.lost++; } else if (sb > sa) { y.won++; x.lost++; } else { x.drawn++; y.drawn++; }
      };
      for (const t of data().tournaments) {
        if (t.cancelled || !t.generated || (sportId && sportId !== 'all' && t.sport_id !== sportId)) continue;
        registered(t).forEach((r) => row(r.team_id, t.sport_id).tournaments++);
        (data().fixtures[t.id] ?? []).forEach((f) => f.teamA && f.teamB && !f.bye && f.scoreA !== undefined && game(t.sport_id, f.teamA, f.teamB, f.scoreA, f.scoreB ?? 0));
        (data().league[t.id] ?? []).forEach((g) => g.scoreA !== undefined && game(t.sport_id, g.teamA, g.teamB, g.scoreA, g.scoreB ?? 0));
        const champion = championFor(t);
        if (champion) row(champion, t.sport_id).titles++;
      }
      const list = [...rows.values()]
        .map((r) => ({ ...r, goalDifference: r.goalsFor - r.goalsAgainst }))
        .sort((a, b) => b.titles - a.titles || b.won - a.won || b.goalDifference - a.goalDifference || b.goalsFor - a.goalsFor || a.teamName.localeCompare(b.teamName))
        .slice(0, 20)
        .map((r, i) => ({ ...r, rank: i + 1 }));
      return mockDelay(list, 300);
    }
    return api.get<LeaderboardRow[]>('/tournaments/leaderboard', { params: sportId && sportId !== 'all' ? { sportId } : {} });
  },

  /** The host calls the tournament off before it finishes; every registered captain is told. */
  async cancel(viewer: AuthUser, tournamentId: string): Promise<TournamentDetail> {
    if (communityMock()) {
      const t = find(tournamentId);
      requireOrganizer(t, viewer);
      const status = summarize(t, viewer).status;
      if (status === 'completed' || status === 'cancelled') throw new ApiRequestError(`This tournament is already ${status}.`, 409);
      t.cancelled = true;
      registered(t).forEach((r) => notifyTeam(r.team_id, 'Tournament cancelled', `${facilityOf(t).name} cancelled ${t.name}.`, t.id));
      return mockDelay(detail(t, viewer), 400);
    }
    return api.patch<TournamentDetail>(`/tournaments/${tournamentId}/cancel`, {});
  },
};

function announceChampion(t: StoredTournament, champion: string): void {
  registered(t).forEach((r) => notifyTeam(r.team_id, r.team_id === champion ? 'You won the tournament!' : 'Tournament finished', r.team_id === champion ? `${teamName(champion)} are the ${t.name} champions!` : `${teamName(champion)} won ${t.name}.`, t.id));
}

/** League result: draws are allowed; the champion is decided once every game has been played. */
function recordLeagueResult(t: StoredTournament, viewer: AuthUser, gameId: string, scoreA: number, scoreB: number): TournamentDetail {
  const games = data().league[t.id];
  if (!t.generated || !games) throw new ApiRequestError('The fixtures haven’t been drawn yet.', 409);
  const game = games.find((g) => g.id === gameId);
  if (!game) throw new ApiRequestError('That game doesn’t exist.', 404);
  if (game.scoreA !== undefined) throw new ApiRequestError('This game already has a result.', 409);
  if (![scoreA, scoreB].every((v) => Number.isInteger(v) && v >= 0 && v <= 99)) throw new ApiRequestError('Scores must be whole numbers from 0 to 99.', 422);
  game.scoreA = scoreA;
  game.scoreB = scoreB;
  if (scoreA !== scoreB) recordGame(scoreA > scoreB ? game.teamA : game.teamB, scoreA > scoreB ? game.teamB : game.teamA);
  const line = `${teamName(game.teamA)} ${scoreA}–${scoreB} ${teamName(game.teamB)}`;
  [game.teamA, game.teamB].forEach((id) => notifyTeam(id, 'Match result', `${t.name}: ${line}.`, t.id));
  const champion = championFor(t);
  if (champion) announceChampion(t, champion);
  return detail(t, viewer);
}
