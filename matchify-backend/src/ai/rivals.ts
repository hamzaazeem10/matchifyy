import { Router } from 'express';
import { z } from 'zod';
import { authOf, requireAuth } from '../auth/middleware.js';
import { pool, withTransaction, type Queryable } from '../db.js';
import { badRequest, conflict, forbidden, HttpError, notFound } from '../errors.js';
import { parseId } from '../venues/access.js';
import { sportSlug } from '../sports.js';
import { OPEN_SLOTS, km, toSuggestion, type OpenSlot, type SlotSuggestion } from './suggestions.js';
import { logEvent, sendOnce } from './notify.js';
import { liveBooking } from '../bookings/eligibility.js';

/*
 * Rival team detection and rematch suggestions (proposal 6.14).
 *
 * A graph of teams: an edge for every game two teams played (tournament games, and rematches whose result both captains
 * agreed). Rivalry is flagged when two teams met twice or more, or once with a close result (within 2 goals/points);
 * it stays active while they've met in the last 60 days. Tiers: Casual (once, close), Regular (2-4 times), Top (5+ times,
 * mostly close). Rivalries in Matchify are between teams: pickup matches don't have two sides to compare.
 *
 * Rematch: a ground near the midpoint of both captains, with 2-3 open slots at times both usually play; the captain
 * sends a challenge, the rival accepts a time (or declines, or suggests other times), one of them books the court, and
 * after the game one captain records the score and the other confirms it. Teams whose captain switched rivals off are
 * left out entirely. A captain can also block one team (rival_blocks, migration 013): the two teams leave each other's
 * rivals and can't send each other challenges until the captain who blocked lifts it.
 *
 * Mutual engagement (proposal: "both sides have rated or reviewed each other"): when players of the two teams have
 * reviewed each other, the rivalry is marked `mutual`, ranks higher, and five or more games make it a Top rivalry even
 * when the scores weren't close.
 *
 * Player rivals (GET /rivals/players): players who were on opposite saved sides (match_players.team_side) in completed
 * pickup matches. Pickup matches have no score, so these use how often they met and whether they reviewed each other:
 * once and mutual = Casual, 2-4 times = Regular, 5+ and mutual = Top. Read-only: challenges stay between teams.
 */

export const ACTIVE_DAYS = 60;
export const CLOSE_MARGIN = 2;

export type Tier = 'casual' | 'regular' | 'top';

export interface Encounter {
  a: string; // smaller team id
  b: string;
  scoreA: number;
  scoreB: number;
  date: string; // YYYY-MM-DD
  groundId: string | null;
}

export interface Rivalry {
  a: string;
  b: string;
  played: number;
  winsA: number;
  winsB: number;
  draws: number;
  close: number;
  lastDate: string;
  active: boolean;
  tier: Tier | null;
  score: number;
  /** Players of the two teams reviewed each other after playing. */
  mutual: boolean;
}

/** Pure: encounters -> rivalries (null tier = met, but not a rivalry). `mutual` holds "a|b" keys (a < b). */
export function rivalriesFrom(encounters: Encounter[], today: string, mutual: Set<string> = new Set()): Rivalry[] {
  const pairs = new Map<string, Encounter[]>();
  for (const e of encounters) pairs.set(`${e.a}|${e.b}`, [...(pairs.get(`${e.a}|${e.b}`) ?? []), e]);
  const out: Rivalry[] = [];
  for (const [key, list] of pairs) {
    const [a, b] = key.split('|') as [string, string];
    const played = list.length;
    const close = list.filter((e) => Math.abs(e.scoreA - e.scoreB) <= CLOSE_MARGIN).length;
    const lastDate = list.map((e) => e.date).sort().at(-1)!;
    const daysAgo = Math.max(0, Math.round((Date.parse(today) - Date.parse(lastDate)) / 86_400_000));
    const active = daysAgo <= ACTIVE_DAYS;
    const engaged = mutual.has(key);
    const tier: Tier | null = played >= 5 && (close / played >= 0.5 || engaged) ? 'top' : played >= 2 ? 'regular' : close >= 1 ? 'casual' : null;
    out.push({
      a,
      b,
      played,
      winsA: list.filter((e) => e.scoreA > e.scoreB).length,
      winsB: list.filter((e) => e.scoreB > e.scoreA).length,
      draws: list.filter((e) => e.scoreA === e.scoreB).length,
      close,
      lastDate,
      active,
      tier,
      score: played * 10 + close * 6 + (active ? 20 : 0) + (engaged ? 15 : 0) + Math.max(0, (ACTIVE_DAYS - daysAgo) / 3),
      mutual: engaged,
    });
  }
  return out.sort((x, y) => y.score - x.score);
}

