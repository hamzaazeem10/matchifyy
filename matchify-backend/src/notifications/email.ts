import { config } from '../config.js';
import { pool } from '../db.js';
import { log } from '../logger.js';
import { mailer } from '../mail.js';
import { CATEGORIES, preferencesOf } from './routes.js';

/**
 * Email copies of notifications (6.9). Every notification is created in the database by many different features;
 * rather than touch each one, this outbox sweep picks up new ones every minute and emails those whose category the
 * user has switched email on for (Settings -> Notifications; on by default except "system" and "suggestion").
 * Each row is claimed with emailed_at before sending, so two API instances never send the same one twice. A failed
 * send is logged and not retried: the notification is still in the app.
 */
const BATCH = 50;
/** Older than this when first seen (e.g. the server was down for a day): don't email it any more. */
const MAX_AGE_HOURS = 6;

type Category = (typeof CATEGORIES)[number];
const categoryOf = (type: string): Category => ((CATEGORIES as readonly string[]).includes(type) ? (type as Category) : 'system');

interface Pending {
  notification_id: string;
  user_id: string;
  notification_type: string;
  title: string;
  message: string;
  link: string | null;
  email: string;
  first_name: string;
  is_active: boolean;
}

export async function sendNotificationEmails(): Promise<number> {
  if (!config.NOTIFICATION_EMAILS || config.MAIL_MODE === 'disabled') return 0;
  const { rows } = await pool.query<Pending>(
    `UPDATE notifications n SET emailed_at = now()
       FROM users u
      WHERE n.notification_id IN (
              SELECT notification_id FROM notifications
               WHERE emailed_at IS NULL ORDER BY created_at LIMIT ${BATCH} FOR UPDATE SKIP LOCKED)
        AND u.user_id = n.user_id
      RETURNING n.notification_id, n.user_id, n.notification_type, n.title, n.message, n.link, n.created_at,
                u.email, u.first_name, u.is_active,
                n.created_at > (now() AT TIME ZONE 'UTC') - interval '${MAX_AGE_HOURS} hours' AS fresh`,
  );
  let sent = 0;
  for (const n of rows as (Pending & { fresh: boolean })[]) {
    if (!n.is_active || !n.fresh) continue;
    const prefs = await preferencesOf(n.user_id);
    if (!prefs.categories[categoryOf(n.notification_type)].email) continue;
    const open = `${config.APP_URL.replace(/\/$/, '')}${n.link && n.link.startsWith('/') ? n.link : '/notifications'}`;
    try {
      await mailer.send(
        n.email,
        `Matchify: ${n.title}`,
        `Hi ${n.first_name},\n\n${n.message}\n\nOpen Matchify: ${open}\n\nYou get this email because email is on for this kind of notification. Change it in Settings → Notifications.`,
      );
      sent++;
    } catch (error) {
      log.error('[mail] notification email failed', { notificationId: n.notification_id, error });
    }
  }
  return sent;
}
