import { Router } from 'express';
import { z } from 'zod';
import { authOf, requireAuth, requireRole } from '../auth/middleware.js';
import { pool, withTransaction, type Queryable } from '../db.js';
import { conflict, forbidden, HttpError, notFound } from '../errors.js';
import { parseId } from '../venues/access.js';
import { describe } from '../bookings/actions.js';
import { loadMatchRow, matchDetail } from '../matches/view.js';
import { notifyMatch } from '../matches/routes.js';
import { km } from './suggestions.js';
import { logEvent, sendOnce } from './notify.js';

/*
 * Smart player matching (proposal 6.5 and "Player Match Quality Scoring" in 6.14): when a match has open spots, rank
 * players who could fill them with a weighted score:
 *   location 0.25 (within 5 km = 1, within 10 km = 0.5, further = 0) · skill 0.30 (same level = 1, one apart = 0.7, two
 *   apart = 0.3) · availability 0.25 (usually plays at that day and hour = 1, otherwise 0.5; busy then = left out) ·
 *   reliability 0.20 (score / 100).
 * Only players who play the sport (in their profile or from their bookings), aren't already in or asked, and are free
 * then. The organizer invites from the list; the top matches also get a "match found" notification.
 */

export const WEIGHTS = { location: 0.25, skill: 0.3, availability: 0.25, reliability: 0.2 };
const TIER: Record<string, number> = { beginner: 0, intermediate: 1, advanced: 2, expert: 3 };
const MAX_PENDING_PER_SPOT = 2;

