import { pool } from '../db.js';
import { sportSlug } from '../sports.js';

/**
 * The tournaments a player's teams entered, newest first, with how it went. A player counts for the teams they are in
 * now, the ones they captain, and teams that have since been disbanded (nobody is a "current" member of those).
 */
export async function tournamentHistory(playerId: string, limit: number) {
  const { rows } = await pool.query<{
    tournament_id: string; name: string; sport: string | null; ground: string; start_date: string; end_date: string; status: string; format: string;
    team_id: string; team: string; champion: boolean; played: number; won: number; drawn: number; last_round: string | null;
  }>(
    `SELECT t.tournament_id, t.tournament_name AS name, s.sport_name AS sport, g.ground_name AS ground, t.tournament_start::text AS start_date, t.tournament_end::text AS end_date,
            t.tournament_status AS status, t.tournament_format AS format, tm.team_id, tm.team_name AS team, coalesce(t.champion_team_id = tm.team_id, false) AS champion,
            r.played, r.won, r.drawn, r.last_round
       FROM tournament_teams tt JOIN tournaments t ON t.tournament_id = tt.tournament_id JOIN teams tm ON tm.team_id = tt.team_id
       JOIN grounds g ON g.ground_id = t.ground_id LEFT JOIN sports s ON s.sport_id = t.sport_id
       CROSS JOIN LATERAL (
         SELECT count(*)::int AS played, count(*) FILTER (WHERE x.winner_team_id = tm.team_id)::int AS won, count(*) FILTER (WHERE x.winner_team_id IS NULL)::int AS drawn,
                (array_agg(x.round_name ORDER BY x.round_no DESC))[1] AS last_round
           FROM tournament_matches x
          WHERE x.tournament_id = t.tournament_id AND x.match_status = 'Completed' AND NOT x.is_bye AND tm.team_id IN (x.team1_id, x.team2_id)) r
      WHERE tt.registration_status = 'Approved' AND t.tournament_status <> 'Draft'
        AND (tm.captain_id = $1 OR EXISTS (SELECT 1 FROM team_members m WHERE m.team_id = tm.team_id AND m.user_id = $1 AND (m.is_active OR NOT tm.is_active)
                                             AND m.joined_at::date <= t.tournament_end))
      ORDER BY t.tournament_start DESC, t.tournament_id DESC LIMIT $2`,
    [playerId, limit],
  );
  return rows.map((r) => ({
    id: r.tournament_id,
    name: r.name,
    sportId: r.sport ? sportSlug(r.sport) : '',
    sportName: r.sport ?? 'Sport',
    facilityName: r.ground,
    startDate: r.start_date,
    endDate: r.end_date,
    format: r.format === 'RoundRobin' ? ('league' as const) : ('knockout' as const),
    status: r.status === 'Completed' ? ('completed' as const) : r.status === 'Ongoing' ? ('in_progress' as const) : r.status === 'Cancelled' ? ('cancelled' as const) : ('registration' as const),
    teamId: r.team_id,
    teamName: r.team,
    champion: r.champion,
    played: r.played,
    won: r.won,
    drawn: r.drawn,
    lost: r.played - r.won - r.drawn,
    ...(r.last_round && r.format !== 'RoundRobin' ? { lastRound: r.last_round } : {}),
  }));
}
