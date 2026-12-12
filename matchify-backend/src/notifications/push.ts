import { pool } from '../db.js';
import { log } from '../logger.js';
import { pushConfigured, readServiceAccount, sendPush, type PushResult } from './fcm.js';
import { actionPath, categoryOf, NOTIFICATION_SELECT, preferencesOf, type NotificationRow } from './routes.js';

/*
 * Sends the push notifications waiting in push_outbox (filled by the database, migration 018). Safe with several API
 * instances: each claims different rows, and a claimed row becomes due again after a minute in case the instance
 * stops halfway.
 */

const SWEEP_MS = 3_000;
const BATCH = 50;
const MAX_ATTEMPTS = 5;
let timer: NodeJS.Timeout | null = null;
let running = false;

interface DueRow extends NotificationRow {
  push_id: string;
  device_id: string;
  token: string;
  attempts: number;
  user_id: string;
}

/** Android groups and lets people mute notifications by channel; the app creates these same ids. */
export const channelOf = (category: string) =>
  ({ booking: 'bookings', payment: 'bookings', match: 'matches', join_request: 'matches', tournament: 'matches', suggestion: 'suggestions' })[category] ?? 'account';

async function deliver(row: DueRow): Promise<PushResult | 'skipped'> {
  const category = categoryOf(row.notification_type);
  // Switched off in the notification settings, or already read on another device.
  if (row.is_read || !(await preferencesOf(row.user_id)).categories[category].inApp) return 'skipped';
  return sendPush({
    token: row.token,
    title: row.title,
    body: row.message.length > 500 ? `${row.message.slice(0, 499)}…` : row.message,
    channelId: channelOf(category),
    data: { notificationId: row.notification_id, category, path: actionPath(row) ?? '/notifications' },
  });
}

/** One pass over what is due. Returns how many were sent. */
export async function sendDuePushes(): Promise<number> {
  // An hour-old alert is noise, and a device whose session ended must not get anything.
  await pool.query(
    `DELETE FROM push_outbox o USING push_devices d, user_sessions s
      WHERE d.device_id = o.device_id AND s.session_id = d.session_id
        AND (o.created_at < now() - interval '1 hour' OR s.revoked_at IS NOT NULL OR s.expires_at <= now())`,
  );
  if (!pushConfigured()) return 0;

  const claimed = await pool.query<{ push_id: string }>(
    `UPDATE push_outbox SET attempts = attempts + 1, next_attempt_at = now() + interval '1 minute'
      WHERE push_id IN (SELECT push_id FROM push_outbox WHERE next_attempt_at <= now() ORDER BY push_id LIMIT $1 FOR UPDATE SKIP LOCKED)
      RETURNING push_id`,
    [BATCH],
  );
  if (!claimed.rowCount) return 0;
  const { rows } = await pool.query<DueRow>(
    `SELECT o.push_id, o.attempts, d.device_id, d.token, n.user_id, ${NOTIFICATION_SELECT}
       JOIN push_outbox o ON o.notification_id = n.notification_id
       JOIN push_devices d ON d.device_id = o.device_id
      WHERE o.push_id = ANY($1::bigint[]) AND d.user_id = n.user_id`,
    [claimed.rows.map((r) => r.push_id)],
  );

  let sent = 0;
  await Promise.all(
    rows.map(async (row) => {
      let result: PushResult | 'skipped' = 'retry';
      try {
        result = await deliver(row);
      } catch (error) {
        log.error('[push] could not send', { error });
      }
      if (result === 'gone') await pool.query('DELETE FROM push_devices WHERE device_id = $1 AND token = $2', [row.device_id, row.token]);
      else if (result !== 'retry' || row.attempts >= MAX_ATTEMPTS) await pool.query('DELETE FROM push_outbox WHERE push_id = $1', [row.push_id]);
      if (result === 'sent') sent++;
    }),
  );
  return sent;
}

export function startPushSender(): void {
  if (pushConfigured()) {
    readServiceAccount(); // a broken key should stop the deploy, not surface as silence later
    log.info('[push] Firebase push notifications are on.');
  } else log.info('[push] FIREBASE_SERVICE_ACCOUNT is not set: no push notifications to the mobile app.');
  timer = setInterval(() => {
    if (running) return;
    running = true;
    void sendDuePushes()
      .catch((error) => log.error('[push] sweep failed', { error }))
      .finally(() => {
        running = false;
      });
  }, SWEEP_MS);
  timer.unref();
}

export function stopPushSender(): void {
  if (timer) clearInterval(timer);
  timer = null;
}
