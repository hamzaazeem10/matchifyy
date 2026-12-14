import { Router } from 'express';
import { z } from 'zod';
import { pool, withTransaction } from '../db.js';
import { badRequest, conflict, unauthorized } from '../errors.js';
import { authOf, requireAuth, SESSION_ENDED } from '../auth/middleware.js';
import { phoneTaken } from '../auth/routes.js';
import { findUserById, fullName, revokeAllSessions, splitName, type UserRow } from '../auth/store.js';
import { primaryRole } from '../auth/roles.js';
import { emailField, fullNameField, pkMobileField } from '../validation.js';

export const usersRouter = Router();
usersRouter.use(requireAuth);

function toProfile(user: UserRow, dateOfBirth: string | null) {
  return {
    id: String(user.user_id),
    fullName: fullName(user),
    email: user.email,
    phone: user.phone ?? '',
    role: primaryRole(user.role_names),
    // Optional; only its owner sees it. Used for the injury-risk advice (higher thresholds after 35, proposal 6.14).
    dateOfBirth,
  };
}

async function dateOfBirthOf(userId: string): Promise<string | null> {
  const { rows } = await pool.query<{ dob: string | null }>(`SELECT to_char(date_of_birth, 'YYYY-MM-DD') AS dob FROM users WHERE user_id = $1`, [userId]);
  return rows[0]?.dob ?? null;
}

usersRouter.get('/me', async (req, res) => {
  const user = await findUserById(authOf(req).userId);
  if (!user) throw unauthorized(SESSION_ENDED);
  res.json(toProfile(user, await dateOfBirthOf(user.user_id)));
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

// date_of_birth is optional: left out, it stays as it is; null clears it.
const profileBody = z.object({ full_name: fullNameField, phone: pkMobileField, date_of_birth: dateOfBirthField.nullable().optional() });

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
  res.json(toProfile((await findUserById(auth.userId))!, await dateOfBirthOf(auth.userId)));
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
