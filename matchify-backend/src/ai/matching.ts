import { Router, type Request } from 'express';
import { z } from 'zod';
import { authOf, requireAuth, requireRole } from '../auth/middleware.js';
import { pool, withTransaction, type Queryable } from '../db.js';
import { badRequest, conflict, forbidden, HttpError, notFound } from '../errors.js';
import { balanceTeams, describeSplit, pairKey, rate, type BalancePlayer, type PairHistory } from './teamBalance.js';
import { parseId } from '../venues/access.js';
import { describe } from '../bookings/actions.js';
import { loadMatchRow, matchDetail } from '../matches/view.js';
import { notifyMatch } from '../matches/routes.js';
import { clashFor, clashMessage } from '../matches/availability.js';
import { km } from './suggestions.js';
import { logEvent, sendOnce } from './notify.js';
import { liveBooking } from '../bookings/eligibility.js';

/*
 * Smart player matching (proposal 6.5 and "Player Match Quality Scoring" in 6.14): when a match has open spots, rank
 * players who could fill them with a weighted score:
 *   location 0.25 (within 5 km = 1, within 10 km = 0.5, further = 0) · skill 0.30 (same level = 1, one apart = 0.7, two
 *   apart = 0.3) · availability 0.25 (usually plays at that day and hour = 1, otherwise 0.5; busy then = left out) ·
 *   reliability 0.20 (score / 100, from recorded attendance).
 * Missing data is never filled in: no attendance record yet, no skill level or no known location each get a neutral
 * value for ranking and are flagged in `notes`, never turned into a reason. Playing together before (with the organizer
 * or anyone already in) is shown and breaks ties. Distances are rounded to whole km so a home can't be pinpointed.
 * Only players who play the sport (in their profile or from their bookings), aren't already in or asked, and are free
 * then. The organizer invites from the list; the top matches also get a "match found" notification.
 */

import { reliabilityValue, WEIGHTS, MATCH_FOUND_DAILY_PER_USER, MATCH_FOUND_MAX, MATCH_FOUND_MIN_SCORE, reliabilityTier, type ReliabilityTier } from './matchingConfig.js';
export { WEIGHTS, MATCH_FOUND_MAX, MATCH_FOUND_MIN_SCORE };
const TIER: Record<string, number> = { beginner: 0, intermediate: 1, advanced: 2, expert: 3 };
const MAX_PENDING_PER_SPOT = 2;

export interface Candidate {
  userId: string;
  name: string;
  skillLevel: string | null;
  /** Coarse reliability band (New when there is no attendance record). The organizer never gets the score itself. */
  reliabilityTier: ReliabilityTier;
  /** Whole km from the venue (0 = under 1 km); null when the player's area isn't known. */
  distanceKm: number | null;
  score: number;
  /** score as a percentage, for display. */
  compatibility: number;
  breakdown: { location: number; skill: number; availability: number; reliability: number };
  /** Why they fit, each backed by data. */
  reasons: string[];
  /** What isn't known about them (shown so a neutral value isn't mistaken for a fact). */
  notes: string[];
  /** Past matches played with the organizer or someone already in this match. */
  playedTogether: number;
}

export function skillScore(matchLevel: string | null, playerLevel: string | null): number {
  if (!matchLevel || !(matchLevel.toLowerCase() in TIER)) return 1; // "any level"
  if (!playerLevel || !(playerLevel.toLowerCase() in TIER)) return 0.5;
  const diff = Math.abs(TIER[matchLevel.toLowerCase()]! - TIER[playerLevel.toLowerCase()]!);
  return diff === 0 ? 1 : diff === 1 ? 0.7 : diff === 2 ? 0.3 : 0;
}

export const locationScore = (d: number | null) => (d === null ? 0.25 : d <= 5 ? 1 : d <= 10 ? 0.5 : 0);