async function encounters(db: Queryable, teamIds?: string[]): Promise<Encounter[]> {
  const { rows } = await db.query<{ t1: string; t2: string; s1: number; s2: number; d: string; ground_id: string | null }>(
    `SELECT tm.team1_id AS t1, tm.team2_id AS t2, tm.team1_score AS s1, tm.team2_score AS s2,
            coalesce(tm.scheduled_at, tm.created_at)::date::text AS d, tr.ground_id
       FROM tournament_matches tm JOIN tournaments tr ON tr.tournament_id = tm.tournament_id
      WHERE tm.match_status = 'Completed' AND NOT coalesce(tm.is_bye, false)
        AND tm.team1_id IS NOT NULL AND tm.team2_id IS NOT NULL AND tm.team1_score IS NOT NULL AND tm.team2_score IS NOT NULL
        AND ($1::bigint[] IS NULL OR tm.team1_id = ANY($1) OR tm.team2_id = ANY($1))
     UNION ALL
     SELECT ch.challenger_team_id, ch.challenged_team_id, ch.challenger_score, ch.challenged_score, s.slot_date::text, c.ground_id
       FROM team_challenges ch JOIN slots s ON s.slot_id = ch.chosen_slot_id JOIN courts c ON c.court_id = s.court_id
      WHERE ch.status = 'played' AND ch.result_confirmed_at IS NOT NULL
        AND ($1::bigint[] IS NULL OR ch.challenger_team_id = ANY($1) OR ch.challenged_team_id = ANY($1))`,
    [teamIds ?? null],
  );
  return rows.map((r) => {
    const swap = BigInt(r.t1) > BigInt(r.t2);
    return { a: swap ? r.t2 : r.t1, b: swap ? r.t1 : r.t2, scoreA: swap ? r.s2 : r.s1, scoreB: swap ? r.s1 : r.s2, date: r.d, groundId: r.ground_id };
  });
}

/** "a|b" keys (smaller id first) of team pairs whose players reviewed each other (both directions). */
async function mutualTeamPairs(db: Queryable, teamIds: string[]): Promise<Set<string>> {
  if (!teamIds.length) return new Set();
  const { rows } = await db.query<{ a: string; b: string }>(
    `WITH members AS (
       SELECT team_id, captain_id AS user_id FROM teams WHERE team_id = ANY($1::bigint[])
       UNION SELECT team_id, user_id FROM team_members WHERE team_id = ANY($1::bigint[]) AND is_active
     ),
     one_way AS (
       SELECT DISTINCT ma.team_id AS from_team, mb.team_id AS to_team
         FROM player_reviews r JOIN members ma ON ma.user_id = r.reviewer_id JOIN members mb ON mb.user_id = r.reviewed_user_id
        WHERE ma.team_id <> mb.team_id
     )
     SELECT DISTINCT least(x.from_team, x.to_team)::text AS a, greatest(x.from_team, x.to_team)::text AS b
       FROM one_way x JOIN one_way y ON y.from_team = x.to_team AND y.to_team = x.from_team`,
    [teamIds],
  );
  return new Set(rows.map((r) => (BigInt(r.a) < BigInt(r.b) ? `${r.a}|${r.b}` : `${r.b}|${r.a}`)));
}

const today = async (db: Queryable) => (await db.query<{ d: string }>('SELECT app_now()::date::text AS d')).rows[0]!.d;

interface TeamInfo {
  team_id: string;
  team_name: string;
  captain_id: string;
  captain_name: string;
  sport_id: number;
  sport_name: string;
  is_active: boolean;
  opt_in: boolean;
  members: number;
}

async function teamInfo(db: Queryable, ids: string[]): Promise<Map<string, TeamInfo>> {
  const { rows } = await db.query<TeamInfo>(
    `SELECT t.team_id, t.team_name, t.captain_id, concat_ws(' ', u.first_name, u.last_name) AS captain_name, t.sport_id, sp.sport_name, t.is_active,
            coalesce(u.rival_opt_in, true) AS opt_in,
            (SELECT count(*)::int FROM team_members tm WHERE tm.team_id = t.team_id AND tm.is_active) AS members
       FROM teams t JOIN users u ON u.user_id = t.captain_id JOIN sports sp ON sp.sport_id = t.sport_id
      WHERE t.team_id = ANY($1::bigint[])`,
    [ids],
  );
  return new Map(rows.map((r) => [r.team_id, r]));
}

/** Teams the user belongs to (as captain or member). */
async function myTeams(db: Queryable, userId: string): Promise<{ team_id: string; is_captain: boolean }[]> {
  const { rows } = await db.query<{ team_id: string; is_captain: boolean }>(
    `SELECT t.team_id, t.captain_id = $1 AS is_captain FROM teams t
      WHERE t.is_active AND (t.captain_id = $1 OR EXISTS (SELECT 1 FROM team_members tm WHERE tm.team_id = t.team_id AND tm.user_id = $1 AND tm.is_active))`,
    [userId],
  );
  return rows;
}

/** Blocks that involve any of these teams, whichever side made them. */
async function blocksOf(db: Queryable, teamIds: string[]): Promise<{ team_id: string; blocked_team_id: string; blocked_name: string }[]> {
  const { rows } = await db.query<{ team_id: string; blocked_team_id: string; blocked_name: string }>(
    `SELECT rb.team_id, rb.blocked_team_id, t.team_name AS blocked_name FROM rival_blocks rb JOIN teams t ON t.team_id = rb.blocked_team_id
      WHERE rb.team_id = ANY($1::bigint[]) OR rb.blocked_team_id = ANY($1::bigint[]) ORDER BY rb.created_at DESC`,
    [teamIds],
  );
  return rows;
}

// ------------------------------------------------------------------ rematch suggestion
const HOUR = (t: string) => Number(t.slice(0, 2));

