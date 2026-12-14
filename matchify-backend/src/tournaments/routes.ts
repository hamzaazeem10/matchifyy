import { Router, type Request } from 'express';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { authOf, requireAuth, requireRole } from '../auth/middleware.js';
import { pool, withTransaction, type Queryable } from '../db.js';
import { conflict, forbidden, HttpError, notFound } from '../errors.js';
import { listSports, sportSlug } from '../sports.js';
import { parseId } from '../venues/access.js';
import { parseLocation } from '../venues/discovery.js';
import { onTournamentCreated } from '../events/announce.js';
import { notifyAll, peopleInTeams } from '../notifications/bulk.js';
import { FIRST_GAME_HOUR, LAST_GAME_HOUR, placeWinner, planKnockout, planLeague, planSchedule, standings } from './fixtures.js';

/**
 * Tournaments and leagues, run by a facility owner at their own venue.
 * knockout (single elimination): 4, 8 or 16 teams; a game needs a winner; winners move on until the final.
 * league (round robin): 4 to 10 teams; everyone plays everyone once; 3 points a win, 1 a draw; top of the table wins.
 * Only a team's captain registers it, for the tournament's sport, before it starts; a player can't be in two teams
 * of the same tournament; once fixtures are drawn nobody joins or leaves; results can't be changed once entered.
 */
export const tournamentsRouter = Router();
tournamentsRouter.use(requireAuth);

export const KNOCKOUT_SIZES = [4, 8, 16];
export const LEAGUE_SIZES = [4, 6, 8, 10];
const MIN_TEAMS = { knockout: 4, league: 3 } as const;
type Format = 'knockout' | 'league';
const formatOf = (db: string): Format => (db === 'RoundRobin' ? 'league' : 'knockout');

const viewer = (req: Request) => authOf(req).userId;

const about = (tournamentId: string, title: string, message: string) => ({ type: 'tournament' as const, title, message, link: `/tournaments/${tournamentId}`, tournamentId });

/** Tells one person (the organizer). */
async function notifyUser(db: Queryable, userId: string, tournamentId: string, title: string, message: string) {
  await notifyAll([userId], about(tournamentId, title, message), db);
}

/** Tells everyone in these teams, not only the captains. `except` is whoever did it and doesn't need telling. */
async function notifyTeams(db: Queryable, teamIds: string[], tournamentId: string, title: string, message: string, except?: string) {
  await notifyAll((await peopleInTeams(teamIds, db)).filter((id) => id !== except), about(tournamentId, title, message), db);
}

const TOURNAMENT_SELECT = `
  SELECT tr.tournament_id, tr.tournament_name, tr.description, tr.organizer_id, tr.tournament_start::text AS start_date, tr.tournament_end::text AS end_date,
         tr.max_teams, tr.tournament_status, tr.tournament_format, tr.champion_team_id, tr.created_at,
         sp.sport_name, tr.sport_id, g.ground_id, g.ground_name, g.city, g.approval_status, g.latitude, g.longitude,
         ch.team_name AS champion_name,
         (SELECT count(*) FROM tournament_teams tt WHERE tt.tournament_id = tr.tournament_id AND tt.registration_status = 'Approved')::int AS teams_count,
         (tr.tournament_status = 'Open' AND app_now()::date < tr.tournament_start) AS registration_open,
         CASE
           WHEN tr.organizer_id = $1 THEN 'organizer'
           WHEN EXISTS (SELECT 1 FROM tournament_teams tt JOIN teams t ON t.team_id = tt.team_id
                         WHERE tt.tournament_id = tr.tournament_id AND tt.registration_status = 'Approved' AND t.captain_id = $1) THEN 'registered'
           ELSE 'none'
         END AS relation
    FROM tournaments tr
    JOIN grounds g ON g.ground_id = tr.ground_id
    LEFT JOIN sports sp ON sp.sport_id = tr.sport_id
    LEFT JOIN teams ch ON ch.team_id = tr.champion_team_id`;

interface TournamentRow {
  tournament_id: string;
  tournament_name: string;
  description: string | null;
  organizer_id: string;
  start_date: string;
  end_date: string;
  max_teams: number;
  tournament_status: string;
  tournament_format: string;
  champion_team_id: string | null;
  created_at: Date;
  sport_name: string | null;
  sport_id: number | null;
  ground_id: string;
  ground_name: string;
  city: string;
  approval_status: string;
  latitude: string | null;
  longitude: string | null;
  champion_name: string | null;
  teams_count: number;
  registration_open: boolean;
  relation: 'organizer' | 'registered' | 'none';
}

const statusOf = (r: TournamentRow) =>
  r.tournament_status === 'Completed' ? 'completed' : r.tournament_status === 'Ongoing' ? 'in_progress' : r.tournament_status === 'Cancelled' ? 'cancelled' : 'registration';