export async function rankCandidates(matchId: string, limit = 10, db: Queryable = pool): Promise<Candidate[]> {
  const { rows } = await db.query<{
    user_id: string; name: string; skill: string | null; rel_score: number; attended: number; no_shows: number; played_together: number; habit: boolean;
    home_lat: number | null; home_lng: number | null; venue_lat: number | null; venue_lng: number | null; match_skill: string | null;
  }>(
    `WITH m AS (
       SELECT mt.match_id, mt.skill_level, mt.creator_id, s.slot_date, s.start_time, s.end_time, c.sport_id,
              extract(isodow FROM s.slot_date)::int AS dow, extract(hour FROM s.start_time)::int AS hour,
              g.latitude::float AS lat, g.longitude::float AS lng
         FROM matches mt JOIN bookings b ON b.booking_id = mt.booking_id JOIN slots s ON s.slot_id = b.slot_id
         JOIN courts c ON c.court_id = s.court_id JOIN grounds g ON g.ground_id = c.ground_id
        WHERE mt.match_id = $1
     ), players AS (
       SELECT DISTINCT u.user_id FROM users u
         JOIN user_roles ur ON ur.user_id = u.user_id JOIN roles r ON r.role_id = ur.role_id
        WHERE u.is_active AND NOT coalesce(u.is_simulated, false)
          AND lower(replace(r.role_name, ' ', '')) IN ('player', 'teamcaptain', 'captain')
     ), plays AS (
       SELECT p.user_id,
              (SELECT ps.skill_level FROM player_sports ps, m WHERE ps.user_id = p.user_id AND ps.sport_id = m.sport_id) AS sport_skill
         FROM players p, m
        WHERE EXISTS (SELECT 1 FROM player_sports ps WHERE ps.user_id = p.user_id AND ps.sport_id = m.sport_id)
           OR EXISTS (SELECT 1 FROM bookings b JOIN slots s ON s.slot_id = b.slot_id JOIN courts c ON c.court_id = s.court_id
                       WHERE b.user_id = p.user_id AND c.sport_id = m.sport_id AND ${liveBooking('b')}
                         AND s.slot_date >= app_now()::date - 180)
     )
     SELECT u.user_id, concat_ws(' ', u.first_name, u.last_name) AS name, coalesce(pl.sport_skill, u.skill_level) AS skill,
            rb.score AS rel_score, rb.attended, rb.no_shows, m.skill_level AS match_skill,
            (SELECT count(DISTINCT mx.match_id)::int
               FROM match_players a JOIN matches mx ON mx.match_id = a.match_id
               JOIN match_players b2 ON b2.match_id = a.match_id AND b2.player_status = 'Active' AND b2.user_id <> u.user_id
              WHERE a.user_id = u.user_id AND a.player_status = 'Active' AND mx.match_id <> m.match_id AND mx.match_status <> 'Cancelled'
                AND (b2.user_id = m.creator_id
                     OR b2.user_id IN (SELECT cur.user_id FROM match_players cur WHERE cur.match_id = m.match_id AND cur.player_status = 'Active'))) AS played_together, m.lat AS venue_lat, m.lng AS venue_lng,
            coalesce(u.latitude::float, fav.lat) AS home_lat, coalesce(u.longitude::float, fav.lng) AS home_lng,
            EXISTS (SELECT 1 FROM bookings b JOIN slots s ON s.slot_id = b.slot_id
                     WHERE b.user_id = u.user_id AND ${liveBooking('b')}
                       AND s.slot_date >= app_now()::date - 120 AND extract(isodow FROM s.slot_date) = m.dow
                       AND abs(extract(hour FROM s.start_time) - m.hour) <= 1) AS habit
       FROM plays pl
       JOIN users u ON u.user_id = pl.user_id
       CROSS JOIN m
       CROSS JOIN LATERAL reliability_breakdown(u.user_id) rb
       LEFT JOIN LATERAL (
         SELECT g.latitude::float AS lat, g.longitude::float AS lng
           FROM bookings b JOIN slots s ON s.slot_id = b.slot_id JOIN courts c ON c.court_id = s.court_id JOIN grounds g ON g.ground_id = c.ground_id
          WHERE b.user_id = u.user_id AND g.latitude IS NOT NULL AND ${liveBooking('b')}
          GROUP BY g.ground_id ORDER BY count(*) DESC LIMIT 1
       ) fav ON true
      WHERE u.user_id <> m.creator_id
        -- paused for repeated no-shows (6.8 penalty ladder): not suggested
        AND NOT EXISTS (SELECT 1 FROM penalty_log p WHERE p.user_id = u.user_id AND p.reason LIKE 'suspension:%'
                          AND p.created_at + make_interval(days => split_part(p.reason, ':', 2)::int) > now()
                          AND NOT EXISTS (SELECT 1 FROM penalty_log r WHERE r.user_id = p.user_id AND r.reason = 'revoked:' || p.log_id))
        AND NOT EXISTS (SELECT 1 FROM match_players mp WHERE mp.match_id = m.match_id AND mp.user_id = u.user_id AND mp.player_status = 'Active')
        AND NOT EXISTS (SELECT 1 FROM join_requests jr WHERE jr.match_id = m.match_id AND jr.user_id = u.user_id AND jr.request_status IN ('Pending', 'Rejected'))
        AND NOT EXISTS (SELECT 1 FROM match_invitations mi WHERE mi.match_id = m.match_id AND mi.user_id = u.user_id AND mi.status IN ('pending', 'declined'))
        -- busy then: their own booking, or a match they play in, overlapping this one
        AND NOT EXISTS (SELECT 1 FROM bookings b JOIN slots s ON s.slot_id = b.slot_id
                         WHERE b.user_id = u.user_id AND ${liveBooking('b')}
                           AND s.slot_date = m.slot_date AND s.start_time < m.end_time AND m.start_time < s.end_time)
        AND NOT EXISTS (SELECT 1 FROM match_players mp JOIN matches mt ON mt.match_id = mp.match_id JOIN bookings b ON b.booking_id = mt.booking_id
                          JOIN slots s ON s.slot_id = b.slot_id
                         WHERE mp.user_id = u.user_id AND mp.player_status = 'Active' AND mt.match_status IN ('Open', 'Full')
                           AND s.slot_date = m.slot_date AND s.start_time < m.end_time AND m.start_time < s.end_time)`,
    [matchId],
  );
  const exact = new Map<string, number>();
  const scored = rows.map((r): Candidate => {
    const d = r.venue_lat !== null && r.venue_lng !== null && r.home_lat !== null && r.home_lng !== null ? km({ lat: r.venue_lat, lng: r.venue_lng }, { lat: r.home_lat, lng: r.home_lng }) : null;
    const marked = r.attended + r.no_shows;
    const reliability = marked > 0 ? Math.round(Number(r.rel_score)) : null;
    if (reliability !== null) exact.set(r.user_id, reliability);
    const breakdown = {
      location: locationScore(d),
      skill: skillScore(r.match_skill, r.skill),
      availability: r.habit ? 1 : 0.5,
      // By tier (matchingConfig.ts); no attendance record yet sits in the middle, not at a new account's 80.
      reliability: reliabilityValue(reliability),
    };
    const score =
      WEIGHTS.location * breakdown.location + WEIGHTS.skill * breakdown.skill + WEIGHTS.availability * breakdown.availability + WEIGHTS.reliability * breakdown.reliability;
    const near = d === null ? null : d < 1 ? 0 : Math.round(d);
    const reasons: string[] = [];
    const notes: string[] = [];
    if (r.match_skill && r.skill && breakdown.skill === 1) reasons.push(`Plays at ${r.skill} level, as this match asks`);
    else if (r.match_skill && r.skill && breakdown.skill >= 0.7) reasons.push(`${r.skill} level, one step from ${r.match_skill}`);
    if (!r.skill) notes.push('Skill level not set');
    if (near !== null && near <= 5) reasons.push(near === 0 ? 'Under 1 km from the venue' : `About ${near} km from the venue`);
    if (near === null) notes.push('Area not known, so distance can’t be worked out');
    reasons.push('Free at this time: no other booking or match');
    if (r.habit) reasons.push('Usually plays on this day and time');
    if (reliability !== null && reliability >= 85) reasons.push('Reliable: rarely misses a game');
    if (reliability === null) notes.push('New player: no attendance record yet');
    if (r.played_together > 0) reasons.push(`Has played with you or your players ${r.played_together === 1 ? 'once' : `${r.played_together} times`}`);
    return {
      userId: r.user_id, name: r.name, skillLevel: r.skill, reliabilityTier: reliabilityTier(reliability), distanceKm: near,
      score: Math.round(score * 1000) / 1000, compatibility: Math.round(score * 100), breakdown, reasons, notes, playedTogether: r.played_together,
    };
  });
  // The exact score only breaks ties here; it is not part of what the organizer receives.
  return scored
    .sort((a, b) => b.score - a.score || b.playedTogether - a.playedTogether || (exact.get(b.userId) ?? -1) - (exact.get(a.userId) ?? -1) || a.name.localeCompare(b.name) || Number(a.userId) - Number(b.userId))
    .slice(0, limit);
}