async function habitHours(db: Queryable, userIds: string[]): Promise<Map<string, Set<string>>> {
  const { rows } = await db.query<{ user_id: string; dow: number; hour: number }>(
    `SELECT DISTINCT b.user_id, extract(isodow FROM s.slot_date)::int AS dow, extract(hour FROM s.start_time)::int AS hour
       FROM bookings b JOIN slots s ON s.slot_id = b.slot_id
      WHERE b.user_id = ANY($1::bigint[]) AND ${liveBooking('b')} AND s.slot_date >= app_now()::date - 120`,
    [userIds],
  );
  const m = new Map<string, Set<string>>();
  rows.forEach((r) => m.set(r.user_id, (m.get(r.user_id) ?? new Set()).add(`${r.dow}|${r.hour}`)));
  return m;
}

async function homeOf(db: Queryable, userId: string): Promise<{ lat: number; lng: number } | null> {
  const { rows } = await db.query<{ lat: number | null; lng: number | null }>(
    `SELECT coalesce(u.latitude::float, fav.lat) AS lat, coalesce(u.longitude::float, fav.lng) AS lng
       FROM users u
       LEFT JOIN LATERAL (
         SELECT g.latitude::float AS lat, g.longitude::float AS lng FROM bookings b JOIN slots s ON s.slot_id = b.slot_id
           JOIN courts c ON c.court_id = s.court_id JOIN grounds g ON g.ground_id = c.ground_id
          WHERE b.user_id = u.user_id AND g.latitude IS NOT NULL AND ${liveBooking('b')}
          GROUP BY g.ground_id ORDER BY count(*) DESC LIMIT 1
       ) fav ON true
      WHERE u.user_id = $1`,
    [userId],
  );
  const r = rows[0];
  return r && r.lat !== null && r.lng !== null ? { lat: r.lat, lng: r.lng } : null;
}

export interface RematchSuggestion {
  facilityId: string;
  facilityName: string;
  area: string;
  slots: SlotSuggestion[];
}

/** A ground near both captains with 2-3 open slots at times both usually play (evenings when there's no pattern yet). */
export async function suggestRematch(db: Queryable, mine: TeamInfo, rival: TeamInfo): Promise<RematchSuggestion | null> {
  const [h1, h2] = await Promise.all([homeOf(db, mine.captain_id), homeOf(db, rival.captain_id)]);
  const mid = h1 && h2 ? { lat: (h1.lat + h2.lat) / 2, lng: (h1.lng + h2.lng) / 2 } : (h1 ?? h2);
  const habits = await habitHours(db, [mine.captain_id, rival.captain_id]);
  const a = habits.get(mine.captain_id) ?? new Set();
  const b = habits.get(rival.captain_id) ?? new Set();
  const { rows } = await db.query<OpenSlot>(
    `${OPEN_SLOTS} AND s.slot_date <= app_now()::date + 7 AND c.sport_id = $1 ORDER BY s.slot_date, s.start_time LIMIT 3000`,
    [mine.sport_id],
  );
  const byGround = new Map<string, { slot: OpenSlot; fit: number }[]>();
  for (const s of rows) {
    const key = `${s.dow}|${s.hour}`;
    const fit = (a.has(key) ? 1 : 0) + (b.has(key) ? 1 : 0) + (s.hour >= 17 && s.hour <= 22 ? 0.5 : 0);
    byGround.set(s.ground_id, [...(byGround.get(s.ground_id) ?? []), { slot: s, fit }]);
  }
  let best: { ground: string; score: number; picks: { slot: OpenSlot; fit: number }[] } | null = null;
  for (const [ground, list] of byGround) {
    const first = list[0]!.slot;
    const d = mid && first.lat !== null && first.lng !== null ? km(mid, { lat: first.lat, lng: first.lng }) : null;
    if (d !== null && d > 15) continue;
    const picks: { slot: OpenSlot; fit: number }[] = [];
    for (const x of [...list].sort((p, q) => q.fit - p.fit || p.slot.slot_date.localeCompare(q.slot.slot_date) || p.slot.start_time.localeCompare(q.slot.start_time))) {
      if (picks.some((p) => p.slot.slot_date === x.slot.slot_date && HOUR(p.slot.start_time) === HOUR(x.slot.start_time))) continue;
      picks.push(x);
      if (picks.length === 3) break;
    }
    if (picks.length < 2 && list.length >= 2) continue;
    const score = picks.reduce((t, p) => t + p.fit, 0) - (d ?? 5) * 0.3;
    if (!best || score > best.score) best = { ground, score, picks };
  }
  if (!best) return null;
  const first = best.picks[0]!.slot;
  return {
    facilityId: best.ground,
    facilityName: first.ground_name,
    area: first.city,
    slots: best.picks.map((p) => {
      const key = `${p.slot.dow}|${p.slot.hour}`;
      const reasons = a.has(key) && b.has(key) ? ['Both captains usually play then'] : a.has(key) || b.has(key) ? ['One captain usually plays then'] : [];
      return toSuggestion(p.slot, reasons, mid);
    }),
  };
}

// ------------------------------------------------------------------ views
interface ChallengeRow {
  challenge_id: string;
  challenger_team_id: string;
  challenged_team_id: string;
  message: string | null;
  proposed_slot_ids: string[];
  chosen_slot_id: string | null;
  status: string;
  challenger_score: number | null;
  challenged_score: number | null;
  result_by_team_id: string | null;
  created_at: Date;
  slot_ended: boolean | null;
  booked_by_captain: boolean | null;
}