function toSummary(r: TournamentRow) {
  const { area, region } = parseLocation(r.city);
  return {
    id: r.tournament_id,
    name: r.tournament_name,
    format: formatOf(r.tournament_format),
    sportId: r.sport_name ? sportSlug(r.sport_name) : '',
    sportName: r.sport_name ?? 'Sport',
    facilityId: r.ground_id,
    facilityName: r.ground_name,
    area,
    region,
    ...(r.latitude != null && r.longitude != null ? { location: { lat: Number(r.latitude), lng: Number(r.longitude) } } : {}),
    startDate: r.start_date,
    endDate: r.end_date,
    maxTeams: r.max_teams,
    teamsCount: r.teams_count,
    status: statusOf(r),
    registrationOpen: r.registration_open,
    ...(r.champion_name ? { championName: r.champion_name } : {}),
    relation: r.relation,
  };
}

async function loadTournament(id: string, viewerId: string, db: Queryable = pool): Promise<TournamentRow> {
  const { rows } = await db.query<TournamentRow>(`${TOURNAMENT_SELECT} WHERE tr.tournament_id = $2`, [viewerId, id]);
  const r = rows[0];
  if (!r || (r.relation !== 'organizer' && r.approval_status !== 'approved')) throw notFound('Tournament not found. It may have been removed.');
  return r;
}

async function lockTournament(db: PoolClient, id: string, viewerId: string): Promise<TournamentRow> {
  const { rowCount } = await db.query('SELECT 1 FROM tournaments WHERE tournament_id = $1 FOR UPDATE', [id]);
  if (!rowCount) throw notFound('Tournament not found. It may have been removed.');
  return loadTournament(id, viewerId, db);
}

function requireOrganizer(t: TournamentRow) {
  if (t.relation !== 'organizer') throw forbidden('Only the facility that hosts this tournament can do that.');
}

interface Entry {
  team_id: string;
  team_name: string;
  captain_id: string;
  captain_name: string;
  seed_number: number | null;
}

async function entriesOf(tournamentId: string, db: Queryable): Promise<Entry[]> {
  const { rows } = await db.query<Entry>(
    `SELECT t.team_id, t.team_name, t.captain_id, concat_ws(' ', u.first_name, u.last_name) AS captain_name, tt.seed_number
       FROM tournament_teams tt JOIN teams t ON t.team_id = tt.team_id JOIN users u ON u.user_id = t.captain_id
      WHERE tt.tournament_id = $1 AND tt.registration_status = 'Approved'
      ORDER BY tt.seed_number NULLS LAST, tt.registered_at, t.team_id`,
    [tournamentId],
  );
  return rows;
}

interface GameRow {
  tournament_match_id: string;
  round_no: number;
  slot_no: number;
  round_name: string;
  team1_id: string | null;
  team2_id: string | null;
  team1_score: number | null;
  team2_score: number | null;
  winner_team_id: string | null;
  match_status: string;
  is_bye: boolean;
  scheduled_at: string | null;
}

async function gamesOf(tournamentId: string, db: Queryable): Promise<GameRow[]> {
  const { rows } = await db.query<GameRow>(
    `SELECT tournament_match_id, round_no, slot_no, round_name, team1_id, team2_id, team1_score, team2_score, winner_team_id, match_status, is_bye,
            to_char(scheduled_at, 'YYYY-MM-DD"T"HH24:MI') AS scheduled_at
       FROM tournament_matches WHERE tournament_id = $1 ORDER BY round_no, slot_no`,
    [tournamentId],
  );
  return rows;
}

