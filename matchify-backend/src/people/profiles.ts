import { Router } from 'express';
import { z } from 'zod';
import { authOf, requireAuth, requireRole } from '../auth/middleware.js';
import { primaryRole } from '../auth/roles.js';
import { pool, withTransaction, type Queryable } from '../db.js';
import { conflict, forbidden, HttpError, notFound } from '../errors.js';
import { listSports, sportSlug } from '../sports.js';
import { parseId } from '../venues/access.js';
import { settleDueBookings } from '../bookings/view.js';
import { MATCH_SELECT, SKILL_LEVELS, toSummary, webSkill, type MatchRow } from '../matches/view.js';
import { teamsOf } from '../teams/routes.js';
import { refreshReliability, reliabilityOf } from './reliability.js';
import { photoUrl } from '../media/images.js';
import { tournamentHistory } from './tournamentHistory.js';

/**
 * Player profiles, player reviews and the sports a player plays.
 * A player can review someone only after they've played a match together (both in it, and it has been played),
 * never themselves, and once per player.
 */
export const profilesRouter = Router();
profilesRouter.use(requireAuth);

async function recentMatches(playerId: string, viewerId: string, limit: number, db: Queryable = pool) {
  const { rows } = await db.query<MatchRow & { attendance_status: string | null }>(
    `WITH x AS (${MATCH_SELECT})
     SELECT x.*, a.attendance_status
       FROM x JOIN match_players mp ON mp.match_id = x.match_id AND mp.user_id = $2 AND mp.player_status = 'Active'
       LEFT JOIN attendance a ON a.match_player_id = mp.match_player_id
      WHERE x.lifecycle = 'completed'
      ORDER BY x.slot_date DESC, x.start_time DESC LIMIT $3`,
    [viewerId, playerId, limit],
  );
  return rows.map((r) => ({
    match: toSummary(r),
    attendance: r.attendance_status === 'Present' || r.attendance_status === 'Late' ? 'present' : r.attendance_status === 'Absent' ? 'absent' : 'not_marked',
  }));
}

async function reviewsOf(playerId: string, db: Queryable = pool) {
  const { rows } = await db.query<{ player_review_id: string; reviewer_id: string; name: string; rating: number; review_text: string | null; created_at: Date }>(
    `SELECT r.player_review_id, r.reviewer_id, concat_ws(' ', u.first_name, u.last_name) AS name, r.rating, r.review_text, r.created_at
       FROM player_reviews r JOIN users u ON u.user_id = r.reviewer_id
      WHERE r.reviewed_user_id = $1 ORDER BY r.created_at DESC, r.player_review_id DESC LIMIT 50`,
    [playerId],
  );
  return rows.map((r) => ({
    id: r.player_review_id,
    reviewerId: r.reviewer_id,
    reviewerName: r.name,
    rating: r.rating,
    ...(r.review_text ? { comment: r.review_text } : {}),
    createdAt: r.created_at.toISOString(),
  }));
}

/** The latest match both played in that has been played, or null. */
async function sharedMatch(a: string, b: string, db: Queryable = pool): Promise<string | null> {
  const { rows } = await db.query<{ match_id: string }>(
    `WITH x AS (${MATCH_SELECT})
     SELECT x.match_id FROM x
      WHERE x.lifecycle = 'completed'
        AND EXISTS (SELECT 1 FROM match_players p WHERE p.match_id = x.match_id AND p.user_id = $1 AND p.player_status = 'Active')
        AND EXISTS (SELECT 1 FROM match_players p WHERE p.match_id = x.match_id AND p.user_id = $2 AND p.player_status = 'Active')
      ORDER BY x.slot_date DESC, x.start_time DESC LIMIT 1`,
    [a, b],
  );
  return rows[0]?.match_id ?? null;
}

async function eligibility(viewerId: string, playerId: string, db: Queryable = pool): Promise<{ allowed: boolean; reason?: string; matchId?: string }> {
  if (viewerId === playerId) return { allowed: false, reason: 'This is your own profile.' };
  const { rowCount } = await db.query('SELECT 1 FROM player_reviews WHERE reviewer_id = $1 AND reviewed_user_id = $2', [viewerId, playerId]);
  if (rowCount) return { allowed: false, reason: 'You’ve already reviewed this player.' };
  const matchId = await sharedMatch(viewerId, playerId, db);
  if (!matchId) return { allowed: false, reason: 'You can review players after you’ve played a match with them.' };
  return { allowed: true, matchId };
}

