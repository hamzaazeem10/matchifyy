import { Router } from 'express';
import { z } from 'zod';
import { authOf, requireAuth, requireRole } from '../auth/middleware.js';
import { hashPassword, passwordProblem, verifyPassword } from '../auth/passwords.js';
import { adminLevel, findUserByEmail, roleIds, splitName } from '../auth/store.js';
import { config } from '../config.js';
import { pool, withTransaction } from '../db.js';
import { conflict, forbidden, HttpError, notFound } from '../errors.js';
import { log } from '../logger.js';

/*
 * Admins come in two levels. The main admin (ADMIN_EMAIL) adds and removes junior admins; junior admins do everything
 * else an admin does. Nothing about the level is stored: it follows from ADMIN_EMAIL, so no migration is needed.
 */

/**
 * At start-up: with ADMIN_EMAIL and ADMIN_PASSWORD set, the main admin account exists, holds the admin role, is
 * active and verified, and signs in with exactly ADMIN_PASSWORD. The password is the operator's choice, so the
 * usual strength rules don't apply to it. Never throws: a problem is logged and the server starts anyway.
 */
export async function ensureMainAdmin(): Promise<void> {
  const email = config.ADMIN_EMAIL;
  const password = config.ADMIN_PASSWORD;
  if (!email || !password) return;
  try {
    await withTransaction(async (db) => {
      const [adminRoleId] = await roleIds(['admin'], db);
      const existing = await findUserByEmail(email, db);
      let userId: string;
      if (existing) {
        userId = String(existing.user_id);
        if (!(await verifyPassword(password, existing.password_hash).catch(() => false))) {
          await db.query('UPDATE users SET password_hash = $2 WHERE user_id = $1', [userId, await hashPassword(password)]);
          log.info(`[admin] Set the main admin's password from ADMIN_PASSWORD (${email}).`);
        }
        await db.query('UPDATE users SET email_verified = true, is_active = true, suspended_at = NULL, suspension_reason = NULL WHERE user_id = $1', [userId]);
      } else {
        const { first, last } = splitName(config.ADMIN_NAME);
        const { rows } = await db.query<{ user_id: string }>(
          `INSERT INTO users (first_name, last_name, email, password_hash, email_verified) VALUES ($1, $2, $3, $4, true) RETURNING user_id`,
          [first, last, email, await hashPassword(password)],
        );
        userId = rows[0]!.user_id;
        log.info(`[admin] Created the main admin account ${email}.`);
      }
      await db.query('INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [userId, adminRoleId]);
    });
  } catch (error) {
    log.error(`[admin] Couldn't set up the main admin (${email}): ${(error as Error).message}`);
  }
}

interface AdminRow {
  user_id: string;
  first_name: string;
  last_name: string | null;
  email: string;
  created_at: Date;
  is_active: boolean;
  suspended_at: Date | null;
}

const toAdmin = (r: AdminRow) => ({
  id: String(r.user_id),
  fullName: [r.first_name, r.last_name].filter(Boolean).join(' '),
  email: r.email,
  level: adminLevel(r.email),
  joinedAt: r.created_at.toISOString(),
  status: r.suspended_at || !r.is_active ? 'suspended' : 'active',
});

const ADMINS_SQL = `SELECT u.user_id, u.first_name, u.last_name, u.email, u.created_at, u.is_active, u.suspended_at
  FROM users u JOIN user_roles ur ON ur.user_id = u.user_id JOIN roles r ON r.role_id = ur.role_id
  WHERE r.role_id = $1`;

export const adminAdminsRouter = Router();
adminAdminsRouter.use(requireAuth, requireRole('admin'));

/** Only the main admin manages admins. */
async function assertMainAdmin(userId: string) {
  const { rows } = await pool.query<{ email: string }>('SELECT email FROM users WHERE user_id = $1', [userId]);
  if (!rows[0] || adminLevel(rows[0].email) !== 'main') throw forbidden('Only the main admin can add or remove admins.');
}

adminAdminsRouter.get('/', async (_req, res) => {
  const [adminRoleId] = await roleIds(['admin']);
  const { rows } = await pool.query<AdminRow>(`${ADMINS_SQL} ORDER BY u.created_at, u.user_id`, [adminRoleId]);
  // Main admin first, then juniors from oldest to newest.
  res.json(rows.map(toAdmin).sort((a, b) => Number(b.level === 'main') - Number(a.level === 'main')));
});

const createBody = z
  .object({
    fullName: z.string().trim().min(2, 'Enter their full name.').max(100, 'At most 100 characters.'),
    email: z.string().trim().toLowerCase().email('Enter a valid email address.'),
    password: z.string(),
  })
  .strict();

adminAdminsRouter.post('/', async (req, res) => {
  await assertMainAdmin(authOf(req).userId);
  const body = createBody.parse(req.body);
  const weak = passwordProblem(body.password);
  if (weak) throw new HttpError(422, weak);
  if (config.ADMIN_EMAIL && body.email === config.ADMIN_EMAIL) throw conflict('That is the main admin’s email.');
  const created = await withTransaction(async (db) => {
    if (await findUserByEmail(body.email, db)) throw conflict('An account with that email already exists.');
    const [adminRoleId] = await roleIds(['admin'], db);
    const { first, last } = splitName(body.fullName);
    const { rows } = await db.query<AdminRow>(
      `INSERT INTO users (first_name, last_name, email, password_hash, email_verified) VALUES ($1, $2, $3, $4, true)
       RETURNING user_id, first_name, last_name, email, created_at, is_active, suspended_at`,
      [first, last, body.email, await hashPassword(body.password)],
    );
    await db.query('INSERT INTO user_roles (user_id, role_id) VALUES ($1, $2)', [rows[0]!.user_id, adminRoleId]);
    return rows[0]!;
  });
  log.info(`[admin] ${authOf(req).userId} added junior admin ${body.email}.`);
  res.status(201).json(toAdmin(created));
});

/** Takes the admin role away (the account itself stays) and signs them out everywhere. */
adminAdminsRouter.delete('/:id', async (req, res) => {
  const me = authOf(req).userId;
  await assertMainAdmin(me);
  const id = req.params.id;
  if (typeof id !== 'string' || !/^\d{1,18}$/.test(id)) throw notFound('Admin not found.');
  if (id === String(me)) throw conflict('You can’t remove yourself.');
  await withTransaction(async (db) => {
    const [adminRoleId] = await roleIds(['admin'], db);
    const { rows } = await db.query<AdminRow>(`${ADMINS_SQL} AND u.user_id = $2`, [adminRoleId, id]);
    if (!rows[0]) throw notFound('Admin not found.');
    if (adminLevel(rows[0].email) === 'main') throw forbidden('The main admin can’t be removed.');
    await db.query('DELETE FROM user_roles WHERE user_id = $1 AND role_id = $2', [id, adminRoleId]);
    await db.query('UPDATE user_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [id]);
  });
  log.info(`[admin] ${me} removed admin ${id}.`);
  res.status(204).end();
});