async function tournamentDetail(id: string, viewerId: string, db: Queryable = pool) {
  const t = await loadTournament(id, viewerId, db);
  const format = formatOf(t.tournament_format);
  const entries = await entriesOf(id, db);
  const games = await gamesOf(id, db);
  const seedOf = new Map(entries.map((e, i) => [e.team_id, e.seed_number ?? i + 1]));
  const names = new Map(entries.map((e) => [e.team_id, e.team_name]));
  // Teams that withdrew or were disbanded still show by name in fixtures already drawn.
  const missing = [...new Set(games.flatMap((g) => [g.team1_id, g.team2_id]).filter((x): x is string => !!x && !names.has(x)))];
  if (missing.length) {
    const { rows } = await db.query<{ team_id: string; team_name: string }>('SELECT team_id, team_name FROM teams WHERE team_id = ANY($1::bigint[])', [missing]);
    rows.forEach((r) => names.set(r.team_id, r.team_name));
  }
  const side = (teamId: string | null) => (teamId ? { teamId, teamName: names.get(teamId) ?? 'Team', seed: seedOf.get(teamId) ?? 0 } : null);

  const roundNumbers = [...new Set(games.map((g) => g.round_no))].sort((a, b) => a - b);
  const rounds = games.length
    ? roundNumbers.map((round) => ({
        round,
        name: games.find((g) => g.round_no === round)!.round_name,
        matches: games
          .filter((g) => g.round_no === round)
          .map((g) => ({
            id: g.tournament_match_id,
            round: g.round_no,
            slot: g.slot_no,
            a: side(g.team1_id),
            b: side(g.team2_id),
            ...(g.team1_score !== null ? { scoreA: g.team1_score } : {}),
            ...(g.team2_score !== null ? { scoreB: g.team2_score } : {}),
            ...(g.winner_team_id ? { winnerId: g.winner_team_id } : {}),
            bye: g.is_bye,
            ...(g.scheduled_at ? { scheduledAt: g.scheduled_at } : {}),
            state: g.match_status === 'Completed' ? 'completed' : g.team1_id && g.team2_id ? 'ready' : 'pending',
          })),
      }))
    : null;

  const table =
    format === 'league'
      ? standings(
          entries.map((e) => e.team_id),
          games.filter((g) => g.match_status === 'Completed' && !g.is_bye).map((g) => ({ team1: g.team1_id!, team2: g.team2_id!, score1: g.team1_score!, score2: g.team2_score! })),
          (teamId) => names.get(teamId) ?? '',
        ).map((s) => ({ ...s, teamName: names.get(s.teamId) ?? 'Team' }))
      : null;

  const isOrganizer = t.relation === 'organizer';
  const status = statusOf(t);
  const { rows: captained } = await db.query<{ team_id: string; team_name: string; sport_id: number | null }>(
    'SELECT team_id, team_name, sport_id FROM teams WHERE captain_id = $1 AND is_active ORDER BY lower(team_name)',
    [viewerId],
  );
  const registeredIds = new Set(entries.map((e) => e.team_id));
  const sameSport = captained.filter((c) => c.sport_id === t.sport_id);
  const eligibleTeams = sameSport.filter((c) => !registeredIds.has(c.team_id)).map((c) => ({ id: c.team_id, name: c.team_name }));
  const { rows: roles } = await db.query<{ role_name: string }>(
    'SELECT r.role_name FROM user_roles ur JOIN roles r ON r.role_id = ur.role_id WHERE ur.user_id = $1',
    [viewerId],
  );
  const isCaptainRole = roles.some((r) => /captain/i.test(r.role_name));

  let reason: string | undefined;
  if (!isCaptainRole) reason = 'Only team captains can register a team.';
  else if (status === 'cancelled') reason = 'This tournament was cancelled.';
  else if (status !== 'registration') reason = 'Registration is closed. The fixtures have been drawn.';
  else if (!t.registration_open) reason = 'Registration has closed.';
  else if (entries.length >= t.max_teams) reason = 'This tournament is full.';
  else if (eligibleTeams.length === 0)
    reason = sameSport.length > 0 ? 'Your team is already registered.' : `You don’t captain a ${t.sport_name ?? ''} team. This tournament is for ${t.sport_name ?? 'other'} teams.`;

  const min = MIN_TEAMS[format];
  const generate = !isOrganizer
    ? { allowed: false }
    : status === 'cancelled'
      ? { allowed: false, reason: 'This tournament was cancelled.' }
      : status !== 'registration'
        ? { allowed: false, reason: format === 'league' ? 'The fixtures have already been drawn.' : 'The bracket has already been generated.' }
        : entries.length < min
          ? { allowed: false, reason: `You need at least ${min} teams to start (${entries.length} registered).` }
          : { allowed: true };

  return {
    ...toSummary(t),
    ...(t.description ? { description: t.description } : {}),
    teams: entries.map((e, i) => ({ teamId: e.team_id, teamName: e.team_name, captainName: e.captain_name, seed: e.seed_number ?? i + 1 })),
    rounds,
    ...(table ? { standings: table } : {}),
    ...(t.champion_team_id ? { champion: { teamId: t.champion_team_id, teamName: t.champion_name ?? names.get(t.champion_team_id) ?? 'Team' } } : {}),
    isOrganizer,
    canCancel: isOrganizer && (status === 'registration' || status === 'in_progress'),
    generate,
    registration: {
      allowed: !reason,
      ...(reason ? { reason } : {}),
      eligibleTeams: reason ? [] : eligibleTeams,
      myRegisteredTeams: captained.filter((c) => registeredIds.has(c.team_id)).map((c) => ({ id: c.team_id, name: c.team_name })),
    },
  };
}

// ------------------------------------------------------------------ list and detail
const listQuery = z.object({
  search: z.string().max(100).optional(),
  sportId: z.string().max(60).optional(),
  status: z.enum(['registration', 'in_progress', 'completed', 'cancelled', 'all']).optional(),
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).transform((n) => Math.min(n, 500)).optional(), // larger asks are capped, not refused
});

const STATUS_DB = { registration: ['Open', 'Draft'], in_progress: ['Ongoing'], completed: ['Completed'], cancelled: ['Cancelled'] } as const;

