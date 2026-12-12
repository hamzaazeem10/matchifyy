/**
 * Smart player matching (6.5), the player's side: which open matches need players, and which of them suit this player.
 * A weighted scoring rule (matchingConfig.ts), not machine learning: hard filters first, then skill, usual playing
 * times, distance and the organizer's reliability. Every suggestion says why; other people's coordinates and exact
 * scores never leave the server (whole-km distance, a coarse reliability tier).
 */
import { Router } from 'express';
import { z } from 'zod';
import { authOf, requireAuth } from '../auth/middleware.js';
import { pool, type Queryable } from '../db.js';
import { activeSuspension } from '../attendance/penalties.js';
import { MATCH_SELECT, toSummary, type MatchRow } from '../matches/view.js';
import { liveBooking } from '../bookings/eligibility.js';
import { locationScore, skillScore } from './matching.js';
import { km } from './suggestions.js';
import { MAX_SUGGEST_RADIUS_KM, OPEN_MATCH_HORIZON_DAYS, WEIGHTS, reliabilityTier, reliabilityValue, type ReliabilityTier } from './matchingConfig.js';

/**
 * Upcoming, approved, not cancelled, not full matches starting within the horizon, soonest first. Read-only, so it is
 * safe to run as often as needed (on match created, player left, and from the scheduler).
 */
export async function detectOpenMatches(db: Queryable = pool, horizonDays = OPEN_MATCH_HORIZON_DAYS): Promise<{ matchId: string; spotsLeft: number }[]> {
  const { rows } = await db.query<{ match_id: string; spots: number }>(
    `WITH x AS (${MATCH_SELECT})
     SELECT match_id, (max_players - players_count)::int AS spots FROM x
      WHERE lifecycle = 'scheduled' AND approval_status = 'approved' AND players_count < max_players
        AND (slot_date + start_time) > app_now() AND (slot_date + start_time) <= app_now() + make_interval(days => $2)
      ORDER BY slot_date + start_time, match_id`,
    ['0', horizonDays],
  );
  return rows.map((r) => ({ matchId: String(r.match_id), spotsLeft: r.spots }));
}

export interface ScoreInput {
  matchSkill: string | null;
  playerSkill: string | null;
  distanceKm: number | null;
  habit: boolean;
  organizerReliability: number | null;
}
export interface MatchScore {
  score: number;
  compatibility: number;
  breakdown: { location: number; skill: number; availability: number; reliability: number };
  reasons: string[];
  notes: string[];
}

/** Pure: the weighted score of one match for one player, with the reasons behind it. */
export function scoreMatchForPlayer(i: ScoreInput): MatchScore {
  const breakdown = {
    location: locationScore(i.distanceKm),
    skill: skillScore(i.matchSkill, i.playerSkill),
    availability: i.habit ? 1 : 0.5,
    reliability: reliabilityValue(i.organizerReliability), // by tier, so the organizer's score can't be read back
  };
  const score =
    WEIGHTS.location * breakdown.location + WEIGHTS.skill * breakdown.skill + WEIGHTS.availability * breakdown.availability + WEIGHTS.reliability * breakdown.reliability;
  const reasons: string[] = [];
  const notes: string[] = [];
  if (!i.matchSkill) reasons.push('Open to every level');
  else if (i.playerSkill && breakdown.skill === 1) reasons.push(`${i.matchSkill} level, like you`);
  else if (i.playerSkill && breakdown.skill >= 0.7) reasons.push(`${i.matchSkill} level, one step from yours`);
  else if (i.playerSkill) notes.push(`Skill gap: the match asks for ${i.matchSkill}, you play at ${i.playerSkill}`);
  if (i.matchSkill && !i.playerSkill) notes.push('Set your skill level for better suggestions');
  if (i.distanceKm !== null && i.distanceKm <= 5) reasons.push(i.distanceKm < 1 ? 'Under 1 km away' : `About ${Math.round(i.distanceKm)} km away`);
  if (i.distanceKm === null) notes.push('Your area isn’t known, so distance wasn’t used');
  if (i.habit) reasons.push('You usually play on this day and time');
  reasons.push('You’re free then: no other booking or match');
  if (i.organizerReliability !== null && i.organizerReliability >= 85) reasons.push('Organizer has a reliable record');
  return { score: Math.round(score * 1000) / 1000, compatibility: Math.round(score * 100), breakdown, reasons, notes };
}