export interface Candidate {
  userId: string;
  name: string;
  skillLevel: string | null;
  reliability: number;
  distanceKm: number | null;
  score: number;
  breakdown: { location: number; skill: number; availability: number; reliability: number };
  reasons: string[];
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
    user_id: string; name: string; skill: string | null; reliability: string | null; habit: boolean;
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
                       WHERE b.user_id = p.user_id AND c.sport_id = m.sport_id AND b.booking_status NOT IN ('Cancelled', 'Rejected')
                         AND s.slot_date >= app_now()::date - 180)
     )
     SELECT u.user_id, concat_ws(' ', u.first_name, u.last_name) AS name, coalesce(pl.sport_skill, u.skill_level) AS skill,
            u.reliability_score AS reliability, m.skill_level AS match_skill, m.lat AS venue_lat, m.lng AS venue_lng,
            coalesce(u.latitude::float, fav.lat) AS home_lat, coalesce(u.longitude::float, fav.lng) AS home_lng,
            EXISTS (SELECT 1 FROM bookings b JOIN slots s ON s.slot_id = b.slot_id
                     WHERE b.user_id = u.user_id AND b.booking_status NOT IN ('Cancelled', 'Rejected')
                       AND s.slot_date >= app_now()::date - 120 AND extract(isodow FROM s.slot_date) = m.dow
                       AND abs(extract(hour FROM s.start_time) - m.hour) <= 1) AS habit
       FROM plays pl
       JOIN users u ON u.user_id = pl.user_id
       CROSS JOIN m
       LEFT JOIN LATERAL (
         SELECT g.latitude::float AS lat, g.longitude::float AS lng
           FROM bookings b JOIN slots s ON s.slot_id = b.slot_id JOIN courts c ON c.court_id = s.court_id JOIN grounds g ON g.ground_id = c.ground_id
          WHERE b.user_id = u.user_id AND g.latitude IS NOT NULL AND b.booking_status NOT IN ('Cancelled', 'Rejected')
          GROUP BY g.ground_id ORDER BY count(*) DESC LIMIT 1
       ) fav ON true
      WHERE u.user_id <> m.creator_id
        AND NOT EXISTS (SELECT 1 FROM match_players mp WHERE mp.match_id = m.match_id AND mp.user_id = u.user_id AND mp.player_status = 'Active')
        AND NOT EXISTS (SELECT 1 FROM join_requests jr WHERE jr.match_id = m.match_id AND jr.user_id = u.user_id AND jr.request_status IN ('Pending', 'Rejected'))
        AND NOT EXISTS (SELECT 1 FROM match_invitations mi WHERE mi.match_id = m.match_id AND mi.user_id = u.user_id AND mi.status IN ('pending', 'declined'))
        -- busy then: their own booking, or a match they play in, overlapping this one
        AND NOT EXISTS (SELECT 1 FROM bookings b JOIN slots s ON s.slot_id = b.slot_id
                         WHERE b.user_id = u.user_id AND b.booking_status NOT IN ('Cancelled', 'Rejected')
                           AND s.slot_date = m.slot_date AND s.start_time < m.end_time AND m.start_time < s.end_time)
        AND NOT EXISTS (SELECT 1 FROM match_players mp JOIN matches mt ON mt.match_id = mp.match_id JOIN bookings b ON b.booking_id = mt.booking_id
                          JOIN slots s ON s.slot_id = b.slot_id
                         WHERE mp.user_id = u.user_id AND mp.player_status = 'Active' AND mt.match_status IN ('Open', 'Full')
                           AND s.slot_date = m.slot_date AND s.start_time < m.end_time AND m.start_time < s.end_time)`,
    [matchId],
  );
  const scored = rows.map((r) => {
    const d = r.venue_lat !== null && r.venue_lng !== null && r.home_lat !== null && r.home_lng !== null ? km({ lat: r.venue_lat, lng: r.venue_lng }, { lat: r.home_lat, lng: r.home_lng }) : null;
    const reliability = Math.round(Number(r.reliability ?? 80));
    const breakdown = {
      location: locationScore(d),
      skill: skillScore(r.match_skill, r.skill),
      availability: r.habit ? 1 : 0.5,
      reliability: Math.max(0, Math.min(1, reliability / 100)),
    };
    const score =
      WEIGHTS.location * breakdown.location + WEIGHTS.skill * breakdown.skill + WEIGHTS.availability * breakdown.availability + WEIGHTS.reliability * breakdown.reliability;
    const reasons: string[] = [];
    if (breakdown.skill === 1 && r.match_skill) reasons.push(`${r.skill ?? r.match_skill} level`);
    if (d !== null && d <= 5) reasons.push(`${d} km away`);
    if (r.habit) reasons.push('Usually plays at this time');
    if (reliability >= 85) reasons.push('Very reliable');
    return { userId: r.user_id, name: r.name, skillLevel: r.skill, reliability, distanceKm: d, score: Math.round(score * 1000) / 1000, breakdown, reasons };
  });
  return scored.sort((a, b) => b.score - a.score || b.reliability - a.reliability).slice(0, limit);
}

/** Smart notification: tell the best-matched players nearby that a match with open spots needs them. */
export const MATCH_FOUND_MIN_SCORE = 0.7;
export const MATCH_FOUND_MAX = 5;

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
      dailyLimit: 2,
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
  if (m.lifecycle !== 'scheduled') return void res.json({ players: [], weights: WEIGHTS });
  const players = await rankCandidates(id, 10);
  await logEvent('player_suggestions', 'shown', players.length ? 1 : 0);
  res.json({ players, weights: WEIGHTS, spotsLeft: Math.max(0, m.max_players - m.players_count) });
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
      const { rows: clash } = await db.query(
        `SELECT 1 FROM match_players mp JOIN matches mt ON mt.match_id = mp.match_id JOIN bookings b ON b.booking_id = mt.booking_id JOIN slots s ON s.slot_id = b.slot_id
          WHERE mp.user_id = $1 AND mp.player_status = 'Active' AND mt.match_status IN ('Open', 'Full') AND mt.match_id <> $2
            AND s.slot_date = $3 AND s.start_time < $5::time AND s.end_time > $4::time LIMIT 1`,
        [me, m.match_id, m.slot_date, m.start_time, m.end_time],
      );
      if (clash.length) throw conflict('You’re already playing in another match at that time.');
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