tournamentsRouter.get('/', async (req, res) => {
  const q = listQuery.parse(req.query);
  const params: unknown[] = [viewer(req)];
  // Owners manage the tournaments they host, so their list holds only those; everyone else sees every public one.
  const where = [
    authOf(req).role === 'ground_owner'
      ? `x.relation = 'organizer'`
      : `(x.relation = 'organizer' OR (x.approval_status = 'approved' AND x.tournament_status <> 'Draft'))`,
  ];
  if (q.sportId && q.sportId !== 'all') {
    const sport = (await listSports()).find((s) => s.id === q.sportId);
    params.push(sport?.dbId ?? -1);
    where.push(`x.sport_id = $${params.length}`);
  }
  if (q.status && q.status !== 'all') {
    params.push(STATUS_DB[q.status]);
    where.push(`x.tournament_status = ANY($${params.length}::text[])`);
  }
  if (q.search?.trim()) {
    params.push(`%${q.search.trim().replace(/[%_\\]/g, (c) => `\\${c}`)}%`);
    where.push(`concat_ws(' ', x.tournament_name, x.ground_name, x.city, x.sport_name) ILIKE $${params.length}`);
  }
  const base = `WITH x AS (${TOURNAMENT_SELECT}) SELECT * FROM x WHERE ${where.join(' AND ')}`;
  const { rows: count } = await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM (${base}) y`, params);
  const total = count[0]!.n;
  const pageSize = q.pageSize ?? 9;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(q.page ?? 1, totalPages);
  // Running and open ones first (soonest start first), then finished ones (most recent first).
  const { rows } = await pool.query<TournamentRow>(
    `${base}
     ORDER BY (x.tournament_status IN ('Open', 'Ongoing', 'Draft')) DESC,
              CASE WHEN x.tournament_status IN ('Open', 'Ongoing', 'Draft') THEN x.start_date END ASC,
              x.end_date DESC, x.tournament_id DESC
     LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
    params,
  );
  res.json({ data: rows.map(toSummary), page, pageSize, total, totalPages });
});

/**
 * Leaderboard across every tournament and league at approved venues (cancelled ones left out): titles first, then
 * wins, goal difference and goals scored. Byes don't count as games.
 */
tournamentsRouter.get('/leaderboard', async (req, res) => {
  const q = z.object({ sportId: z.string().max(60).optional(), limit: z.coerce.number().int().min(1).max(100).default(20) }).parse(req.query);
  const sport = q.sportId && q.sportId !== 'all' ? (await listSports()).find((s) => s.id === q.sportId) : undefined;
  if (q.sportId && q.sportId !== 'all' && !sport) throw new HttpError(422, 'Choose a sport from the list.');
  const { rows } = await pool.query<{
    team_id: string; team_name: string; sport_name: string | null; titles: number; tournaments: number;
    played: number; won: number; drawn: number; lost: number; goals_for: number; goals_against: number;
  }>(
    `WITH tr AS (
       SELECT t.tournament_id, t.champion_team_id FROM tournaments t JOIN grounds g ON g.ground_id = t.ground_id
        WHERE g.approval_status = 'approved' AND t.tournament_status IN ('Ongoing', 'Completed') AND ($1::int IS NULL OR t.sport_id = $1)
     ),
     sides AS (
       SELECT m.team1_id AS team_id, m.team1_score AS gf, m.team2_score AS ga, m.winner_team_id
         FROM tournament_matches m JOIN tr ON tr.tournament_id = m.tournament_id
        WHERE m.match_status = 'Completed' AND NOT m.is_bye AND m.team1_id IS NOT NULL AND m.team2_id IS NOT NULL
       UNION ALL
       SELECT m.team2_id, m.team2_score, m.team1_score, m.winner_team_id
         FROM tournament_matches m JOIN tr ON tr.tournament_id = m.tournament_id
        WHERE m.match_status = 'Completed' AND NOT m.is_bye AND m.team1_id IS NOT NULL AND m.team2_id IS NOT NULL
     ),
     entered AS (
       SELECT tt.team_id, count(*)::int AS tournaments FROM tournament_teams tt JOIN tr ON tr.tournament_id = tt.tournament_id
        WHERE tt.registration_status = 'Approved' GROUP BY tt.team_id
     )
     SELECT te.team_id, te.team_name, sp.sport_name,
            (SELECT count(*)::int FROM tr WHERE tr.champion_team_id = te.team_id) AS titles,
            e.tournaments,
            count(s.team_id)::int AS played,
            count(*) FILTER (WHERE s.winner_team_id = te.team_id)::int AS won,
            count(*) FILTER (WHERE s.team_id IS NOT NULL AND s.winner_team_id IS NULL)::int AS drawn,
            count(*) FILTER (WHERE s.winner_team_id IS NOT NULL AND s.winner_team_id <> te.team_id)::int AS lost,
            coalesce(sum(s.gf), 0)::int AS goals_for, coalesce(sum(s.ga), 0)::int AS goals_against
       FROM entered e
       JOIN teams te ON te.team_id = e.team_id
       LEFT JOIN sports sp ON sp.sport_id = te.sport_id
       LEFT JOIN sides s ON s.team_id = te.team_id
      GROUP BY te.team_id, te.team_name, sp.sport_name, e.tournaments
      ORDER BY titles DESC, won DESC, (coalesce(sum(s.gf), 0) - coalesce(sum(s.ga), 0)) DESC, goals_for DESC, lower(te.team_name), te.team_id
      LIMIT $2`,
    [sport?.dbId ?? null, q.limit],
  );
  res.json(
    rows.map((r, i) => ({
      rank: i + 1,
      teamId: r.team_id,
      teamName: r.team_name,
      sportName: r.sport_name ?? 'Sport',
      titles: r.titles,
      tournaments: r.tournaments,
      played: r.played,
      won: r.won,
      drawn: r.drawn,
      lost: r.lost,
      goalsFor: r.goals_for,
      goalsAgainst: r.goals_against,
      goalDifference: r.goals_for - r.goals_against,
    })),
  );
});

