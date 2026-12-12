import { Router } from 'express';
import { z } from 'zod';
import { authOf, requireAuth } from '../auth/middleware.js';
import { pool, withTransaction, type Queryable } from '../db.js';
import { HttpError, notFound } from '../errors.js';
import { parseId } from '../venues/access.js';
import { addStream, ensureListening } from './live.js';

export const CATEGORIES = ['booking', 'payment', 'match', 'tournament', 'join_request', 'suggestion', 'system'] as const;
type Category = (typeof CATEGORIES)[number];

export interface Preferences {
  categories: Record<Category, { email: boolean; inApp: boolean }>;
  promotionsEmail: boolean;
}

export function defaultPreferences(): Preferences {
  const categories = {} as Preferences['categories'];
  for (const c of CATEGORIES) categories[c] = { email: c !== 'system' && c !== 'suggestion', inApp: true };
  return { categories, promotionsEmail: false };
}

export async function preferencesOf(userId: string, db: Queryable = pool): Promise<Preferences> {
  const { rows } = await db.query<{ preferences: Partial<Preferences> }>('SELECT preferences FROM notification_preferences WHERE user_id = $1', [userId]);
  const saved = rows[0]?.preferences;
  const base = defaultPreferences();
  if (!saved) return base;
  for (const c of CATEGORIES) if (saved.categories?.[c]) base.categories[c] = { ...base.categories[c], ...saved.categories[c] };
  base.promotionsEmail = saved.promotionsEmail ?? false;
  base.categories.system.inApp = true; // account and security messages always show
  return base;
}

export const categoryOf = (type: string): Category => ((CATEGORIES as readonly string[]).includes(type) ? (type as Category) : 'system');

export interface NotificationRow {
  notification_id: string;
  notification_type: string;
  title: string;
  message: string;
  is_read: boolean;
  created_at: Date;
  related_booking_id: string | null;
  related_match_id: string | null;
  related_tournament_id: string | null;
  related_wallet_tx_id: string | null;
  booking_managed: boolean | null;
  link: string | null;
}

/** Where clicking a notification should go, from what it is about and who received it. */
export function actionPath(r: NotificationRow): string | undefined {
  if (r.link) return r.link;
  if (r.related_booking_id) return r.booking_managed ? `/bookings/${r.related_booking_id}` : '/my-bookings';
  if (r.related_wallet_tx_id) return '/wallet';
  if (r.related_match_id) return `/matches/${r.related_match_id}`;
  if (r.related_tournament_id) return `/tournaments/${r.related_tournament_id}`;
  if (r.title === 'New review') return '/facilities';
  if (r.title.startsWith('Facility ')) return '/facilities';
  return undefined;
}

/** The columns of NotificationRow and where they come from; continue with JOIN or WHERE. */
export const NOTIFICATION_SELECT = `n.notification_id, n.notification_type, n.title, n.message, n.is_read, n.created_at,
            n.related_booking_id, n.related_match_id, n.related_tournament_id, n.related_wallet_tx_id, n.link, (g.ground_id IS NOT NULL AND manages_ground(g.ground_id, n.user_id)) AS booking_managed
       FROM notifications n
       LEFT JOIN bookings b ON b.booking_id = n.related_booking_id
       LEFT JOIN slots s ON s.slot_id = b.slot_id
       LEFT JOIN courts c ON c.court_id = s.court_id
       LEFT JOIN grounds g ON g.ground_id = c.ground_id`;

export const notificationsRouter = Router();
notificationsRouter.use(requireAuth);

/** GET /notifications — the newest 100, without categories the user switched off in the app. */
notificationsRouter.get('/', async (req, res) => {
  const userId = authOf(req).userId;
  const prefs = await preferencesOf(userId);
  const hidden = CATEGORIES.filter((c) => !prefs.categories[c].inApp);
  const { rows } = await pool.query<NotificationRow>(
    `SELECT ${NOTIFICATION_SELECT}
      WHERE n.user_id = $1
      ORDER BY n.created_at DESC, n.notification_id DESC
      LIMIT 200`,
    [userId],
  );
  res.json(
    rows
      .map((r) => ({ r, category: categoryOf(r.notification_type) }))
      .filter(({ category }) => !hidden.includes(category))
      .slice(0, 100)
      .map(({ r, category }) => {
        const path = actionPath(r);
        return {
          id: r.notification_id,
          category,
          title: r.title,
          message: r.message,
          createdAt: r.created_at.toISOString(),
          read: r.is_read,
          ...(path ? { actionPath: path } : {}),
        };
      }),
  );
});

