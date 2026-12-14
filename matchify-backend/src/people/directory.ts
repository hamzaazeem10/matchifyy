import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../auth/middleware.js';
import { pool } from '../db.js';
import { photoUrl } from '../media/images.js';
import { listSports, sportSlug } from '../sports.js';
import { webSkill } from '../matches/view.js';

/**
 * GET /players — people who play, by sport. Only players and captains with an active account who said which sports they
 * play (Settings → Sports), and only what their public profile already shows: name, photo, sports and levels, matches
 * played and average review. No email, phone, age or reliability score.
 */
export const directoryRouter = Router();

const listQuery = z.object({
  sportId: z.string().max(60).optional(),
  level: z.enum(['Beginner', 'Intermediate', 'Advanced', 'all']).optional(),
  search: z.string().max(80).optional(),
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).transform((n) => Math.min(n, 60)).optional(), // larger asks are capped, not refused
});

/** Who appears at all; every query below uses it, so the counts always match the list. */
const VISIBLE = `u.is_active AND NOT coalesce(u.is_simulated, false)
  AND EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.role_id = ur.role_id WHERE ur.user_id = u.user_id AND r.role_name ~* 'player|captain')`;

directoryRouter.get('/', requireAuth, async (req, res) => {
  const q = listQuery.parse(req.query);
  const pageSize = q.pageSize ?? 12;
  const sports = await listSports();
  const sport = q.sportId && q.sportId !== 'all' ? (sports.find((s) => s.id === q.sportId)?.dbId ?? -1) : null;
  // "Expert" is stored for a few old accounts and shows as Advanced everywhere.
  const levels = !q.level || q.level === 'all' ? null : q.level === 'Advanced' ? ['Advanced', 'Expert'] : [q.level];
  const search = q.search?.trim() ? `%${q.search.trim().replace(/[%_\\]/g, (c) => `\\${c}`)}%` : null;

  const matching = `FROM users u WHERE ${VISIBLE}
      AND ($1::text IS NULL OR concat_ws(' ', u.first_name, u.last_name) ILIKE $1)
      AND EXISTS (SELECT 1 FROM player_sports ps WHERE ps.user_id = u.user_id
                   AND ($2::int IS NULL OR ps.sport_id = $2) AND ($3::text[] IS NULL OR ps.skill_level = ANY($3::text[])))`;
  const params = [search, sport, levels];

  const [{ rows: totals }, { rows: perSport }] = await Promise.all([
    pool.query<{ n: number }>(`SELECT count(*)::int AS n ${matching}`, params),
    pool.query<{ sport_name: string; n: number }>(
      `SELECT s.sport_name, count(*)::int AS n FROM player_sports ps JOIN sports s ON s.sport_id = ps.sport_id JOIN users u ON u.user_id = ps.user_id
        WHERE ${VISIBLE} GROUP BY s.sport_name`,
    ),
  ]);
  const total = totals[0]!.n;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(q.page ?? 1, totalPages);

  const { rows } = await pool.query<{
    user_id: string; name: string; bio: string | null; profile_picture: string | null; is_captain: boolean; matches_played: number; reviews: number; average: number | null;
    sports: { sport: string; level: string }[];
  }>(
    `SELECT u.user_id, concat_ws(' ', u.first_name, u.last_name) AS name, u.bio, u.profile_picture,
            EXISTS (SELECT 1 FROM teams t WHERE t.captain_id = u.user_id AND t.is_active) AS is_captain,
            (SELECT count(*) FROM match_players mp JOIN matches m ON m.match_id = mp.match_id JOIN bookings b ON b.booking_id = m.booking_id JOIN slots sl ON sl.slot_id = b.slot_id
              WHERE mp.user_id = u.user_id AND mp.player_status = 'Active' AND m.match_status <> 'Cancelled' AND b.booking_status NOT IN ('Cancelled', 'Rejected')
                AND (m.match_status = 'Completed' OR (sl.slot_date + sl.end_time) <= app_now()))::int AS matches_played,
            (SELECT count(*) FROM player_reviews pr WHERE pr.reviewed_user_id = u.user_id)::int AS reviews,
            (SELECT round(avg(pr.rating), 1) FROM player_reviews pr WHERE pr.reviewed_user_id = u.user_id) AS average,
            (SELECT json_agg(json_build_object('sport', s.sport_name, 'level', ps.skill_level) ORDER BY (ps.sport_id = $2) DESC NULLS LAST, s.sport_name)
               FROM player_sports ps JOIN sports s ON s.sport_id = ps.sport_id WHERE ps.user_id = u.user_id) AS sports
       ${matching}
      ORDER BY matches_played DESC, lower(u.first_name), u.user_id LIMIT $4 OFFSET $5`,
    [...params, pageSize, (page - 1) * pageSize],
  );
  const counts = new Map(perSport.map((r) => [sportSlug(r.sport_name), r.n]));
  res.json({
    data: rows.map((r) => ({
      id: r.user_id,
      name: r.name,
      ...(photoUrl(r.profile_picture) ? { photoUrl: photoUrl(r.profile_picture) } : {}),
      ...(r.bio ? { bio: r.bio } : {}),
      isCaptain: r.is_captain,
      sports: r.sports.map((s) => ({ sportId: sportSlug(s.sport), sportName: s.sport, level: webSkill(s.level) })),
      matchesPlayed: r.matches_played,
      rating: r.average === null ? null : Number(r.average),
      reviewsCount: r.reviews,
    })),
    page,
    pageSize,
    total,
    totalPages,
    sports: sports.map((s) => ({ sportId: s.id, sportName: s.name, players: counts.get(s.id) ?? 0 })),
  });
});