tournamentsRouter.get('/:id', async (req, res) => {
  res.json(await tournamentDetail(parseId(req.params.id, 'Tournament'), viewer(req)));
});

// ------------------------------------------------------------------ create and cancel (facility owner)
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a start and end date.');
const longDay = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const createBody = z.object({
  facilityId: z.union([z.string(), z.number()]).transform(String),
  sportId: z.string().min(1, 'Choose a sport.'),
  name: z.string().trim().min(3, 'Give the tournament a name between 3 and 60 characters.').max(60, 'Give the tournament a name between 3 and 60 characters.'),
  format: z.enum(['knockout', 'league']).default('knockout'),
  startDate: isoDate,
  endDate: isoDate,
  maxTeams: z.number({ error: 'Choose how many teams.' }).int(),
  description: z.string().trim().max(500, 'Keep the description under 500 characters.').optional(),
});

tournamentsRouter.post('/', requireRole('ground_owner'), async (req, res) => {
  const me = viewer(req);
  const body = createBody.parse(req.body);
  const facilityId = parseId(body.facilityId, 'Facility');
  const sport = (await listSports()).find((s) => s.id === body.sportId);
  if (!sport) throw new HttpError(422, 'Choose a sport.');
  const sizes = body.format === 'league' ? LEAGUE_SIZES : KNOCKOUT_SIZES;
  if (!sizes.includes(body.maxTeams)) throw new HttpError(422, body.format === 'league' ? 'Choose 4, 6, 8 or 10 teams.' : 'Choose 4, 8 or 16 teams.');

  const id = await withTransaction(async (db) => {
    const { rows } = await db.query<{ owner_id: string; ground_name: string; approval_status: string; operating_status: string; today: string; too_long: boolean }>(
      `SELECT owner_id, ground_name, approval_status, operating_status, app_now()::date::text AS today,
              $2::date > $3::date + 60 AS too_long
         FROM grounds WHERE ground_id = $1`,
      [facilityId, body.endDate, body.startDate],
    );
    const g = rows[0];
    if (!g || g.owner_id !== me) throw forbidden('Choose one of your own facilities.');
    if (g.approval_status !== 'approved' || g.operating_status !== 'active') throw conflict('This facility isn’t open for tournaments right now. It may be awaiting approval.');
    const { rowCount: court } = await db.query(`SELECT 1 FROM courts WHERE ground_id = $1 AND sport_id = $2 AND court_status = 'active'`, [facilityId, sport.dbId]);
    if (!court) throw new HttpError(422, `${g.ground_name} has no active ${sport.name} court.`);
    if (body.startDate < g.today) throw new HttpError(422, 'The start date can’t be in the past.');
    if (body.endDate < body.startDate) throw new HttpError(422, 'The end date must be on or after the start date.');
    if (g.too_long) throw new HttpError(422, 'A tournament can last at most 60 days.');
    const { rowCount: taken } = await db.query(`SELECT 1 FROM tournaments WHERE lower(tournament_name) = lower($1) AND tournament_status <> 'Cancelled'`, [body.name]);
    if (taken) throw conflict('A tournament with this name already exists.');
    const { rows: created } = await db.query<{ tournament_id: string }>(
      `INSERT INTO tournaments (organizer_id, ground_id, sport_id, tournament_name, description, registration_start, registration_end,
                                tournament_start, tournament_end, entry_fee, max_teams, tournament_status, tournament_format)
       VALUES ($1, $2, $3, $4, $5, CURRENT_TIMESTAMP, $6::date, $6::date, $7::date, 0, $8, 'Open', $9) RETURNING tournament_id`,
      [me, facilityId, sport.dbId, body.name.replace(/\s+/g, ' '), body.description || null, body.startDate, body.endDate, body.maxTeams, body.format === 'league' ? 'RoundRobin' : 'SingleElimination'],
    );
    return created[0]!.tournament_id;
  });
  res.status(201).json(await tournamentDetail(id, me));
  // Players of this sport hear about it after the response, so a long list never slows the organizer down.
  void onTournamentCreated(id);
});

tournamentsRouter.patch('/:id/cancel', async (req, res) => {
  const me = viewer(req);
  const id = parseId(req.params.id, 'Tournament');
  await withTransaction(async (db) => {
    const t = await lockTournament(db, id, me);
    requireOrganizer(t);
    const status = statusOf(t);
    if (status === 'completed' || status === 'cancelled') throw conflict(`This tournament is already ${status}.`);
    await db.query(`UPDATE tournaments SET tournament_status = 'Cancelled', updated_at = CURRENT_TIMESTAMP WHERE tournament_id = $1`, [id]);
    await db.query(`UPDATE tournament_matches SET match_status = 'Cancelled' WHERE tournament_id = $1 AND match_status IN ('Scheduled', 'Ongoing')`, [id]);
    await notifyTeams(db, (await entriesOf(id, db)).map((e) => e.team_id), id, 'Tournament cancelled', `${t.ground_name} cancelled ${t.tournament_name}.`);
  });
  res.json(await tournamentDetail(id, me));
});

