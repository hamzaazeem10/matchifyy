import { Router } from 'express';
import { z } from 'zod';
import { pool, withTransaction } from '../db.js';
import { badRequest, conflict, unauthorized } from '../errors.js';
import { authOf, requireAuth, SESSION_ENDED } from '../auth/middleware.js';
import { phoneTaken } from '../auth/routes.js';
import { findUserById, fullName, revokeAllSessions, splitName, type UserRow } from '../auth/store.js';
import { primaryRole } from '../auth/roles.js';
import { emailField, fullNameField, pkMobileField } from '../validation.js';
import { deleteImage, imageUrl, photoUrl, storeImage } from '../media/images.js';
import { rateLimit } from 'express-rate-limit';
import { config } from '../config.js';
import { limiterStore } from '../rateLimitStore.js';

export const usersRouter = Router();
usersRouter.use(requireAuth);

function toProfile(user: UserRow, { dateOfBirth, bio }: { dateOfBirth: string | null; bio: string | null }) {
  return {
    id: String(user.user_id),
    fullName: fullName(user),
    email: user.email,
    phone: user.phone ?? '',
    role: primaryRole(user.role_names),
    // Optional; only its owner sees it. Used for the injury-risk advice (higher thresholds after 35, proposal 6.14).
    dateOfBirth,
    bio: bio ?? '',
    photoUrl: photoUrl(user.profile_picture) ?? null,
  };
}

/** The profile fields findUserById doesn't carry (sign-in doesn't need them). */
async function detailsOf(userId: string): Promise<{ dateOfBirth: string | null; bio: string | null }> {
  const { rows } = await pool.query<{ dob: string | null; bio: string | null }>(`SELECT to_char(date_of_birth, 'YYYY-MM-DD') AS dob, bio FROM users WHERE user_id = $1`, [userId]);
  return { dateOfBirth: rows[0]?.dob ?? null, bio: rows[0]?.bio ?? null };
}

usersRouter.get('/me', async (req, res) => {
  const user = await findUserById(authOf(req).userId);
  if (!user) throw unauthorized(SESSION_ENDED);
  res.json(toProfile(user, await detailsOf(user.user_id)));
});

/** A real calendar date, at least 10 and at most 100 years before today (Pakistan time). */
const dateOfBirthField = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter the date as YYYY-MM-DD.')
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
  }, 'Enter a real date.')
  .refine((v) => {
    const today = new Date(Date.now() + 5 * 3_600_000).toISOString().slice(0, 10);
    const years = (Number(today.slice(0, 4)) - Number(v.slice(0, 4))) - (today.slice(5) < v.slice(5) ? 1 : 0);
    return years >= 10 && years <= 100;
  }, 'Enter a date of birth between 10 and 100 years ago.');

// date_of_birth and bio are optional: left out, they stay as they are; null (or an empty bio) clears them.
const profileBody = z.object({
  full_name: fullNameField,
  phone: pkMobileField,
  date_of_birth: dateOfBirthField.nullable().optional(),
  bio: z.string().trim().max(300, 'Keep your bio under 300 characters.').nullable().optional(),
});

usersRouter.patch('/me', async (req, res) => {
  const auth = authOf(req);
  const body = profileBody.parse(req.body);
  if (await phoneTaken(body.phone, auth.userId)) throw conflict('Another account already uses this mobile number.');
  const { first, last } = splitName(body.full_name);
  await pool.query(
    'UPDATE users SET first_name = $2, last_name = $3, phone = $4, updated_at = CURRENT_TIMESTAMP WHERE user_id = $1',
    [auth.userId, first, last, body.phone],
  );
  if (body.date_of_birth !== undefined) {
    await pool.query('UPDATE users SET date_of_birth = $2::date WHERE user_id = $1', [auth.userId, body.date_of_birth]);
  }
  if (body.bio !== undefined) await pool.query('UPDATE users SET bio = $2 WHERE user_id = $1', [auth.userId, body.bio || null]);
  res.json(toProfile((await findUserById(auth.userId))!, await detailsOf(auth.userId)));
});

// ------------------------------------------------------------------ profile photo
/** Photos are up to 512 KB, so changes are limited per person. */
const photoLimiter = rateLimit({
  store: limiterStore('photo-writes'),
  windowMs: 10 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skip: () => !config.RATE_LIMIT,
  keyGenerator: (req) => `user:${req.auth?.userId ?? 'anonymous'}`,
  handler: (_req, res) => {
    res.status(429).json({ message: 'You’ve changed your photo a lot just now. Please wait a few minutes.' });
  },
});

/** Puts `next` in place of the current photo and deletes the old one if it was uploaded here (not a Google address). */
async function replacePhoto(userId: string, dataUrl: string | null): Promise<string | null> {
  return withTransaction(async (db) => {
    const { rows } = await db.query<{ profile_picture: string | null }>('SELECT profile_picture FROM users WHERE user_id = $1 FOR UPDATE', [userId]);
    const url = dataUrl ? imageUrl(await storeImage(userId, 'avatar', dataUrl, db)) : null;
    await db.query('UPDATE users SET profile_picture = $2, updated_at = CURRENT_TIMESTAMP WHERE user_id = $1', [userId, url]);
    const old = /^\/api\/media\/([0-9a-f-]{36})$/i.exec(rows[0]?.profile_picture ?? '')?.[1];
    if (old) await deleteImage(old, db);
    return url;
  });
}

usersRouter.put('/me/photo', photoLimiter, async (req, res) => {
  const { image } = z.object({ image: z.string({ error: 'Choose a photo.' }).max(800_000, 'The photo must be at most 512 KB.') }).strict().parse(req.body);
  res.json({ photoUrl: await replacePhoto(authOf(req).userId, image) });
});

usersRouter.delete('/me/photo', photoLimiter, async (req, res) => {
  res.json({ photoUrl: await replacePhoto(authOf(req).userId, null) });
});

usersRouter.post('/me/deactivate', async (req, res) => {
  const auth = authOf(req);
  const { confirm_email } = z.object({ confirm_email: emailField }).parse(req.body);
  const user = await findUserById(auth.userId);
  if (!user) throw unauthorized(SESSION_ENDED);
  if (confirm_email !== user.email.toLowerCase()) throw badRequest('The email you typed doesn’t match your account.');

  if (auth.role === 'ground_owner') {
    const { rows } = await pool.query<{ upcoming: number }>(
      `SELECT count(*)::int AS upcoming
         FROM bookings b
         JOIN slots s ON s.slot_id = b.slot_id
         JOIN courts c ON c.court_id = s.court_id
         JOIN grounds g ON g.ground_id = c.ground_id
        WHERE g.owner_id = $1
          AND b.booking_status IN ('Pending', 'Confirmed')
          AND s.slot_date + s.start_time > app_now()`,
      [auth.userId],
    );
    const upcoming = rows[0]?.upcoming ?? 0;
    if (upcoming > 0) {
      throw conflict(
        `You still have ${upcoming} upcoming ${upcoming === 1 ? 'booking' : 'bookings'}. Cancel or complete them before deactivating, so players aren’t left without a court.`,
      );
    }
  }

  await withTransaction(async (db) => {
    await db.query('UPDATE users SET is_active = false, updated_at = CURRENT_TIMESTAMP WHERE user_id = $1', [auth.userId]);
    await revokeAllSessions(auth.userId, null, db);
  });
  res.json({ success: true });
});
