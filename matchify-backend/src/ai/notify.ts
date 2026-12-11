import { pool, type Queryable } from '../db.js';
import { preferencesOf } from '../notifications/routes.js';
import { log } from '../logger.js';

/*
 * Smart notifications go through here: each (user, kind, key) is sent at most once (ai_notification_log), optional
 * suggestions respect the "Smart suggestions" switch in notification settings, and a daily limit stops any one kind of
 * suggestion from flooding someone.
 */

export interface SmartNotification {
  type: 'suggestion' | 'booking' | 'match' | 'system';
  title: string;
  message: string;
  bookingId?: string | null;
  matchId?: string | null;
  link?: string | null;
  /** Most of this kind per user per day (Pakistan time). */
  dailyLimit?: number;
}

export async function sendOnce(userId: string, kind: string, key: string, n: SmartNotification, db: Queryable = pool): Promise<boolean> {
  if (n.type === 'suggestion') {
    const prefs = await preferencesOf(userId, db);
    if (!prefs.categories.suggestion.inApp) return false;
  }
  if (n.dailyLimit) {
    const { rows } = await db.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM ai_notification_log WHERE user_id = $1 AND kind = $2 AND (sent_at AT TIME ZONE 'Asia/Karachi')::date = app_now()::date`,
      [userId, kind],
    );
    if (rows[0]!.n >= n.dailyLimit) return false;
  }
  const { rowCount } = await db.query(`INSERT INTO ai_notification_log (user_id, kind, key) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, [userId, kind, key.slice(0, 120)]);
  if (!rowCount) return false;
  const { rows } = await db.query<{ notification_id: string }>('SELECT notification_id FROM create_notification($1, $2, $3, $4, $5, $6, NULL)', [
    userId,
    n.type,
    n.title,
    n.message,
    n.bookingId ?? null,
    n.matchId ?? null,
  ]);
  if (n.link && rows[0]) await db.query('UPDATE notifications SET link = $2 WHERE notification_id = $1', [rows[0].notification_id, n.link]);
  return true;
}

/** Anonymous counts for the behaviour summary (no user ids). */
export async function logEvent(kind: string, action: 'shown' | 'opened' | 'booked' | 'sent' | 'accepted' | 'declined', count = 1): Promise<void> {
  if (count <= 0) return;
  await pool
    .query(`INSERT INTO ai_events (kind, action) SELECT $1, $2 FROM generate_series(1, $3)`, [kind, action, Math.min(count, 500)])
    .catch((error) => log.error('[ai] event log failed', { error }));
}