/** GET /notifications/stream — Server-Sent Events: "notification" whenever this user's list changes. */
notificationsRouter.get('/stream', async (req, res) => {
  res.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();
  res.write('retry: 10000\n\n');
  await ensureListening();
  addStream(authOf(req).userId, res);
});

notificationsRouter.patch('/read-all', async (req, res) => {
  await pool.query('UPDATE notifications SET is_read = true WHERE user_id = $1 AND NOT is_read', [authOf(req).userId]);
  res.json({ success: true });
});

notificationsRouter.patch('/:id/read', async (req, res) => {
  const id = parseId(req.params.id, 'Notification');
  const { rowCount } = await pool.query('UPDATE notifications SET is_read = true WHERE notification_id = $1 AND user_id = $2', [id, authOf(req).userId]);
  if (!rowCount) throw notFound('That notification no longer exists.');
  res.json({ success: true });
});

// ------------------------------------------------------------------ push devices (the Android app)
// FCM tokens are long URL-safe strings with a colon; the exact format is Google's, so only the shape is checked.
const deviceToken = z.string({ error: 'A device token is required.' }).trim().min(20, 'That device token is not valid.').max(4096).regex(/^[\w:.-]+$/, 'That device token is not valid.');

/** PUT /notifications/devices — this phone gets push notifications for as long as the current session lasts. */
notificationsRouter.put('/devices', async (req, res) => {
  const auth = authOf(req);
  const { token } = z.strictObject({ token: deviceToken }).parse(req.body);
  await withTransaction(async (db) => {
    // One phone, one session: a new token replaces the one this session registered before.
    await db.query('DELETE FROM push_devices WHERE session_id = $1 AND token <> $2', [auth.sessionId, token]);
    // What is still queued for whoever used this phone before must not reach the person signed in now.
    await db.query('DELETE FROM push_outbox o USING push_devices d WHERE d.device_id = o.device_id AND d.token = $1 AND d.user_id <> $2', [token, auth.userId]);
    await db.query(
      `INSERT INTO push_devices (user_id, session_id, token) VALUES ($1, $2, $3)
       ON CONFLICT (token) DO UPDATE SET user_id = $1, session_id = $2, updated_at = now()`,
      [auth.userId, auth.sessionId, token],
    );
  });
  res.json({ success: true });
});

/** DELETE /notifications/devices/current — no more push to this phone (switched off in the app). */
notificationsRouter.delete('/devices/current', async (req, res) => {
  await pool.query('DELETE FROM push_devices WHERE session_id = $1', [authOf(req).sessionId]);
  res.json({ success: true });
});

// ------------------------------------------------------------------ preferences (/users/me/notification-preferences)
export const notificationPreferencesRouter = Router();
notificationPreferencesRouter.use(requireAuth);

const channel = z.object({ email: z.boolean(), inApp: z.boolean() });
const prefsBody = z.object({
  categories: z.object(Object.fromEntries(CATEGORIES.map((c) => [c, channel])) as Record<Category, typeof channel>),
  promotionsEmail: z.boolean(),
});

notificationPreferencesRouter.get('/', async (req, res) => {
  res.json(await preferencesOf(authOf(req).userId));
});

notificationPreferencesRouter.put('/', async (req, res) => {
  const body = prefsBody.parse(req.body);
  if (!body.categories.system.inApp) {
    throw new HttpError(422, 'System notifications in the app can’t be turned off. They carry important account and security messages.');
  }
  const userId = authOf(req).userId;
  await pool.query(
    `INSERT INTO notification_preferences (user_id, preferences) VALUES ($1, $2)
     ON CONFLICT (user_id) DO UPDATE SET preferences = $2, updated_at = now()`,
    [userId, JSON.stringify(body)],
  );
  res.json(await preferencesOf(userId));
});
