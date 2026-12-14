import { Router } from 'express';
import { z } from 'zod';
import { authOf, requireAuth, requireRole } from '../auth/middleware.js';
import { pool } from '../db.js';
import { MATCH_SELECT, type MatchRow } from '../matches/view.js';
import { listSports, sportSlug } from '../sports.js';
import { hhmm } from '../venues/access.js';
import { parseLocation } from '../venues/discovery.js';

/**
 * GET /events/upcoming — what's on, soonest first: tournaments that are open or under way and matches people can still
 * join, plus everything the player is already part of (`mine`).
 */
export const eventsRouter = Router();

const query = z.object({
  sportId: z.string().max(60).optional(),
  kind: z.enum(['tournament', 'match', 'all']).optional(),
  days: z.coerce.number().int().min(1).transform((n) => Math.min(n, 90)).optional(),
  limit: z.coerce.number().int().min(1).transform((n) => Math.min(n, 100)).optional(),
});

eventsRouter.get('/upcoming', requireAuth, requireRole('player', 'team_captain'), async (req, res) => {
  const q = query.parse(req.query);
  const me = authOf(req).userId;
  const days = q.days ?? 30;
  const sport = q.sportId && q.sportId !== 'all' ? ((await listSports()).find((s) => s.id === q.sportId)?.dbId ?? -1) : null;
  const want = q.kind ?? 'all';

  const [tournaments, matches] = await Promise.all([
    want === 'match'
      ? []
      : pool
          .query<{ id: string; name: string; sport: string | null; start_date: string; end_date: string; status: string; open: boolean; max_teams: number; teams: number; ground_id: string; ground: string; city: string; mine: boolean }>(
            `SELECT t.tournament_id AS id, t.tournament_name AS name, s.sport_name AS sport, t.tournament_start::text AS start_date, t.tournament_end::text AS end_date,
                    t.tournament_status AS status, (t.tournament_status = 'Open' AND app_now()::date < t.tournament_start) AS open, t.max_teams,
                    (SELECT count(*) FROM tournament_teams tt WHERE tt.tournament_id = t.tournament_id AND tt.registration_status = 'Approved')::int AS teams,
                    g.ground_id, g.ground_name AS ground, g.city,
                    EXISTS (SELECT 1 FROM tournament_teams tt JOIN teams tm ON tm.team_id = tt.team_id
                             WHERE tt.tournament_id = t.tournament_id AND tt.registration_status = 'Approved'
                               AND (tm.captain_id = $1 OR EXISTS (SELECT 1 FROM team_members m WHERE m.team_id = tm.team_id AND m.user_id = $1 AND m.is_active))) AS mine
               FROM tournaments t JOIN grounds g ON g.ground_id = t.ground_id LEFT JOIN sports s ON s.sport_id = t.sport_id
              WHERE t.tournament_status IN ('Open', 'Ongoing') AND g.approval_status = 'approved'
                AND t.tournament_end >= app_now()::date AND t.tournament_start <= app_now()::date + $2::int AND ($3::int IS NULL OR t.sport_id = $3)
              ORDER BY t.tournament_start, t.tournament_id LIMIT 100`,
            [me, days, sport],
          )
          .then((r) => r.rows),
    want === 'tournament'
      ? []
      : pool
          .query<MatchRow>(
            `WITH x AS (${MATCH_SELECT}) SELECT * FROM x
              WHERE x.lifecycle = 'scheduled' AND x.approval_status = 'approved' AND (x.slot_date + x.start_time) > app_now()
                AND x.slot_date <= app_now()::date + $2::int AND ($3::int IS NULL OR x.sport_id = $3)
                AND (x.relation <> 'none' OR x.players_count < x.max_players)
              ORDER BY x.slot_date, x.start_time, x.match_id LIMIT 100`,
            [me, days, sport],
          )
          .then((r) => r.rows),
  ]);

  const events = [
    ...tournaments.map((t) => {
      const { area, region } = parseLocation(t.city);
      return {
        id: `tournament-${t.id}`, kind: 'tournament' as const, title: t.name, sportId: t.sport ? sportSlug(t.sport) : '', sportName: t.sport ?? 'Sport',
        facilityId: t.ground_id, facilityName: t.ground, area, region, date: t.start_date, endDate: t.end_date,
        state: t.status === 'Ongoing' ? ('in_progress' as const) : t.open && t.teams < t.max_teams ? ('open' as const) : ('closed' as const),
        filled: t.teams, capacity: t.max_teams, mine: t.mine, path: `/tournaments/${t.id}`,
      };
    }),
    ...matches.map((m) => {
      const { area, region } = parseLocation(m.city);
      return {
        id: `match-${m.match_id}`, kind: 'match' as const, title: m.title, sportId: sportSlug(m.sport_name), sportName: m.sport_name,
        facilityId: m.ground_id, facilityName: m.ground_name, area, region, date: m.slot_date, startTime: hhmm(m.start_time), endTime: hhmm(m.end_time),
        state: m.players_count < m.max_players ? ('open' as const) : ('closed' as const),
        filled: m.players_count, capacity: m.max_players, mine: m.relation === 'organizer' || m.relation === 'player', path: `/matches/${m.match_id}`,
      };
    }),
  ];
  const at = (e: (typeof events)[number]) => `${e.date}${'startTime' in e ? e.startTime : ''}`;
  const byWhen = (a: (typeof events)[number], b: (typeof events)[number]) => at(a).localeCompare(at(b)) || a.id.localeCompare(b.id);
  // When there are more than fit, every tournament stays, then the player's own matches, then the soonest others:
  // otherwise a busy week of matches would push out a tournament further ahead.
  const rank = (e: (typeof events)[number]) => (e.kind === 'tournament' ? 0 : e.mine ? 1 : 2);
  res.json(events.sort((a, b) => rank(a) - rank(b) || byWhen(a, b)).slice(0, q.limit ?? 60).sort(byWhen));
});