/** Smart notification: tell the best-matched players nearby that a match with open spots needs them. */

export async function notifyMatchFound(matchId: string): Promise<number> {
  const m = await loadMatchRow(matchId, '0');
  if (m.lifecycle !== 'scheduled' || m.players_count >= m.max_players || m.approval_status !== 'approved') return 0;
  const candidates = (await rankCandidates(matchId, 20)).filter((c) => c.score >= MATCH_FOUND_MIN_SCORE).slice(0, MATCH_FOUND_MAX);
  let sent = 0;
  for (const c of candidates) {
    const ok = await sendOnce(c.userId, 'match_found', matchId, {
      type: 'suggestion',
      title: 'A match near you needs players',
      message: `${m.title}: ${m.sport_name}, ${describe(m)}. ${m.max_players - m.players_count} ${m.max_players - m.players_count === 1 ? 'spot' : 'spots'} left.`,
      matchId,
      dailyLimit: MATCH_FOUND_DAILY_PER_USER,
    });
    if (ok) sent++;
  }
  if (sent) await logEvent('match_found', 'sent', sent);
  return sent;
}

// ------------------------------------------------------------------ routes
export const matchInvitationsRouter = Router();
matchInvitationsRouter.use(requireAuth);
const PLAYERS = ['player', 'team_captain'] as const;