profilesRouter.get('/:id', async (req, res) => {
  const me = authOf(req).userId;
  const playerId = parseId(req.params.id, 'Player');
  await settleDueBookings();
  const { rows } = await pool.query<{ name: string; created_at: Date; roles: string[]; bio: string | null; profile_picture: string | null }>(
    `SELECT concat_ws(' ', u.first_name, u.last_name) AS name, u.created_at, u.bio, u.profile_picture,
            coalesce(array_agg(r.role_name) FILTER (WHERE r.role_name IS NOT NULL), '{}') AS roles
       FROM users u LEFT JOIN user_roles ur ON ur.user_id = u.user_id LEFT JOIN roles r ON r.role_id = ur.role_id
      WHERE u.user_id = $1 AND u.is_active GROUP BY u.user_id`,
    [playerId],
  );
  const u = rows[0];
  if (!u) throw notFound('Player not found.');

  const [teams, recent, reviews, reliability, skills, played, canReview] = await Promise.all([
    teamsOf(playerId, me),
    recentMatches(playerId, me, 5),
    reviewsOf(playerId),
    reliabilityOf([playerId]),
    pool.query<{ sport_name: string; skill_level: string }>(
      `SELECT s.sport_name, ps.skill_level FROM player_sports ps JOIN sports s ON s.sport_id = ps.sport_id WHERE ps.user_id = $1 ORDER BY s.sport_name`,
      [playerId],
    ),
    pool.query<{ n: number }>(
      `WITH x AS (${MATCH_SELECT}) SELECT count(*)::int AS n FROM x
        JOIN match_players mp ON mp.match_id = x.match_id AND mp.user_id = $2 AND mp.player_status = 'Active' WHERE x.lifecycle = 'completed'`,
      [me, playerId],
    ),
    eligibility(me, playerId),
  ]);
  const r = reliability[playerId]!;
  const marks = r.attended + r.noShows;
  const average = reviews.length ? Math.round((reviews.reduce((t, x) => t + x.rating, 0) / reviews.length) * 10) / 10 : null;
  res.json({
    id: playerId,
    name: u.name,
    ...(primaryRole(u.roles) ? { role: primaryRole(u.roles) } : {}),
    ...(photoUrl(u.profile_picture) ? { photoUrl: photoUrl(u.profile_picture) } : {}),
    ...(u.bio ? { bio: u.bio } : {}),
    memberSince: u.created_at.toISOString(),
    isSelf: playerId === me,
    skills: skills.rows.map((s) => ({ sportId: sportSlug(s.sport_name), sportName: s.sport_name, level: webSkill(s.skill_level) })),
    stats: { matchesPlayed: played.rows[0]!.n, attendanceRate: marks > 0 ? Math.round((r.attended / marks) * 100) : null, teamsCount: teams.length },
    reliability: r,
    teams,
    recentMatches: recent,
    reviews,
    reviewSummary: { average, count: reviews.length },
    canReview: canReview.allowed ? { allowed: true } : { allowed: false, reason: canReview.reason },
  });
});

profilesRouter.get('/:id/matches', async (req, res) => {
  // Larger asks are capped rather than refused.
  const limit = Math.min(z.coerce.number().int().min(1).default(5).parse(req.query.limit ?? 5), 500);
  res.json(await recentMatches(parseId(req.params.id, 'Player'), authOf(req).userId, limit));
});

/** The tournaments this player's teams entered, newest first, with how it went. */
profilesRouter.get('/:id/tournaments', async (req, res) => {
  const limit = Math.min(z.coerce.number().int().min(1).default(50).parse(req.query.limit ?? 50), 200);
  res.json(await tournamentHistory(parseId(req.params.id, 'Player'), limit));
});

