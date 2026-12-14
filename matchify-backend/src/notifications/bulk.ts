import { pool, type Queryable } from '../db.js';

/*
 * The same notification for several people at once (a whole team, everyone who plays a sport), in one statement.
 * The database's triggers still run for each row, so live updates, push and email work as for any other notification.
 */

export interface Announcement {
  type: 'tournament' | 'match' | 'suggestion' | 'system';
  title: string;
  message: string;
  link: string;
  tournamentId?: string | null;
  matchId?: string | null;
}

const COLUMNS = '(user_id, notification_type, title, message, link, related_tournament_id, related_match_id)';
const values = (n: Announcement) => [n.type, n.title.slice(0, 150), n.message, n.link, n.tournamentId ?? null, n.matchId ?? null];

/** Tells each person once. */
export async function notifyAll(userIds: string[], n: Announcement, db: Queryable = pool): Promise<number> {
  if (!userIds.length) return 0;
  const { rowCount } = await db.query(
    `INSERT INTO notifications ${COLUMNS}
     SELECT DISTINCT x.id, $2, $3, $4::text, $5::text, $6::bigint, $7::bigint FROM unnest($1::bigint[]) AS x(id)`,
    [userIds, ...values(n)],
  );
  return rowCount ?? 0;
}

/**
 * Tells each person at most once per (kind, key), however often it runs, and never someone who switched this category
 * off in the app. `dailyLimit` is the most of this kind one person gets in a day (Pakistan time).
 */
export async function notifyAllOnce(userIds: string[], kind: string, key: string, n: Announcement, db: Queryable = pool, dailyLimit = 1000): Promise<number> {
  if (!userIds.length) return 0;
  const { rowCount } = await db.query(
    `WITH fresh AS (
       INSERT INTO ai_notification_log (user_id, kind, key)
       SELECT DISTINCT x.id, $8::text, $9::text
         FROM unnest($1::bigint[]) AS x(id) LEFT JOIN notification_preferences p ON p.user_id = x.id
        WHERE coalesce((p.preferences #>> ARRAY['categories', $2::text, 'inApp'])::boolean, true)
          AND (SELECT count(*) FROM ai_notification_log l
                WHERE l.user_id = x.id AND l.kind = $8::text AND (l.sent_at AT TIME ZONE 'Asia/Karachi')::date = app_now()::date) < $10
       ON CONFLICT DO NOTHING RETURNING user_id)
     INSERT INTO notifications ${COLUMNS}
     SELECT user_id, $2, $3, $4::text, $5::text, $6::bigint, $7::bigint FROM fresh`,
    [userIds, ...values(n), kind, key.slice(0, 120), dailyLimit],
  );
  return rowCount ?? 0;
}

/** Everyone in these teams: the captain and every current member, each once. */
export async function peopleInTeams(teamIds: string[], db: Queryable = pool): Promise<string[]> {
  const { rows } = await db.query<{ user_id: string }>(
    `SELECT captain_id AS user_id FROM teams WHERE team_id = ANY($1::bigint[])
     UNION SELECT user_id FROM team_members WHERE team_id = ANY($1::bigint[]) AND is_active`,
    [teamIds],
  );
  return rows.map((r) => r.user_id);
}
