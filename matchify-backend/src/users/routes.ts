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

function toProfile(user: UserRow) {
  return {
    id: String(user.user_id),
    fullName: fullName(user),
    email: user.email,
    phone: user.phone ?? '',
    role: primaryRole(user.role_names),
  };
}

usersRouter.get('/me', async (req, res) => {
  const user = await findUserById(authOf(req).userId);
  if (!user) throw unauthorized(SESSION_ENDED);
  res.json(toProfile(user));
});

const profileBody = z.object({ full_name: fullNameField, phone: pkMobileField });

usersRouter.patch('/me', async (req, res) => {
  const auth = authOf(req);
  const body = profileBody.parse(req.body);
  if (await phoneTaken(body.phone, auth.userId)) throw conflict('Another account already uses this mobile number.');
  const { first, last } = splitName(body.full_name);
  await pool.query(
    'UPDATE users SET first_name = $2, last_name = $3, phone = $4, updated_at = CURRENT_TIMESTAMP WHERE user_id = $1',
    [auth.userId, first, last, body.phone],
  );
  res.json(toProfile((await findUserById(auth.userId))!));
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