export interface MatchSuggestion {
  match: ReturnType<typeof toSummary>;
  distanceKm: number | null;
  spotsLeft: number;
  organizer: { name: string; reliabilityTier: ReliabilityTier };
  score: number;
  compatibility: number;
  breakdown: MatchScore['breakdown'];
  reasons: string[];
  notes: string[];
}

export interface RecommendOptions {
  origin?: { lat: number; lng: number } | null;
  radiusKm?: number;
  sportDbId?: number | null;
  limit?: number;
}

type Row = MatchRow & { player_skill: string | null; habit: boolean; org_score: number; org_marked: number; home_lat: number | null; home_lng: number | null };

/** Open matches that suit this player, best first; ties go to the sooner match, then the lower id. */
export async function recommendMatches(userId: string, o: RecommendOptions = {}, db: Queryable = pool): Promise<{ suspendedUntil: string | null; data: MatchSuggestion[] }> {
  const suspension = await activeSuspension(userId, db);
  if (suspension) return { suspendedUntil: suspension.until.toISOString(), data: [] };
  const radius = Math.min(o.radiusKm ?? MAX_SUGGEST_RADIUS_KM, MAX_SUGGEST_RADIUS_KM);
  const { rows } = await db.query<Row>(
    `WITH x AS (${MATCH_SELECT})
     SELECT x.*,
            (SELECT ps.skill_level FROM player_sports ps WHERE ps.user_id = $1 AND ps.sport_id = x.sport_id) AS player_skill,
            EXISTS (SELECT 1 FROM bookings b JOIN slots s ON s.slot_id = b.slot_id
                     WHERE b.user_id = $1 AND ${liveBooking('b')} AND s.slot_date >= app_now()::date - 120
                       AND extract(isodow FROM s.slot_date) = extract(isodow FROM x.slot_date)
                       AND abs(extract(hour FROM s.start_time) - extract(hour FROM x.start_time)) <= 1) AS habit,
            ob.score AS org_score, (ob.attended + ob.no_shows) AS org_marked,
            coalesce(u.latitude::float, fav.lat) AS home_lat, coalesce(u.longitude::float, fav.lng) AS home_lng
       FROM x
       JOIN users u ON u.user_id = $1
       CROSS JOIN LATERAL reliability_breakdown(x.creator_id) ob
       LEFT JOIN LATERAL (
         SELECT g.latitude::float AS lat, g.longitude::float AS lng
           FROM bookings b JOIN slots s ON s.slot_id = b.slot_id JOIN courts c ON c.court_id = s.court_id JOIN grounds g ON g.ground_id = c.ground_id
          WHERE b.user_id = $1 AND g.latitude IS NOT NULL AND ${liveBooking('b')}
          GROUP BY g.ground_id ORDER BY count(*) DESC LIMIT 1
       ) fav ON true
      WHERE x.lifecycle = 'scheduled' AND x.approval_status = 'approved' AND x.relation = 'none'
        AND x.players_count < x.max_players
        AND (x.slot_date + x.start_time) > app_now() AND (x.slot_date + x.start_time) <= app_now() + make_interval(days => $2)
        AND ($3::int IS NULL OR x.sport_id = $3::int)
        -- a sport they play (profile or bookings), unless they asked for one
        AND ($3::int IS NOT NULL OR EXISTS (SELECT 1 FROM player_sports ps WHERE ps.user_id = $1 AND ps.sport_id = x.sport_id)
             OR EXISTS (SELECT 1 FROM bookings b JOIN slots s ON s.slot_id = b.slot_id JOIN courts c ON c.court_id = s.court_id
                         WHERE b.user_id = $1 AND c.sport_id = x.sport_id AND ${liveBooking('b')}))
        AND NOT EXISTS (SELECT 1 FROM join_requests jr WHERE jr.match_id = x.match_id AND jr.user_id = $1 AND jr.request_status IN ('Pending', 'Rejected'))
        -- free then: no booking of their own and no other match overlapping
        AND NOT EXISTS (SELECT 1 FROM bookings b JOIN slots s ON s.slot_id = b.slot_id
                         WHERE b.user_id = $1 AND ${liveBooking('b')}
                           AND s.slot_date = x.slot_date AND s.start_time < x.end_time AND x.start_time < s.end_time)
        AND NOT EXISTS (SELECT 1 FROM match_players mp JOIN matches mt ON mt.match_id = mp.match_id JOIN bookings b ON b.booking_id = mt.booking_id
                          JOIN slots s ON s.slot_id = b.slot_id
                         WHERE mp.user_id = $1 AND mp.player_status = 'Active' AND mt.match_status IN ('Open', 'Full')
                           AND s.slot_date = x.slot_date AND s.start_time < x.end_time AND x.start_time < s.end_time)`,
    [userId, OPEN_MATCH_HORIZON_DAYS, o.sportDbId ?? null],
  );
  const out: (MatchSuggestion & { _start: string; _id: number })[] = [];
  for (const r of rows) {
    const home = o.origin ?? (r.home_lat !== null && r.home_lng !== null ? { lat: r.home_lat, lng: r.home_lng } : null);
    const venue = r.latitude !== null && r.longitude !== null ? { lat: Number(r.latitude), lng: Number(r.longitude) } : null;
    const d = home && venue ? km(home, venue) : null;
    if (d !== null && d > radius) continue; // hard filter: too far
    const orgRel = Number(r.org_marked) > 0 ? Math.round(Number(r.org_score)) : null;
    const s = scoreMatchForPlayer({ matchSkill: r.skill_level, playerSkill: r.player_skill, distanceKm: d, habit: r.habit, organizerReliability: orgRel });
    out.push({
      match: toSummary(r),
      distanceKm: d === null ? null : d < 1 ? 0 : Math.round(d),
      spotsLeft: r.max_players - r.players_count,
      organizer: { name: r.organizer_name, reliabilityTier: reliabilityTier(orgRel) },
      ...s,
      _start: `${r.slot_date}T${r.start_time}`,
      _id: Number(r.match_id),
    });
  }
  out.sort((a, b) => b.score - a.score || a._start.localeCompare(b._start) || a._id - b._id);
  return { suspendedUntil: null, data: out.slice(0, o.limit ?? 20).map(({ _start: _s, _id: _i, ...rest }) => rest) };
}

