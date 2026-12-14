import { pool, type Queryable } from '../db.js';
import { log } from '../logger.js';
import { notifyAllOnce, peopleInTeams } from '../notifications/bulk.js';

/*
 * Keeping players in the loop about what's on:
 *   - a new tournament: everyone who plays that sport (their sports in Settings, or a team of that sport), once per
 *     tournament and at most 3 a day. It's a suggestion, so "Smart suggestions" in notification settings switches it
 *     off, and it isn't emailed unless the player asked for that.
 *   - a tournament game in the next 24 hours: both teams, every player. A game that is moved is announced again.
 *   - a match in the next 3 hours: everyone who joined.
 * Reminders run in the background sweep (ai/jobs.ts).
 */

const MAX_PEOPLE = 2000;
const NEW_TOURNAMENTS_PER_DAY = 3;

const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const at = (iso: string) => new Date(`${iso}:00Z`).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'UTC' });

export async function announceTournament(tournamentId: string): Promise<number> {
  const { rows } = await pool.query<{ name: string; sport_id: number; sport: string; start: string; ground: string; organizer_id: string; max_teams: number }>(
    `SELECT t.tournament_name AS name, t.sport_id, s.sport_name AS sport, t.tournament_start::text AS start, g.ground_name AS ground, t.organizer_id, t.max_teams
       FROM tournaments t JOIN sports s ON s.sport_id = t.sport_id JOIN grounds g ON g.ground_id = t.ground_id
      WHERE t.tournament_id = $1 AND t.tournament_status = 'Open' AND g.approval_status = 'approved'`,
    [tournamentId],
  );
  const t = rows[0];
  if (!t) return 0;
  const { rows: people } = await pool.query<{ user_id: string }>(
    `SELECT u.user_id FROM users u
      WHERE u.is_active AND NOT coalesce(u.is_simulated, false) AND u.user_id <> $2
        AND EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.role_id = ur.role_id WHERE ur.user_id = u.user_id AND r.role_name ~* 'player|captain')
        AND (EXISTS (SELECT 1 FROM player_sports ps WHERE ps.user_id = u.user_id AND ps.sport_id = $1)
             OR EXISTS (SELECT 1 FROM team_members tm JOIN teams tt ON tt.team_id = tm.team_id WHERE tm.user_id = u.user_id AND tm.is_active AND tt.is_active AND tt.sport_id = $1))
      ORDER BY u.user_id LIMIT ${MAX_PEOPLE}`,
    [t.sport_id, t.organizer_id],
  );
  return notifyAllOnce(
    people.map((p) => p.user_id),
    'tournament_new',
    tournamentId,
    {
      type: 'suggestion',
      title: `New ${t.sport.toLowerCase()} tournament`,
      message: `${t.name} at ${t.ground} starts ${day(t.start)}. Registration is open for ${t.max_teams} teams.`,
      link: `/tournaments/${tournamentId}`,
      tournamentId,
    },
    pool,
    NEW_TOURNAMENTS_PER_DAY,
  );
}

/** After a tournament is created. Never throws: the tournament is already saved. */
export async function onTournamentCreated(tournamentId: string): Promise<void> {
  try {
    await announceTournament(tournamentId);
  } catch (error) {
    log.error('[events] new-tournament notifications failed', { error });
  }
}

export async function eventReminderSweep(db: Queryable = pool): Promise<{ games: number; matches: number }> {
  const { rows: games } = await db.query<{ id: string; tournament_id: string; name: string; ground: string; team1: string; team2: string; team1_id: string; team2_id: string; at: string }>(
    `SELECT g.tournament_match_id AS id, g.tournament_id, t.tournament_name AS name, gr.ground_name AS ground, a.team_name AS team1, b.team_name AS team2,
            g.team1_id, g.team2_id, to_char(g.scheduled_at, 'YYYY-MM-DD"T"HH24:MI') AS at
       FROM tournament_matches g JOIN tournaments t ON t.tournament_id = g.tournament_id JOIN grounds gr ON gr.ground_id = t.ground_id
       JOIN teams a ON a.team_id = g.team1_id JOIN teams b ON b.team_id = g.team2_id
      WHERE t.tournament_status = 'Ongoing' AND g.match_status = 'Scheduled' AND NOT g.is_bye
        AND g.scheduled_at > app_now() AND g.scheduled_at <= app_now() + interval '24 hours'
      ORDER BY g.scheduled_at LIMIT 200`,
  );
  let gamesSent = 0;
  for (const g of games) {
    gamesSent += await notifyAllOnce(
      await peopleInTeams([g.team1_id, g.team2_id], db),
      'game_reminder',
      `${g.id}|${g.at}`,
      { type: 'tournament', title: 'Game coming up', message: `${g.team1} vs ${g.team2} in ${g.name}: ${at(g.at)} at ${g.ground}.`, link: `/tournaments/${g.tournament_id}`, tournamentId: g.tournament_id },
      db,
    );
  }

  const { rows: matches } = await db.query<{ match_id: string; title: string; ground: string; court: string; at: string; people: string[] }>(
    `SELECT m.match_id, m.title, g.ground_name AS ground, c.court_name AS court, to_char(s.slot_date + s.start_time, 'YYYY-MM-DD"T"HH24:MI') AS at,
            array_agg(mp.user_id::text) AS people
       FROM matches m JOIN bookings b ON b.booking_id = m.booking_id JOIN slots s ON s.slot_id = b.slot_id
       JOIN courts c ON c.court_id = s.court_id JOIN grounds g ON g.ground_id = c.ground_id
       JOIN match_players mp ON mp.match_id = m.match_id AND mp.player_status = 'Active'
      WHERE m.match_status NOT IN ('Cancelled', 'Completed') AND b.booking_status = 'Confirmed'
        AND (s.slot_date + s.start_time) > app_now() AND (s.slot_date + s.start_time) <= app_now() + interval '3 hours'
      GROUP BY m.match_id, m.title, g.ground_name, c.court_name, s.slot_date, s.start_time LIMIT 200`,
  );
  let matchesSent = 0;
  for (const m of matches) {
    matchesSent += await notifyAllOnce(
      m.people,
      'match_reminder',
      `${m.match_id}|${m.at}`,
      { type: 'match', title: 'Your match is soon', message: `${m.title}: ${at(m.at)} at ${m.ground}, ${m.court}. Leave the match now if you can’t make it, so someone else can play.`, link: `/matches/${m.match_id}`, matchId: m.match_id },
      db,
    );
  }
  return { games: gamesSent, matches: matchesSent };
}