// ------------------------------------------------------------------ registration (team captains)
tournamentsRouter.post('/:id/teams', requireRole('team_captain'), async (req, res) => {
  const me = viewer(req);
  const id = parseId(req.params.id, 'Tournament');
  const teamId = parseId(String(z.object({ team_id: z.union([z.string(), z.number()]) }).parse(req.body).team_id), 'Team');
  await withTransaction(async (db) => {
    const t = await lockTournament(db, id, me);
    const { rows } = await db.query<{ captain_id: string; sport_id: number | null; team_name: string; is_active: boolean }>(
      'SELECT captain_id, sport_id, team_name, is_active FROM teams WHERE team_id = $1',
      [teamId],
    );
    const team = rows[0];
    if (!team || !team.is_active) throw notFound('That team no longer exists.');
    if (team.captain_id !== me) throw forbidden('You can only register a team you captain.');
    if (team.sport_id !== t.sport_id) throw conflict(`This tournament is for ${t.sport_name ?? 'other'} teams.`);
    if (statusOf(t) === 'cancelled') throw conflict('This tournament was cancelled.');
    if (statusOf(t) !== 'registration') throw conflict('Registration is closed. The fixtures have been drawn.');
    if (!t.registration_open) throw conflict('Registration has closed.');
    const { rowCount: already } = await db.query(`SELECT 1 FROM tournament_teams WHERE tournament_id = $1 AND team_id = $2 AND registration_status = 'Approved'`, [id, teamId]);
    if (already) throw conflict('This team is already registered.');
    if (t.teams_count >= t.max_teams) throw conflict('This tournament is full.');
    // Nobody plays for two teams in the same tournament.
    const { rows: overlap } = await db.query<{ player: string; other: string }>(
      `SELECT concat_ws(' ', u.first_name, u.last_name) AS player, ot.team_name AS other
         FROM team_members mine
         JOIN team_members theirs ON theirs.user_id = mine.user_id AND theirs.is_active AND theirs.team_id <> mine.team_id
         JOIN tournament_teams tt ON tt.team_id = theirs.team_id AND tt.tournament_id = $2 AND tt.registration_status = 'Approved'
         JOIN teams ot ON ot.team_id = theirs.team_id
         JOIN users u ON u.user_id = mine.user_id
        WHERE mine.team_id = $1 AND mine.is_active LIMIT 1`,
      [teamId, id],
    );
    if (overlap[0]) throw conflict(`${overlap[0].player} already plays for ${overlap[0].other} in this tournament.`);
    await db.query(
      `INSERT INTO tournament_teams (tournament_id, team_id, registration_status) VALUES ($1, $2, 'Approved')
       ON CONFLICT (tournament_id, team_id) DO UPDATE SET registration_status = 'Approved', registered_at = CURRENT_TIMESTAMP, seed_number = NULL`,
      [id, teamId],
    );
    await notifyUser(db, t.organizer_id, id, 'Team registered', `${team.team_name} registered for ${t.tournament_name}.`);
    await notifyTeams(db, [teamId], id, 'You’re in a tournament', `Your captain entered ${team.team_name} in ${t.tournament_name} at ${t.ground_name}, starting ${longDay(t.start_date)}.`, me);
  });
  res.status(201).json(await tournamentDetail(id, me));
});

tournamentsRouter.delete('/:id/teams/:teamId', async (req, res) => {
  const me = viewer(req);
  const id = parseId(req.params.id, 'Tournament');
  const teamId = parseId(req.params.teamId, 'Team');
  await withTransaction(async (db) => {
    const t = await lockTournament(db, id, me);
    const { rows } = await db.query<{ captain_id: string; team_name: string }>('SELECT captain_id, team_name FROM teams WHERE team_id = $1', [teamId]);
    if (!rows[0] || rows[0].captain_id !== me) throw forbidden('You can only withdraw a team you captain.');
    if (statusOf(t) !== 'registration') throw conflict('The fixtures have been drawn, so teams can’t withdraw now.');
    const { rowCount } = await db.query(
      `UPDATE tournament_teams SET registration_status = 'Withdrawn' WHERE tournament_id = $1 AND team_id = $2 AND registration_status = 'Approved'`,
      [id, teamId],
    );
    if (!rowCount) throw notFound('This team isn’t registered.');
    await notifyUser(db, t.organizer_id, id, 'Team withdrew', `${rows[0].team_name} withdrew from ${t.tournament_name}.`);
    await notifyTeams(db, [teamId], id, 'Team withdrew', `Your captain withdrew ${rows[0].team_name} from ${t.tournament_name}.`, me);
  });
  res.json(await tournamentDetail(id, me));
});