// ------------------------------------------------------------------ route
const query = z
  .object({
    lat: z.coerce.number().min(-90).max(90).optional(),
    lng: z.coerce.number().min(-180).max(180).optional(),
    radius_km: z.coerce.number().positive().max(MAX_SUGGEST_RADIUS_KM, `At most ${MAX_SUGGEST_RADIUS_KM} km.`).optional(),
    sport_id: z.coerce.number().int().positive().optional(),
    limit: z.coerce.number().int().min(1).max(50).optional(),
  })
  .strict()
  .refine((q) => (q.lat === undefined) === (q.lng === undefined), { message: 'Send both lat and lng, or neither.', path: ['lat'] });

export const recommendedMatchesRouter = Router();
/** GET /matches/recommended: open games for the signed-in player, each with a "why recommended" breakdown. */
recommendedMatchesRouter.get('/recommended', requireAuth, async (req, res) => {
  const q = query.parse(req.query);
  const result = await recommendMatches(authOf(req).userId, {
    origin: q.lat !== undefined && q.lng !== undefined ? { lat: q.lat, lng: q.lng } : null,
    radiusKm: q.radius_km,
    sportDbId: q.sport_id ?? null,
    limit: q.limit,
  });
  res.json({ source: 'rules', weights: WEIGHTS, radiusKm: q.radius_km ?? MAX_SUGGEST_RADIUS_KM, ...result });
});
