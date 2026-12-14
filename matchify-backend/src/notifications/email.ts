import { config } from '../config.js';
import { pool } from '../db.js';
import { log } from '../logger.js';
import { mailer } from '../mail.js';
import { CATEGORIES, actionPath, preferencesOf, type NotificationRow } from './routes.js';

/**
 * Email copies of notifications (6.9). Every notification is created in the database by many different features;
 * rather than touch each one, this outbox sweep picks up new ones every minute and emails those whose category the
 * user has switched email on for (Settings -> Notifications; on by default except "system" and "suggestion").
 * Each row is claimed with emailed_at before sending, so two API instances never send the same one twice. A failed
 * send (provider down, timeout) is released for the next sweep, up to MAX_ATTEMPTS tries while the notification is
 * still recent; after that it is logged and left: the notification is still in the app. Sending never blocks the
 * booking or payment that created the notification, because it happens here, later, outside that request.
 */
const BATCH = 50;
/** Older than this when first seen (e.g. the server was down for a day): don't email it any more. */
const MAX_AGE_HOURS = 6;
/** Tries per notification email (the first send and up to two retries, a minute or more apart). */
export const MAX_EMAIL_ATTEMPTS = 3;

type Category = (typeof CATEGORIES)[number];
const categoryOf = (type: string): Category => ((CATEGORIES as readonly string[]).includes(type) ? (type as Category) : 'system');

interface Pending {
  notification_id: string;
  user_id: string;
  notification_type: string;
  title: string;
  message: string;
  link: string | null;
  related_booking_id: string | null;
  booking_managed: boolean | null;
  email: string;
  first_name: string;
  is_active: boolean;
  email_attempts: number;
}

export async function sendNotificationEmails(): Promise<number> {
  if (!config.NOTIFICATION_EMAILS || config.MAIL_MODE === 'disabled') return 0;
  const { rows } = await pool.query<Pending>(
    `UPDATE notifications n SET emailed_at = now(), email_attempts = n.email_attempts + 1
       FROM users u
      WHERE n.notification_id IN (
              SELECT notification_id FROM notifications
               WHERE emailed_at IS NULL ORDER BY created_at LIMIT ${BATCH} FOR UPDATE SKIP LOCKED)
        AND u.user_id = n.user_id
      RETURNING n.notification_id, n.email_attempts, n.user_id, n.notification_type, n.title, n.message, n.link, n.created_at, n.related_booking_id,
                (SELECT manages_ground(c.ground_id, n.user_id) FROM bookings b JOIN slots s ON s.slot_id = b.slot_id
                   JOIN courts c ON c.court_id = s.court_id WHERE b.booking_id = n.related_booking_id) AS booking_managed,
                u.email, u.first_name, u.is_active,
                n.created_at > (now() AT TIME ZONE 'UTC') - interval '${MAX_AGE_HOURS} hours' AS fresh`,
  );
  let sent = 0;
  for (const n of rows as (Pending & { fresh: boolean })[]) {
    if (!n.is_active || !n.fresh) continue;
    const prefs = await preferencesOf(n.user_id);
    if (!prefs.categories[categoryOf(n.notification_type)].email) continue;
    // The same place the notification opens in the app (a booking goes to the venue's booking or the player's list).
    const path = actionPath({ ...n, related_match_id: null, related_tournament_id: null, related_wallet_tx_id: null } as unknown as NotificationRow);
    const open = `${config.APP_URL.replace(/\/$/, '')}${n.link && n.link.startsWith('/') ? n.link : path?.startsWith('/') ? path : '/notifications'}`;
    try {
      await mailer.send(
        n.email,
        `Matchify: ${n.title}`,
        `Hi ${n.first_name},\n\n${n.message}\n\nOpen Matchify: ${open}\n\nYou get this email because email is on for this kind of notification. Change it in Settings → Notifications.`,
      );
      sent++;
    } catch (error) {
      const retry = n.email_attempts < MAX_EMAIL_ATTEMPTS;
      log.error('[mail] notification email failed', { notificationId: n.notification_id, attempt: n.email_attempts, willRetry: retry, error });
      // Release the claim so the next sweep tries again; the recipient is unchanged, so this can't email anyone else.
      if (retry) await pool.query('UPDATE notifications SET emailed_at = NULL WHERE notification_id = $1', [n.notification_id]);
    }
  }
  return sent;
}