// ------------------------------------------------------------------ fixtures and results (organizer)
/** Closes registration and draws the fixtures: teams are seeded in the order they registered. */
tournamentsRouter.post('/:id/bracket', async (req, res) => {
  const me = viewer(req);
  const id = parseId(req.params.id, 'Tournament');
  await withTransaction(async (db) => {
    const t = await lockTournament(db, id, me);
    requireOrganizer(t);
    const format = formatOf(t.tournament_format);
    if (statusOf(t) === 'cancelled') throw conflict('This tournament was cancelled.');
    if (statusOf(t) !== 'registration') throw conflict(format === 'league' ? 'The fixtures have already been drawn.' : 'The bracket has already been generated.');
    const entries = await entriesOf(id, db);
    const min = MIN_TEAMS[format];
    if (entries.length < min) throw new HttpError(422, `You need at least ${min} teams to start (${entries.length} registered).`);

    for (const [i, e] of entries.entries()) {
      await db.query('UPDATE tournament_teams SET seed_number = $3 WHERE tournament_id = $1 AND team_id = $2', [id, e.team_id, i + 1]);
    }
    const plan = format === 'league' ? planLeague(entries.map((e) => e.team_id)) : planKnockout(entries.map((e) => e.team_id));
    // A first schedule from the start date (or today, if the draw is late) to the end date; the organizer can move games.
    const { rows: clock } = await db.query<{ today: string }>(`SELECT app_now()::date::text AS today`);
    const from = t.start_date > clock[0]!.today ? t.start_date : clock[0]!.today;
    const times = planSchedule(plan, from, t.end_date < from ? from : t.end_date);
    let number = 1;
    for (const [i, g] of plan.entries()) {
      await db.query(
        `INSERT INTO tournament_matches (tournament_id, round_name, match_number, round_no, slot_no, team1_id, team2_id, is_bye, winner_team_id, match_status, scheduled_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::timestamp)`,
        [id, g.roundName, number++, g.round, g.slot, g.team1, g.team2, g.bye, g.bye ? g.winner : null, g.bye ? 'Completed' : 'Scheduled', times[i]],
      );
    }
    await db.query(`UPDATE tournaments SET tournament_status = 'Ongoing', updated_at = CURRENT_TIMESTAMP WHERE tournament_id = $1`, [id]);
    await notifyTeams(db, entries.map((e) => e.team_id), id, format === 'league' ? 'Fixtures published' : 'Bracket published', `The ${t.tournament_name} ${format === 'league' ? 'fixtures are' : 'bracket is'} ready. Check your first game.`);
  });
  res.status(201).json(await tournamentDetail(id, me));
});

const scheduleBody = z
  .object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a date.'),
    time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Choose a time.'),
  })
  .strict();

/** The organizer sets or moves a game's date and time: inside the tournament's dates, before it has a result. */
tournamentsRouter.put('/:id/fixtures/:fixtureId/schedule', async (req, res) => {
  const me = viewer(req);
  const id = parseId(req.params.id, 'Tournament');
  const fixtureId = parseId(req.params.fixtureId, 'Game');
  const body = scheduleBody.parse(req.body);
  await withTransaction(async (db) => {
    const t = await lockTournament(db, id, me);
    requireOrganizer(t);
    if (statusOf(t) === 'cancelled') throw conflict('This tournament was cancelled.');
    if (statusOf(t) === 'completed') throw conflict('This tournament has finished.');
    if (statusOf(t) === 'registration') throw conflict('Draw the fixtures first, then set the times.');
    const g = (await gamesOf(id, db)).find((x) => x.tournament_match_id === fixtureId);
    if (!g) throw notFound('That game doesn’t exist.');
    if (g.is_bye) throw conflict('A bye isn’t played, so it has no time.');
    if (g.match_status === 'Completed') throw conflict('This game already has a result.');
    if (body.date < t.start_date || body.date > t.end_date) throw new HttpError(422, `Choose a date from ${t.start_date} to ${t.end_date}.`, { date: 'Outside the tournament’s dates.' });
    const hour = Number(body.time.slice(0, 2));
    if (hour < FIRST_GAME_HOUR - 4 || hour > LAST_GAME_HOUR + 1) throw new HttpError(422, 'Choose a time between 6:00 AM and 11:59 PM.');
    const { rows: past } = await db.query<{ past: boolean }>(`SELECT ($1 || ' ' || $2)::timestamp < app_now() AS past`, [body.date, body.time]);
    if (past[0]!.past) throw new HttpError(422, 'Choose a time that hasn’t passed.');
    // Two games of one tournament never start at the same time (they share the venue).
    const { rowCount: clash } = await db.query(
      `SELECT 1 FROM tournament_matches WHERE tournament_id = $1 AND tournament_match_id <> $2 AND match_status <> 'Cancelled' AND NOT is_bye
          AND scheduled_at = ($3 || ' ' || $4)::timestamp`,
      [id, fixtureId, body.date, body.time],
    );
    if (clash) throw conflict('Another game of this tournament starts at that time. Choose another time.');
    await db.query(`UPDATE tournament_matches SET scheduled_at = ($2 || ' ' || $3)::timestamp WHERE tournament_match_id = $1`, [fixtureId, body.date, body.time]);
    if (g.team1_id && g.team2_id) {
      const entries = await entriesOf(id, db);
      const name = (teamId: string) => entries.find((e) => e.team_id === teamId)?.team_name ?? 'Team';
      const when = new Date(`${body.date}T${body.time}:00Z`).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'UTC' });
      await notifyTeams(db, [g.team1_id, g.team2_id], id, 'Game time set', `${t.tournament_name}: ${name(g.team1_id)} vs ${name(g.team2_id)} is on ${when}.`);
    }
  });
  res.json(await tournamentDetail(id, me));
});