matchInvitationsRouter.get('/invitations/mine', async (req, res) => {
  const me = authOf(req).userId;
  const { rows } = await pool.query<{ invitation_id: string; match_id: string; created_at: Date; invited_by_name: string }>(
    `SELECT mi.invitation_id, mi.match_id, mi.created_at, concat_ws(' ', u.first_name, u.last_name) AS invited_by_name
       FROM match_invitations mi JOIN users u ON u.user_id = mi.invited_by
       JOIN matches m ON m.match_id = mi.match_id JOIN bookings b ON b.booking_id = m.booking_id JOIN slots s ON s.slot_id = b.slot_id
      WHERE mi.user_id = $1 AND mi.status = 'pending' AND m.match_status IN ('Open', 'Full') AND (s.slot_date + s.start_time) > app_now()
      ORDER BY s.slot_date, s.start_time`,
    [me],
  );
  const out = [];
  for (const r of rows) {
    out.push({ id: r.invitation_id, invitedBy: r.invited_by_name, createdAt: r.created_at.toISOString(), match: await matchDetail(r.match_id, me) });
  }
  res.json(out);
});

matchInvitationsRouter.get('/:id/suggested-players', async (req, res) => {
  const me = authOf(req).userId;
  const id = parseId(req.params.id, 'Match');
  const m = await loadMatchRow(id, me);
  if (m.relation !== 'organizer') throw forbidden('Only the organizer sees suggested players.');
  const { rows: pend } = await pool.query<{ invites: number; requests: number }>(
    `SELECT (SELECT count(*)::int FROM match_invitations WHERE match_id = $1 AND status = 'pending') AS invites,
            (SELECT count(*)::int FROM join_requests WHERE match_id = $1 AND request_status = 'Pending') AS requests`,
    [id],
  );
  const spotsLeft = Math.max(0, m.max_players - m.players_count);
  // How far the booking is from a full team, so the organizer knows how many more to ask.
  const completion = {
    maxPlayers: m.max_players,
    players: m.players_count,
    spotsLeft,
    pendingInvitations: pend[0]!.invites,
    pendingRequests: pend[0]!.requests,
    canInviteMore: m.lifecycle === 'scheduled' && spotsLeft > 0 && pend[0]!.invites < spotsLeft * MAX_PENDING_PER_SPOT,
  };
  if (m.lifecycle !== 'scheduled' || spotsLeft === 0) return void res.json({ players: [], weights: WEIGHTS, spotsLeft, completion });
  const players = await rankCandidates(id, 10);
  await logEvent('player_suggestions', 'shown', players.length ? 1 : 0);
  res.json({ players, weights: WEIGHTS, spotsLeft, completion });
});