async function slotViews(db: Queryable, ids: string[]): Promise<Map<string, SlotSuggestion & { available: boolean }>> {
  if (!ids.length) return new Map();
  const { rows } = await db.query<OpenSlot & { available: boolean }>(
    `SELECT s.slot_id, s.slot_date::text AS slot_date, s.start_time::text AS start_time, s.end_time::text AS end_time, s.price::float AS price,
            extract(isodow FROM s.slot_date)::int AS dow, extract(hour FROM s.start_time)::int AS hour, c.court_id, c.court_name, sp.sport_name,
            g.ground_id, g.ground_name, g.city, g.latitude::float AS lat, g.longitude::float AS lng, NULL AS rule_name,
            (s.status = 'Available' AND (s.slot_date + s.start_time) > app_now()) AS available
       FROM slots s JOIN courts c ON c.court_id = s.court_id JOIN sports sp ON sp.sport_id = c.sport_id JOIN grounds g ON g.ground_id = c.ground_id
      WHERE s.slot_id = ANY($1::bigint[])`,
    [ids],
  );
  return new Map(rows.map((r) => [r.slot_id, { ...toSuggestion(r, []), available: r.available }]));
}

const CHALLENGE_SELECT = `
  SELECT ch.*, (s.slot_date + s.end_time) <= app_now() AS slot_ended,
         EXISTS (SELECT 1 FROM bookings b JOIN teams t ON t.team_id IN (ch.challenger_team_id, ch.challenged_team_id)
                  WHERE b.slot_id = ch.chosen_slot_id AND b.user_id = t.captain_id AND ${liveBooking('b')}) AS booked_by_captain
    FROM team_challenges ch LEFT JOIN slots s ON s.slot_id = ch.chosen_slot_id`;

async function challengeView(db: Queryable, r: ChallengeRow, viewerTeams: Set<string>, teams: Map<string, TeamInfo>) {
  const mineIsChallenger = viewerTeams.has(r.challenger_team_id);
  const myTeam = mineIsChallenger ? r.challenger_team_id : r.challenged_team_id;
  const other = mineIsChallenger ? r.challenged_team_id : r.challenger_team_id;
  const slots = await slotViews(db, [...r.proposed_slot_ids, ...(r.chosen_slot_id ? [r.chosen_slot_id] : [])]);
  const stage =
    r.status === 'accepted'
      ? r.challenger_score !== null
        ? 'result_pending'
        : r.slot_ended
          ? 'awaiting_result'
          : r.booked_by_captain
            ? 'booked'
            : 'awaiting_booking'
      : r.status;
  return {
    id: r.challenge_id,
    direction: mineIsChallenger ? 'outgoing' : 'incoming',
    myTeam: { id: myTeam, name: teams.get(myTeam)?.team_name ?? 'Team' },
    rival: { id: other, name: teams.get(other)?.team_name ?? 'Team', captainName: teams.get(other)?.captain_name ?? '' },
    sport: teams.get(myTeam) ? { id: sportSlug(teams.get(myTeam)!.sport_name), name: teams.get(myTeam)!.sport_name } : null,
    message: r.message,
    status: r.status,
    stage,
    proposedSlots: r.proposed_slot_ids.map((id) => slots.get(id)).filter(Boolean),
    ...(r.chosen_slot_id && slots.get(r.chosen_slot_id) ? { chosenSlot: slots.get(r.chosen_slot_id) } : {}),
    ...(r.challenger_score !== null
      ? {
          result: {
            myScore: mineIsChallenger ? r.challenger_score : r.challenged_score,
            rivalScore: mineIsChallenger ? r.challenged_score : r.challenger_score,
            recordedByMe: r.result_by_team_id !== null && viewerTeams.has(r.result_by_team_id),
          },
        }
      : {}),
    createdAt: r.created_at.toISOString(),
  };
}

const isCaptainOf = (teams: Map<string, TeamInfo>, teamId: string, userId: string) => teams.get(teamId)?.captain_id === userId;

// ------------------------------------------------------------------ routes
export const rivalsRouter = Router();
rivalsRouter.use(requireAuth);