const scoreBody = z.object({
  score_a: z.number({ error: 'Scores must be whole numbers from 0 to 99.' }).int('Scores must be whole numbers from 0 to 99.').min(0, 'Scores must be whole numbers from 0 to 99.').max(99, 'Scores must be whole numbers from 0 to 99.'),
  score_b: z.number({ error: 'Scores must be whole numbers from 0 to 99.' }).int('Scores must be whole numbers from 0 to 99.').min(0, 'Scores must be whole numbers from 0 to 99.').max(99, 'Scores must be whole numbers from 0 to 99.'),
});

/** The organizer enters a final score. Knockout games need a winner; results can't be changed; both teams are told. */
tournamentsRouter.put('/:id/fixtures/:fixtureId', async (req, res) => {
  const me = viewer(req);
  const id = parseId(req.params.id, 'Tournament');
  const fixtureId = parseId(req.params.fixtureId, 'Game');
  const { score_a: a, score_b: b } = scoreBody.parse(req.body);
  await withTransaction(async (db) => {
    const t = await lockTournament(db, id, me);
    requireOrganizer(t);
    const format = formatOf(t.tournament_format);
    if (statusOf(t) === 'registration') throw conflict(format === 'league' ? 'The fixtures haven’t been drawn yet.' : 'The bracket hasn’t been generated yet.');
    if (statusOf(t) === 'cancelled') throw conflict('This tournament was cancelled.');
    const games = await gamesOf(id, db);
    const g = games.find((x) => x.tournament_match_id === fixtureId);
    if (!g) throw notFound('That game doesn’t exist.');
    if (g.match_status === 'Completed') throw conflict('This game already has a result.');
    if (!g.team1_id || !g.team2_id) throw conflict('This game can’t be played yet. Both teams must be decided first.');
    if (format === 'knockout' && a === b) throw new HttpError(422, 'A knockout game needs a winner. Enter a score where one team is ahead.');

    const winner = a > b ? g.team1_id : b > a ? g.team2_id : null;
    await db.query(
      `UPDATE tournament_matches SET team1_score = $2, team2_score = $3, winner_team_id = $4, match_status = 'Completed' WHERE tournament_match_id = $1`,
      [fixtureId, a, b, winner],
    );
    g.team1_score = a;
    g.team2_score = b;
    g.winner_team_id = winner;
    g.match_status = 'Completed';

    const entries = await entriesOf(id, db);
    const nameOf = (teamId: string) => entries.find((e) => e.team_id === teamId)?.team_name ?? 'Team';
    const line = `${nameOf(g.team1_id)} ${a}–${b} ${nameOf(g.team2_id)}`;
    await notifyTeams(db, [g.team1_id, g.team2_id], id, 'Match result', `${t.tournament_name}: ${line}.`);

    let champion: string | null = null;
    if (format === 'knockout') {
      const next = placeWinner(games.map((x) => ({ ...x, round: x.round_no, slot: x.slot_no, team1: x.team1_id, team2: x.team2_id })), g.round_no, g.slot_no, winner!);
      if (next) {
        await db.query('UPDATE tournament_matches SET team1_id = $2, team2_id = $3 WHERE tournament_match_id = $1', [next.tournament_match_id, next.team1, next.team2]);
      } else {
        champion = winner;
      }
    } else if (games.every((x) => x.match_status === 'Completed' || x.is_bye)) {
      const table = standings(
        entries.map((e) => e.team_id),
        games.filter((x) => !x.is_bye).map((x) => ({ team1: x.team1_id!, team2: x.team2_id!, score1: x.team1_score!, score2: x.team2_score! })),
        nameOf,
      );
      champion = table[0]?.teamId ?? null;
    }
    if (champion) {
      await db.query(`UPDATE tournaments SET tournament_status = 'Completed', champion_team_id = $2, updated_at = CURRENT_TIMESTAMP WHERE tournament_id = $1`, [id, champion]);
      await notifyTeams(db, [champion], id, 'You won the tournament!', `${nameOf(champion)} are the ${t.tournament_name} champions!`);
      await notifyTeams(db, entries.map((e) => e.team_id).filter((teamId) => teamId !== champion), id, 'Tournament finished', `${nameOf(champion)} won ${t.tournament_name}.`);
    }
  });
  res.json(await tournamentDetail(id, me));
});