matchInvitationsRouter.post('/:id/invitations', async (req, res) => {
  const me = authOf(req).userId;
  const id = parseId(req.params.id, 'Match');
  const { userId } = z.object({ userId: z.union([z.string(), z.number()]).transform(String) }).parse(req.body);
  const invitee = parseId(userId, 'Player');
  await withTransaction(async (db) => {
    await db.query('SELECT 1 FROM matches WHERE match_id = $1 FOR UPDATE', [id]);
    const m = await loadMatchRow(id, me, db);
    if (m.relation !== 'organizer') throw forbidden('Only the organizer can invite players.');
    if (m.lifecycle !== 'scheduled') throw conflict('This match is no longer open.');
    const spots = m.max_players - m.players_count;
    if (spots <= 0) throw conflict('This match is full.');
    const { rows: pend } = await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM match_invitations WHERE match_id = $1 AND status = 'pending'`, [id]);
    if (pend[0]!.n >= spots * MAX_PENDING_PER_SPOT) throw conflict(`You’ve invited enough people for the ${spots} ${spots === 1 ? 'spot' : 'spots'} left. Wait for replies first.`);
    // Only someone the suggestions would show: plays the sport, is free then, hasn't been asked or declined.
    const eligible = (await rankCandidates(id, 500, db)).find((c) => c.userId === invitee);
    if (!eligible) throw conflict('That player can’t be invited: they may be busy then, already asked, or not play this sport.');
    await db.query(`INSERT INTO match_invitations (match_id, user_id, invited_by, match_score) VALUES ($1, $2, $3, $4)`, [id, invitee, me, eligible.score]);
    await notifyMatch(db, invitee, 'match', 'You’re invited to a match', `${m.organizer_name} invited you to ${m.title} (${m.sport_name}, ${describe(m)}).`, id);
  });
  await logEvent('match_invitation', 'sent');
  res.status(201).json(await matchDetail(id, me));
});

/** The invitee accepts (joins, if there's still a spot) or declines. */
matchInvitationsRouter.patch('/invitations/:invitationId', requireRole(...PLAYERS), async (req, res) => {
  const me = authOf(req).userId;
  const invitationId = parseId(req.params.invitationId, 'Invitation');
  const { status } = z.object({ status: z.enum(['accepted', 'declined'], { error: 'Choose accept or decline.' }) }).parse(req.body);
  const matchId = await withTransaction(async (db) => {
    const { rows } = await db.query<{ match_id: string; user_id: string; status: string }>('SELECT match_id, user_id, status FROM match_invitations WHERE invitation_id = $1 FOR UPDATE', [invitationId]);
    const inv = rows[0];
    if (!inv || inv.user_id !== me) throw notFound('That invitation no longer exists.');
    if (inv.status !== 'pending') throw conflict(`This invitation was already ${inv.status}.`);
    await db.query('SELECT 1 FROM matches WHERE match_id = $1 FOR UPDATE', [inv.match_id]);
    const m = await loadMatchRow(inv.match_id, me, db);
    if (m.lifecycle !== 'scheduled') {
      await db.query(`UPDATE match_invitations SET status = 'expired', responded_at = now() WHERE invitation_id = $1`, [invitationId]);
      throw conflict('This match is no longer open.');
    }
    if (status === 'accepted') {
      if (m.players_count >= m.max_players) throw conflict('Sorry, the match filled up before you accepted.');
      // Re-checked now against other matches and the player's own bookings, not as it was when invited.
      const clash = await clashFor(db, me, m);
      if (clash) throw conflict(clashMessage(clash, 'you'));
      await db.query(
        `INSERT INTO match_players (match_id, user_id, is_captain, player_status) VALUES ($1, $2, false, 'Active')
         ON CONFLICT (match_id, user_id) DO UPDATE SET player_status = 'Active', joined_at = CURRENT_TIMESTAMP`,
        [m.match_id, me],
      );
      // An open join request from the same player is now moot.
      await db.query(`UPDATE join_requests SET request_status = 'Accepted', responded_at = CURRENT_TIMESTAMP WHERE match_id = $1 AND user_id = $2 AND request_status = 'Pending'`, [m.match_id, me]);
    }
    await db.query(`UPDATE match_invitations SET status = $2, responded_at = now() WHERE invitation_id = $1`, [invitationId, status]);
    const { rows: who } = await db.query<{ name: string }>(`SELECT concat_ws(' ', first_name, last_name) AS name FROM users WHERE user_id = $1`, [me]);
    await notifyMatch(db, m.creator_id, 'match', status === 'accepted' ? 'Invitation accepted' : 'Invitation declined', `${who[0]!.name} ${status === 'accepted' ? 'joined' : 'can’t make'} ${m.title}.`, m.match_id);
    return m.match_id;
  });
  await logEvent('match_invitation', status === 'accepted' ? 'accepted' : 'declined');
  res.json(await matchDetail(matchId, me));
});

/** The organizer withdraws an invitation nobody has answered. */
matchInvitationsRouter.delete('/invitations/:invitationId', async (req, res) => {
  const me = authOf(req).userId;
  const invitationId = parseId(req.params.invitationId, 'Invitation');
  const { rows } = await pool.query<{ match_id: string; status: string; creator_id: string }>(
    `SELECT mi.match_id, mi.status, m.creator_id FROM match_invitations mi JOIN matches m ON m.match_id = mi.match_id WHERE mi.invitation_id = $1`,
    [invitationId],
  );
  const inv = rows[0];
  if (!inv || inv.creator_id !== me) throw notFound('That invitation no longer exists.');
  if (inv.status !== 'pending') throw new HttpError(409, `This invitation was already ${inv.status}.`);
  await pool.query(`UPDATE match_invitations SET status = 'cancelled', responded_at = now() WHERE invitation_id = $1 AND status = 'pending'`, [invitationId]);
  res.json(await matchDetail(inv.match_id, me));
});

// ------------------------------------------------------------------ team balancing (Phase 7)
/** The match's confirmed players with what balancing may use: their level for this sport and peer ratings. */
async function balancePlayers(matchId: string, db: Queryable = pool): Promise<BalancePlayer[]> {
  const { rows } = await db.query<{ user_id: string; name: string; skill: string | null; reviews: number; avg: string | null }>(
    `SELECT u.user_id::text, concat_ws(' ', u.first_name, u.last_name) AS name,
            (SELECT ps.skill_level FROM player_sports ps
               JOIN courts c ON c.sport_id = ps.sport_id JOIN slots s ON s.court_id = c.court_id JOIN bookings b ON b.slot_id = s.slot_id
              WHERE b.booking_id = m.booking_id AND ps.user_id = u.user_id) AS skill,
            (SELECT count(*)::int FROM player_reviews pr WHERE pr.reviewed_user_id = u.user_id) AS reviews,
            (SELECT avg(pr.rating) FROM player_reviews pr WHERE pr.reviewed_user_id = u.user_id) AS avg
       FROM match_players mp JOIN matches m ON m.match_id = mp.match_id JOIN users u ON u.user_id = mp.user_id
      WHERE mp.match_id = $1 AND mp.player_status = 'Active'`,
    [matchId],
  );
  return rows.map((r) => ({ userId: r.user_id, name: r.name, skillLevel: r.skill, reviews: r.reviews, averageRating: r.avg === null ? null : Number(r.avg) }));
}

/**
 * Which of these players were on the same team in earlier saved matches (not this one, not cancelled), and how often.
 * Only players who were in the team when it was saved count (someone who rejoined later wasn't placed by it).
 */
async function pairHistory(matchId: string, userIds: string[], db: Queryable = pool): Promise<PairHistory> {
  if (userIds.length < 2) return new Map();
  const { rows } = await db.query<{ a: string; b: string; n: number }>(
    `SELECT x.user_id::text AS a, y.user_id::text AS b, count(*)::int AS n
       FROM match_players x
       JOIN match_players y ON y.match_id = x.match_id AND y.team_side = x.team_side AND y.user_id > x.user_id
       JOIN matches mt ON mt.match_id = x.match_id
      WHERE x.user_id = ANY($2::bigint[]) AND y.user_id = ANY($2::bigint[]) AND mt.match_id <> $1
        AND mt.teams_saved_at IS NOT NULL AND mt.match_status <> 'Cancelled' AND x.team_side IS NOT NULL
        AND x.player_status = 'Active' AND y.player_status = 'Active'
        AND x.joined_at <= mt.teams_saved_at AND y.joined_at <= mt.teams_saved_at
      GROUP BY 1, 2`,
    [matchId, userIds],
  );
  return new Map(rows.map((r) => [pairKey(r.a, r.b), r.n]));
}

async function organizerMatch(req: Request) {
  const auth = authOf(req);
  const id = parseId(req.params.id as string, 'Match');
  const m = await loadMatchRow(id, auth.userId);
  if (m.relation !== 'organizer' && auth.role !== 'admin') throw forbidden('Only the organizer can arrange teams.');
  if (m.lifecycle !== 'scheduled') throw conflict('Teams can only be arranged before the match.');
  return id;
}

/** GET /matches/:id/teams/suggestion — the most even split of the players who are in right now. */
matchInvitationsRouter.get('/:id/teams/suggestion', async (req, res) => {
  const id = await organizerMatch(req);
  const players = await balancePlayers(id);
  if (players.length < 2) throw conflict('At least 2 players need to be in the match to make teams.');
  const history = await pairHistory(id, players.map((p) => p.userId));
  res.json({ players: players.length, balance: balanceTeams(players, history) });
});

/** The exact current players, each once, sizes at most one apart; else the request is refused. */
function checkArrangement(players: BalancePlayer[], teamA: string[], teamB: string[]) {
  const inMatch = new Set(players.map((p) => p.userId));
  const chosen = [...teamA, ...teamB];
  if (new Set(chosen).size !== chosen.length) throw badRequest('A player can only be on one team, once.');
  if (chosen.length !== inMatch.size || chosen.some((u) => !inMatch.has(u))) {
    throw conflict('The players in this match have changed. Generate the teams again.');
  }
  if (Math.abs(teamA.length - teamB.length) > 1) throw badRequest('The teams can differ by one player at most.');
}

const arrangement = z.object({
  teamA: z.array(z.union([z.string(), z.number()]).transform(String)).min(1).max(100),
  teamB: z.array(z.union([z.string(), z.number()]).transform(String)).min(1).max(100),
});

/**
 * POST /matches/:id/teams/evaluate — how even a hand-arranged split is (after the organizer swaps players). It must
 * use exactly the players in the match now, each once, with team sizes at most one apart.
 */
matchInvitationsRouter.post('/:id/teams/evaluate', async (req, res) => {
  const id = await organizerMatch(req);
  const { teamA, teamB } = arrangement.parse(req.body);
  const players = await balancePlayers(id);
  checkArrangement(players, teamA, teamB);
  const rated = new Map(rate(players).map((p) => [p.userId, p]));
  const history = await pairHistory(id, players.map((p) => p.userId));
  res.json({ players: players.length, balance: describeSplit(teamA.map((u) => rated.get(u)!), teamB.map((u) => rated.get(u)!), 'arranged by the organizer', history) });
});

/**
 * PUT /matches/:id/teams — the organizer confirms the teams. In one transaction with the match locked, the arrangement
 * is checked against the players in the match at that moment (a join or leave in between fails the save), then each
 * player is told which team they're on. Saving again replaces the teams; nothing else ever changes them.
 */
matchInvitationsRouter.put('/:id/teams', async (req, res) => {
  const auth = authOf(req);
  const id = parseId(req.params.id, 'Match');
  const { teamA, teamB } = arrangement.parse(req.body);
  await withTransaction(async (db) => {
    await db.query('SELECT 1 FROM matches WHERE match_id = $1 FOR UPDATE', [id]);
    const m = await loadMatchRow(id, auth.userId, db);
    if (m.relation !== 'organizer' && auth.role !== 'admin') throw forbidden('Only the organizer can save teams.');
    if (m.lifecycle !== 'scheduled') throw conflict('Teams can only be saved before the match.');
    checkArrangement(await balancePlayers(id, db), teamA, teamB);
    await db.query(
      `UPDATE match_players SET team_side = CASE WHEN user_id = ANY($2::bigint[]) THEN 1 ELSE 2 END
        WHERE match_id = $1 AND player_status = 'Active'`,
      [id, teamA],
    );
    await db.query('UPDATE matches SET teams_saved_at = now(), teams_saved_by = $2 WHERE match_id = $1', [id, auth.userId]);
    for (const [side, list] of [['A', teamA], ['B', teamB]] as const) {
      for (const u of list) {
        if (u === m.creator_id) continue;
        await notifyMatch(db, u, 'match', 'Teams are set', `${m.title}: you’re on Team ${side}.`, id);
      }
    }
  });
  await logEvent('team_balance', 'accepted');
  res.json(await savedTeams(id));
});

/** The saved teams, by name, for anyone in the match (and admins); players who joined since are listed apart. */
async function savedTeams(matchId: string, db: Queryable = pool) {
  const { rows: m } = await db.query<{ saved_at: Date | null }>('SELECT teams_saved_at AS saved_at FROM matches WHERE match_id = $1', [matchId]);
  const savedAt = m[0]?.saved_at ?? null;
  if (!savedAt) return { savedAt: null, teams: null, unassigned: [] as { userId: string; name: string }[], outOfDate: false };
  const { rows } = await db.query<{ user_id: string; name: string; side: number | null }>(
    `SELECT mp.user_id::text, concat_ws(' ', u.first_name, u.last_name) AS name,
            CASE WHEN mp.joined_at <= mt.teams_saved_at THEN mp.team_side END AS side
       FROM match_players mp JOIN users u ON u.user_id = mp.user_id JOIN matches mt ON mt.match_id = mp.match_id
      WHERE mp.match_id = $1 AND mp.player_status = 'Active'
      ORDER BY u.first_name, u.last_name, mp.user_id`,
    [matchId],
  );
  const pick = (side: number | null) => rows.filter((r) => r.side === side).map((r) => ({ userId: r.user_id, name: r.name }));
  const unassigned = pick(null);
  return { savedAt: savedAt.toISOString(), teams: [{ name: 'Team A', players: pick(1) }, { name: 'Team B', players: pick(2) }], unassigned, outOfDate: unassigned.length > 0 };
}

/** GET /matches/:id/teams — saved teams for the organizer, the players in the match, or an admin. */
matchInvitationsRouter.get('/:id/teams', async (req, res) => {
  const auth = authOf(req);
  const id = parseId(req.params.id, 'Match');
  const m = await loadMatchRow(id, auth.userId);
  if (m.relation !== 'organizer' && m.relation !== 'player' && auth.role !== 'admin') throw forbidden('Only the players in this match can see its teams.');
  res.json(await savedTeams(id));
});