/** My teams' rivals (with a rematch suggestion for each active one) and our challenges. */
rivalsRouter.get('/', async (req, res) => {
  const me = authOf(req).userId;
  const { rows: opt } = await pool.query<{ opt_in: boolean }>('SELECT coalesce(rival_opt_in, true) AS opt_in FROM users WHERE user_id = $1', [me]);
  const optedIn = opt[0]?.opt_in ?? true;
  const mine = await myTeams(pool, me);
  const myIds = mine.map((t) => t.team_id);
  if (!myIds.length) return void res.json({ optedIn, teams: [], rivals: [], challenges: [], blocked: [] });
  await expireChallenges(pool);
  const myEncounters = await encounters(pool, myIds);
  const mutual = await mutualTeamPairs(pool, [...new Set(myEncounters.flatMap((e) => [e.a, e.b]))]);
  const rivalries = rivalriesFrom(myEncounters, await today(pool), mutual).filter((r) => r.tier !== null);
  const { rows: chRows } = await pool.query<ChallengeRow>(
    `${CHALLENGE_SELECT} WHERE (ch.challenger_team_id = ANY($1::bigint[]) OR ch.challenged_team_id = ANY($1::bigint[]))
       AND (ch.status IN ('pending', 'accepted') OR ch.created_at > now() - interval '30 days')
     ORDER BY ch.created_at DESC LIMIT 50`,
    [myIds],
  );
  const allIds = [...new Set([...myIds, ...rivalries.flatMap((r) => [r.a, r.b]), ...chRows.flatMap((c) => [c.challenger_team_id, c.challenged_team_id])])];
  const teams = await teamInfo(pool, allIds);
  const mySet = new Set(myIds);
  const blocks = await blocksOf(pool, myIds);
  const blockedPair = (x: string, y: string) => blocks.some((b) => (b.team_id === x && b.blocked_team_id === y) || (b.team_id === y && b.blocked_team_id === x));
  const rivals = [];
  for (const r of rivalries) {
    const myTeam = mySet.has(r.a) ? r.a : r.b;
    const other = myTeam === r.a ? r.b : r.a;
    const t = teams.get(other);
    const m = teams.get(myTeam);
    if (!t || !m || !t.is_active || !t.opt_in || !optedIn || blockedPair(r.a, r.b)) continue;
    const meFirst = myTeam === r.a;
    const open = chRows.find((c) => ['pending', 'accepted'].includes(c.status) && [c.challenger_team_id, c.challenged_team_id].includes(other) && [c.challenger_team_id, c.challenged_team_id].includes(myTeam));
    const captain = mine.find((x) => x.team_id === myTeam)?.is_captain ?? false;
    rivals.push({
      myTeam: { id: myTeam, name: m.team_name, isCaptain: captain },
      rival: { id: other, name: t.team_name, captainName: t.captain_name, members: t.members },
      sport: { id: sportSlug(t.sport_name), name: t.sport_name },
      tier: r.tier,
      active: r.active,
      record: { wins: meFirst ? r.winsA : r.winsB, losses: meFirst ? r.winsB : r.winsA, draws: r.draws, played: r.played, close: r.close },
      lastPlayed: r.lastDate,
      mutual: r.mutual,
      ...(open ? { openChallengeId: open.challenge_id } : {}),
      ...(captain && r.active && !open ? { suggestion: await suggestRematch(pool, m, t) } : {}),
    });
  }
  await logEvent('rematch_suggestion', 'shown', rivals.filter((r) => 'suggestion' in r && r.suggestion).length);
  const challenges = [];
  for (const c of chRows) challenges.push(await challengeView(pool, c, mySet, teams));
  res.json({
    optedIn,
    teams: mine.map((t) => ({ id: t.team_id, name: teams.get(t.team_id)?.team_name ?? '', isCaptain: t.is_captain })),
    rivals,
    challenges,
    // Only what my own teams blocked: nobody is told that another team blocked them.
    blocked: blocks.filter((b) => mySet.has(b.team_id)).map((b) => ({ teamId: b.team_id, rival: { id: b.blocked_team_id, name: b.blocked_name } })),
  });
});

/** The most active rivalries, platform-wide or at one facility. Only teams whose captains take part. */
rivalsRouter.get('/leaderboard', async (req, res) => {
  const ground = typeof req.query.facility_id === 'string' && req.query.facility_id ? parseId(req.query.facility_id, 'Facility') : null;
  const all = await encounters(pool);
  const here = ground ? all.filter((e) => e.groundId === ground) : all;
  const mutual = await mutualTeamPairs(pool, [...new Set(here.flatMap((e) => [e.a, e.b]))]);
  const list = rivalriesFrom(here, await today(pool), mutual).filter((r) => r.tier !== null && r.active);
  const teams = await teamInfo(pool, [...new Set(list.flatMap((r) => [r.a, r.b]))]);
  const rows = list
    .filter((r) => teams.get(r.a)?.opt_in && teams.get(r.b)?.opt_in && teams.get(r.a)?.is_active && teams.get(r.b)?.is_active)
    .slice(0, 10)
    .map((r, i) => ({
      rank: i + 1,
      teamA: { id: r.a, name: teams.get(r.a)!.team_name },
      teamB: { id: r.b, name: teams.get(r.b)!.team_name },
      sport: teams.get(r.a)!.sport_name,
      played: r.played,
      record: { winsA: r.winsA, winsB: r.winsB, draws: r.draws },
      lastPlayed: r.lastDate,
      tier: r.tier,
      mutual: r.mutual,
    }));
  res.json(rows);
});

/** Pure: a player's pickup-match opponents -> player rivalries (see the note at the top of this file). */
export function playerRivalTier(played: number, mutual: boolean): Tier | null {
  return played >= 5 && mutual ? 'top' : played >= 2 ? 'regular' : played === 1 && mutual ? 'casual' : null;
}