profilesRouter.get('/:id/teams', async (req, res) => {
  res.json(await teamsOf(parseId(req.params.id, 'Player'), authOf(req).userId));
});

const reviewBody = z.object({
  rating: z.number({ error: 'Choose a rating from 1 to 5 stars.' }).int('Choose a rating from 1 to 5 stars.').min(1, 'Choose a rating from 1 to 5 stars.').max(5, 'Choose a rating from 1 to 5 stars.'),
  comment: z.string().trim().max(300, 'Keep your review under 300 characters.').default(''),
});

profilesRouter.post('/:id/reviews', requireRole('player', 'team_captain'), async (req, res) => {
  const me = authOf(req).userId;
  const playerId = parseId(req.params.id, 'Player');
  const body = reviewBody.parse(req.body);
  const list = await withTransaction(async (db) => {
    // Serialises two reviews of the same pair arriving together.
    await db.query('SELECT 1 FROM users WHERE user_id = $1 FOR UPDATE', [playerId]);
    const check = await eligibility(me, playerId, db);
    if (!check.allowed) {
      if (check.reason?.includes('already')) throw conflict(check.reason);
      if (check.reason?.includes('own profile')) throw new HttpError(422, 'You can’t review yourself.');
      throw forbidden(check.reason ?? 'You can’t review this player.');
    }
    await db.query('SELECT 1 FROM create_player_review($1, $2, $3, $4::smallint, $5)', [check.matchId, me, playerId, body.rating, body.comment || null]);
    await refreshReliability(playerId, db);
    const { rows } = await db.query<{ name: string }>(`SELECT concat_ws(' ', first_name, last_name) AS name FROM users WHERE user_id = $1`, [me]);
    await db.query(`SELECT 1 FROM create_notification($1, 'system', 'New review', $2)`, [playerId, `${rows[0]!.name} left you a ${body.rating}-star review.`]);
    return reviewsOf(playerId, db);
  });
  res.status(201).json(list);
});

// ------------------------------------------------------------------ my sports (/users/me/sports)
export const mySportsRouter = Router();
mySportsRouter.use(requireAuth);

mySportsRouter.get('/', async (req, res) => {
  const { rows } = await pool.query<{ sport_name: string; skill_level: string }>(
    'SELECT s.sport_name, ps.skill_level FROM player_sports ps JOIN sports s ON s.sport_id = ps.sport_id WHERE ps.user_id = $1 ORDER BY s.sport_name',
    [authOf(req).userId],
  );
  res.json(rows.map((r) => ({ sportId: sportSlug(r.sport_name), sportName: r.sport_name, level: webSkill(r.skill_level) })));
});

const sportsBody = z
  .array(z.object({ sportId: z.string().min(1), level: z.enum(SKILL_LEVELS as [string, ...string[]], { error: 'Choose a level for each sport.' }) }))
  .max(8, 'Choose at most 8 sports.');

mySportsRouter.put('/', async (req, res) => {
  const me = authOf(req).userId;
  const body = sportsBody.parse(req.body);
  const sports = await listSports();
  const ids = body.map((s) => {
    const sport = sports.find((x) => x.id === s.sportId);
    if (!sport) throw new HttpError(422, 'One of those sports isn’t available.');
    return { dbId: sport.dbId, level: s.level };
  });
  if (new Set(ids.map((i) => i.dbId)).size !== ids.length) throw new HttpError(422, 'Each sport can be listed once.');
  await withTransaction(async (db) => {
    await db.query('DELETE FROM player_sports WHERE user_id = $1', [me]);
    for (const s of ids) await db.query('INSERT INTO player_sports (user_id, sport_id, skill_level) VALUES ($1, $2, $3)', [me, s.dbId, s.level]);
  });
  const { rows } = await pool.query<{ sport_name: string; skill_level: string }>(
    'SELECT s.sport_name, ps.skill_level FROM player_sports ps JOIN sports s ON s.sport_id = ps.sport_id WHERE ps.user_id = $1 ORDER BY s.sport_name',
    [me],
  );
  res.json(rows.map((r) => ({ sportId: sportSlug(r.sport_name), sportName: r.sport_name, level: webSkill(r.skill_level) })));
});