/** My player rivals: people I played against on the other side of saved pickup-match teams. */
rivalsRouter.get('/players', async (req, res) => {
  const me = authOf(req).userId;
  const { rows: opt } = await pool.query<{ opt_in: boolean }>('SELECT coalesce(rival_opt_in, true) AS opt_in FROM users WHERE user_id = $1', [me]);
  if (!(opt[0]?.opt_in ?? true)) return void res.json([]);
  const { rows } = await pool.query<{ user_id: string; name: string; sport_name: string; played: number; last_date: string; mutual: boolean; recent: boolean }>(
    `WITH met AS (
       SELECT o.user_id, s.slot_date, sp.sport_name
         FROM match_players mine
         JOIN match_players o ON o.match_id = mine.match_id AND o.user_id <> mine.user_id
         JOIN matches m ON m.match_id = mine.match_id
         JOIN bookings b ON b.booking_id = m.booking_id
         JOIN slots s ON s.slot_id = b.slot_id
         JOIN courts c ON c.court_id = s.court_id
         JOIN sports sp ON sp.sport_id = c.sport_id
        WHERE mine.user_id = $1 AND m.match_status = 'Completed'
          AND mine.player_status = 'Active' AND o.player_status = 'Active'
          AND mine.team_side IS NOT NULL AND o.team_side IS NOT NULL AND mine.team_side <> o.team_side
     )
     SELECT met.user_id::text, concat_ws(' ', u.first_name, u.last_name) AS name,
            (array_agg(met.sport_name ORDER BY met.slot_date DESC))[1] AS sport_name,
            count(*)::int AS played, max(met.slot_date)::text AS last_date,
            (EXISTS (SELECT 1 FROM player_reviews r WHERE r.reviewer_id = $1 AND r.reviewed_user_id = met.user_id)
             AND EXISTS (SELECT 1 FROM player_reviews r WHERE r.reviewer_id = met.user_id AND r.reviewed_user_id = $1)) AS mutual,
            max(met.slot_date) >= app_now()::date - $2::int AS recent
       FROM met JOIN users u ON u.user_id = met.user_id
      WHERE u.is_active AND coalesce(u.rival_opt_in, true)
      GROUP BY met.user_id, u.first_name, u.last_name`,
    [me, ACTIVE_DAYS],
  );
  const list = rows
    .map((r) => ({ ...r, tier: playerRivalTier(r.played, r.mutual) }))
    .filter((r) => r.tier !== null)
    .sort((x, y) => y.played - x.played || Number(y.mutual) - Number(x.mutual) || y.last_date.localeCompare(x.last_date))
    .slice(0, 20)
    .map((r) => ({ player: { id: r.user_id, name: r.name }, sport: r.sport_name, played: r.played, lastPlayed: r.last_date, tier: r.tier, active: r.recent, mutual: r.mutual }));
  res.json(list);
});

rivalsRouter.put('/opt-in', async (req, res) => {
  const { optIn } = z.object({ optIn: z.boolean() }).parse(req.body);
  await pool.query('UPDATE users SET rival_opt_in = $2, updated_at = CURRENT_TIMESTAMP WHERE user_id = $1', [authOf(req).userId, optIn]);
  res.json({ optedIn: optIn });
});

const teamPair = z.object({ teamId: z.union([z.string(), z.number()]).transform(String), rivalTeamId: z.union([z.string(), z.number()]).transform(String) }).strict();

/** The captain of `teamId` blocks a rival: no more challenges either way, and challenges not yet accepted are closed. */
rivalsRouter.post('/blocks', async (req, res) => {
  const me = authOf(req).userId;
  const body = teamPair.parse(req.body);
  const team = parseId(body.teamId, 'Team');
  const rival = parseId(body.rivalTeamId, 'Team');
  if (team === rival) throw badRequest('A team can’t block itself.');
  await withTransaction(async (db) => {
    const teams = await teamInfo(db, [team, rival]);
    if (!teams.has(team) || !teams.has(rival)) throw notFound('That team no longer exists.');
    if (!isCaptainOf(teams, team, me)) throw forbidden('Only the team captain can block a rival.');
    await db.query('INSERT INTO rival_blocks (team_id, blocked_team_id, blocked_by) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [team, rival, me]);
    await db.query(
      `UPDATE team_challenges SET status = CASE WHEN challenged_team_id = $1 THEN 'declined' ELSE 'cancelled' END, responded_at = now()
        WHERE status = 'pending' AND ((challenger_team_id = $1 AND challenged_team_id = $2) OR (challenger_team_id = $2 AND challenged_team_id = $1))`,
      [team, rival],
    );
  });
  res.status(201).json({ success: true });
});

rivalsRouter.delete('/blocks/:teamId/:rivalTeamId', async (req, res) => {
  const me = authOf(req).userId;
  const team = parseId(req.params.teamId, 'Team');
  const rival = parseId(req.params.rivalTeamId, 'Team');
  if (!isCaptainOf(await teamInfo(pool, [team]), team, me)) throw forbidden('Only the team captain can unblock a rival.');
  await pool.query('DELETE FROM rival_blocks WHERE team_id = $1 AND blocked_team_id = $2', [team, rival]);
  res.json({ success: true });
});

const slotIds = z.array(z.union([z.string(), z.number()]).transform(String)).min(1, 'Choose at least one time.').max(3, 'Offer at most three times.');

async function checkSlots(db: Queryable, ids: string[], sportId: number): Promise<void> {
  const clean = ids.map((id) => parseId(id, 'Slot'));
  const { rows } = await db.query<{ slot_id: string }>(`${OPEN_SLOTS} AND s.slot_id = ANY($1::bigint[]) AND c.sport_id = $2`, [clean, sportId]);
  if (rows.length !== new Set(clean).size) throw conflict('One of those times is no longer available. Pick again.');
}

async function createChallenge(db: Queryable, me: string, fromTeam: string, toTeam: string, ids: string[], message: string | null) {
  const teams = await teamInfo(db, [fromTeam, toTeam]);
  const from = teams.get(fromTeam);
  const to = teams.get(toTeam);
  if (!from || !to) throw notFound('That team no longer exists.');
  if (from.captain_id !== me) throw forbidden('Only the team captain can send a challenge.');
  if (!from.is_active || !to.is_active) throw conflict('Both teams must be active.');
  if (from.sport_id !== to.sport_id) throw badRequest('The teams play different sports.');
  if (!to.opt_in) throw conflict('That team’s captain has turned rival challenges off.');
  const { rows: opt } = await db.query<{ opt_in: boolean }>('SELECT coalesce(rival_opt_in, true) AS opt_in FROM users WHERE user_id = $1', [me]);
  if (!opt[0]?.opt_in) throw conflict('Turn rivals on in your settings to send challenges.');
  const blocks = (await blocksOf(db, [fromTeam])).filter((b) => [b.team_id, b.blocked_team_id].includes(toTeam));
  if (blocks.some((b) => b.team_id === fromTeam)) throw conflict('Your team blocked this team. Unblock it to send a challenge.');
  if (blocks.length) throw conflict('That team isn’t taking challenges from yours.');
  const met = (await encounters(db, [fromTeam])).some((e) => [e.a, e.b].includes(toTeam));
  if (!met) throw conflict('You can challenge teams you’ve played before.');
  await checkSlots(db, ids, from.sport_id);
  try {
    const { rows } = await db.query<{ challenge_id: string }>(
      `INSERT INTO team_challenges (challenger_team_id, challenged_team_id, proposed_by, message, proposed_slot_ids) VALUES ($1, $2, $3, $4, $5::bigint[]) RETURNING challenge_id`,
      [fromTeam, toTeam, me, message, ids],
    );
    await sendOnce(to.captain_id, 'rematch_challenge', rows[0]!.challenge_id, {
      type: 'match',
      title: 'Rematch challenge received',
      message: `${from.team_name} has challenged ${to.team_name} to a rematch. Pick a time or decline.`,
      link: '/rivals',
    }, db);
    return rows[0]!.challenge_id;
  } catch (error) {
    if ((error as { code?: string }).code === '23505') throw conflict('There’s already an open challenge between these teams.');
    throw error;
  }
}

rivalsRouter.post('/challenges', async (req, res) => {
  const me = authOf(req).userId;
  const body = z.object({ teamId: z.union([z.string(), z.number()]).transform(String), rivalTeamId: z.union([z.string(), z.number()]).transform(String), slotIds, message: z.string().trim().max(300).optional() }).parse(req.body);
  const id = await withTransaction((db) => createChallenge(db, me, parseId(body.teamId, 'Team'), parseId(body.rivalTeamId, 'Team'), body.slotIds, body.message || null));
  await logEvent('rematch_challenge', 'sent');
  res.status(201).json({ id });
});

const actionBody = z.discriminatedUnion('action', [
  z.object({ action: z.literal('accept'), slotId: z.union([z.string(), z.number()]).transform(String) }),
  z.object({ action: z.literal('decline') }),
  z.object({ action: z.literal('cancel') }),
  z.object({ action: z.literal('counter'), slotIds, message: z.string().trim().max(300).optional() }),
  z.object({ action: z.literal('result'), myScore: z.number().int().min(0).max(99), rivalScore: z.number().int().min(0).max(99) }),
  z.object({ action: z.literal('confirm') }),
  z.object({ action: z.literal('dispute') }),
]);

rivalsRouter.patch('/challenges/:id', async (req, res) => {
  const me = authOf(req).userId;
  const id = parseId(req.params.id, 'Challenge');
  const body = actionBody.parse(req.body);
  await withTransaction(async (db) => {
    const { rows } = await db.query<ChallengeRow>(`${CHALLENGE_SELECT} WHERE ch.challenge_id = $1 FOR UPDATE OF ch`, [id]);
    const c = rows[0];
    if (!c) throw notFound('That challenge no longer exists.');
    const teams = await teamInfo(db, [c.challenger_team_id, c.challenged_team_id]);
    const challenger = teams.get(c.challenger_team_id)!;
    const challenged = teams.get(c.challenged_team_id)!;
    const iAmChallenger = isCaptainOf(teams, c.challenger_team_id, me);
    const iAmChallenged = isCaptainOf(teams, c.challenged_team_id, me);
    if (!iAmChallenger && !iAmChallenged) throw notFound('That challenge no longer exists.');
    const notify = (to: string, title: string, message: string) => sendOnce(to, `challenge_${body.action}`, `${id}:${Date.now()}`, { type: 'match', title, message, link: '/rivals' }, db);

    switch (body.action) {
      case 'accept': {
        if (!iAmChallenged) throw forbidden('Only the challenged team’s captain can accept.');
        if (c.status !== 'pending') throw conflict(`This challenge is already ${c.status}.`);
        const slot = parseId(body.slotId, 'Slot');
        if (!c.proposed_slot_ids.includes(slot)) throw badRequest('Choose one of the offered times.');
        await checkSlots(db, [slot], challenger.sport_id);
        await db.query(`UPDATE team_challenges SET status = 'accepted', chosen_slot_id = $2, responded_at = now() WHERE challenge_id = $1`, [id, slot]);
        await notify(challenger.captain_id, 'Rematch accepted', `${challenged.team_name} accepted your rematch. Book the court so nobody else takes it.`);
        await logEvent('rematch_challenge', 'accepted');
        break;
      }
      case 'decline':
        if (!iAmChallenged) throw forbidden('Only the challenged team’s captain can decline.');
        if (c.status !== 'pending') throw conflict(`This challenge is already ${c.status}.`);
        await db.query(`UPDATE team_challenges SET status = 'declined', responded_at = now() WHERE challenge_id = $1`, [id]);
        await notify(challenger.captain_id, 'Rematch declined', `${challenged.team_name} declined your rematch challenge.`);
        await logEvent('rematch_challenge', 'declined');
        break;
      case 'counter':
        if (!iAmChallenged) throw forbidden('Only the challenged team’s captain can suggest other times.');
        if (c.status !== 'pending') throw conflict(`This challenge is already ${c.status}.`);
        await db.query(`UPDATE team_challenges SET status = 'declined', responded_at = now() WHERE challenge_id = $1`, [id]);
        await createChallenge(db, me, c.challenged_team_id, c.challenger_team_id, body.slotIds, body.message || 'Can we play at one of these times instead?');
        break;
      case 'cancel':
        if (!iAmChallenger) throw forbidden('Only the captain who sent the challenge can cancel it.');
        if (!['pending', 'accepted'].includes(c.status) || c.challenger_score !== null) throw conflict('This challenge can’t be cancelled now.');
        await db.query(`UPDATE team_challenges SET status = 'cancelled', responded_at = now() WHERE challenge_id = $1`, [id]);
        await notify(challenged.captain_id, 'Rematch cancelled', `${challenger.team_name} cancelled the rematch.`);
        break;
      case 'result': {
        if (c.status !== 'accepted') throw conflict('Results can be recorded for accepted rematches.');
        if (!c.slot_ended) throw new HttpError(422, 'Record the score after the game.');
        if (!c.booked_by_captain) throw new HttpError(422, 'Neither captain booked the court for this rematch, so it can’t count.');
        const [cs, ds] = iAmChallenger ? [body.myScore, body.rivalScore] : [body.rivalScore, body.myScore];
        await db.query(
          `UPDATE team_challenges SET challenger_score = $2, challenged_score = $3, result_by_team_id = $4 WHERE challenge_id = $1`,
          [id, cs, ds, iAmChallenger ? c.challenger_team_id : c.challenged_team_id],
        );
        const other = iAmChallenger ? challenged : challenger;
        await notify(other.captain_id, 'Confirm the rematch score', `The other captain recorded ${iAmChallenger ? challenger.team_name : challenged.team_name} ${body.myScore}–${body.rivalScore}. Confirm it or say it’s wrong.`);
        break;
      }
      case 'confirm':
      case 'dispute': {
        if (c.status !== 'accepted' || c.challenger_score === null) throw conflict('There’s no score waiting to be confirmed.');
        const recordedByMe = (c.result_by_team_id === c.challenger_team_id && iAmChallenger) || (c.result_by_team_id === c.challenged_team_id && iAmChallenged);
        if (recordedByMe) throw forbidden('The other captain confirms the score you recorded.');
        if (body.action === 'confirm') {
          await db.query(`UPDATE team_challenges SET status = 'played', result_confirmed_at = now() WHERE challenge_id = $1`, [id]);
        } else {
          await db.query(`UPDATE team_challenges SET challenger_score = NULL, challenged_score = NULL, result_by_team_id = NULL WHERE challenge_id = $1`, [id]);
        }
        const other = iAmChallenger ? challenged : challenger;
        await notify(other.captain_id, body.action === 'confirm' ? 'Rematch result confirmed' : 'Rematch score disputed', body.action === 'confirm' ? 'The result now counts in your head-to-head record.' : 'The other captain says the score was wrong. Record it again.');
        break;
      }
    }
  });
  res.json({ success: true });
});

/** Pending challenges whose times have all gone, and accepted ones whose court was never booked before the game. */
export async function expireChallenges(db: Queryable = pool): Promise<void> {
  await db.query(
    `UPDATE team_challenges ch SET status = 'expired', responded_at = now()
      WHERE ch.status = 'pending'
        AND NOT EXISTS (SELECT 1 FROM slots s WHERE s.slot_id = ANY(ch.proposed_slot_ids) AND s.status = 'Available' AND (s.slot_date + s.start_time) > app_now())`,
  );
  await db.query(
    `UPDATE team_challenges ch SET status = 'expired', responded_at = now()
       FROM slots s
      WHERE s.slot_id = ch.chosen_slot_id AND ch.status = 'accepted' AND (s.slot_date + s.start_time) <= app_now()
        AND NOT EXISTS (SELECT 1 FROM bookings b JOIN teams t ON t.team_id IN (ch.challenger_team_id, ch.challenged_team_id)
                         WHERE b.slot_id = ch.chosen_slot_id AND b.user_id = t.captain_id AND ${liveBooking('b')})`,
  );
}
