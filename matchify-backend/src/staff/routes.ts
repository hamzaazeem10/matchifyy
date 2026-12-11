import { Router } from 'express';
import { z } from 'zod';
import { authOf, requireAuth, requireRole } from '../auth/middleware.js';
import { hashPassword } from '../auth/passwords.js';
import { phoneTaken } from '../auth/routes.js';
import { findUserByEmail, fullName, revokeAllSessions, roleIds, splitName } from '../auth/store.js';
import { randomToken, sha256 } from '../auth/tokens.js';
import { emailDomainProblem } from '../auth/emailDomains.js';
import { config } from '../config.js';
import { pool, withTransaction, type Queryable } from '../db.js';
import { badRequest, conflict, notFound } from '../errors.js';
import { mailer } from '../mail.js';
import { emailField, fullNameField, pkMobileField } from '../validation.js';
import { parseId } from '../venues/access.js';
import { primaryRole } from '../auth/roles.js';
import { log } from '../logger.js';

/*
 * Facility staff. An owner adds front-desk staff to one or more of their facilities. A new person gets a staff
 * account and an email with a link to choose their password (valid 7 days). Staff see the schedule and bookings
 * of their facilities and can confirm, record payments received at the desk, cancel and mark attendance — never
 * money totals, payouts, refunds, pricing or facility settings. Removing someone takes effect immediately.
 */
export const staffRouter = Router();
staffRouter.use(requireAuth, requireRole('ground_owner'));

const INVITE_DAYS = 7;
const MAX_STAFF = 50;

interface StaffRow {
  user_id: string;
  first_name: string;
  last_name: string | null;
  email: string;
  phone: string | null;
  is_active: boolean;
  added_at: Date;
  last_active_at: Date | null;
  facilities: { id: string; name: string }[];
}

const STAFF_SELECT = `
  SELECT u.user_id, u.first_name, u.last_name, u.email, u.phone, u.is_active, min(fs.added_at) AS added_at,
         (SELECT max(coalesce(us.last_used_at, us.created_at)) FROM user_sessions us WHERE us.user_id = u.user_id) AS last_active_at,
         json_agg(json_build_object('id', g.ground_id::text, 'name', g.ground_name) ORDER BY g.ground_name) AS facilities
    FROM facility_staff fs
    JOIN grounds g ON g.ground_id = fs.ground_id
    JOIN users u ON u.user_id = fs.user_id
   WHERE fs.removed_at IS NULL AND g.owner_id = $1`;

function toStaff(r: StaffRow) {
  return {
    id: r.user_id,
    fullName: fullName(r),
    email: r.email,
    ...(r.phone ? { phone: r.phone } : {}),
    facilities: r.facilities,
    addedAt: r.added_at.toISOString(),
    /** Never signed in yet: the invitation is still waiting. */
    status: !r.is_active ? 'suspended' : r.last_active_at ? 'active' : 'invited',
    ...(r.last_active_at ? { lastActiveAt: r.last_active_at.toISOString() } : {}),
  };
}

async function loadStaff(ownerId: string, userId: string, db: Queryable = pool) {
  const { rows } = await db.query<StaffRow>(`${STAFF_SELECT} AND u.user_id = $2 GROUP BY u.user_id`, [ownerId, userId]);
  if (!rows[0]) throw notFound('That staff member isn’t at any of your facilities.');
  return rows[0];
}

/** Every id must be one of the owner's own facilities. */
async function ownFacilities(db: Queryable, ownerId: string, ids: string[]): Promise<{ ground_id: string; ground_name: string }[]> {
  const clean = [...new Set(ids.map((id) => parseId(id, 'Facility')))];
  const { rows } = await db.query<{ ground_id: string; ground_name: string }>(
    'SELECT ground_id, ground_name FROM grounds WHERE owner_id = $1 AND ground_id = ANY($2::bigint[])',
    [ownerId, clean],
  );
  if (rows.length !== clean.length) throw badRequest('Choose from your own facilities.', { facilityIds: 'Choose from your own facilities.' });
  return rows;
}

const facilityIds = z.array(z.union([z.string(), z.number()]).transform(String)).min(1, 'Choose at least one facility.').max(50);

staffRouter.get('/', async (req, res) => {
  const me = authOf(req).userId;
  const { rows } = await pool.query<StaffRow>(`${STAFF_SELECT} GROUP BY u.user_id ORDER BY u.first_name, u.last_name`, [me]);
  res.json(rows.map(toStaff));
});

const addBody = z.object({ fullName: fullNameField, email: emailField, phone: pkMobileField, facilityIds });

staffRouter.post('/', async (req, res) => {
  const me = authOf(req).userId;
  const body = addBody.parse(req.body);

  const { staff, invite } = await withTransaction(async (db) => {
    const facilities = await ownFacilities(db, me, body.facilityIds);
    const { rows: count } = await db.query<{ n: number }>(
      `SELECT count(DISTINCT fs.user_id)::int AS n FROM facility_staff fs JOIN grounds g ON g.ground_id = fs.ground_id
        WHERE g.owner_id = $1 AND fs.removed_at IS NULL`,
      [me],
    );
    if (count[0]!.n >= MAX_STAFF) throw conflict(`You can have up to ${MAX_STAFF} staff members.`);

    let userId: string;
    let invite: string | null = null;
    const existing = await findUserByEmail(body.email, db);
    if (existing) {
      // One person, one kind of account: a player or owner account can't double as a staff login.
      if (primaryRole(existing.role_names) !== 'facility_staff') {
        throw conflict('That email already has a Matchify account that isn’t a staff account. Use a separate work email for staff.', {
          email: 'Use a separate work email for staff.',
        });
      }
      if (!existing.is_active) throw conflict('That staff account is suspended or closed.');
      userId = existing.user_id;
    } else {
      // A new account: the same approved-provider rule as sign-up (an existing staff account is re-added as it is).
      const domainProblem = emailDomainProblem(body.email);
      if (domainProblem) throw badRequest(domainProblem, { email: domainProblem });
      if (await phoneTaken(body.phone, null, db)) {
        throw conflict('An account with this mobile number already exists.', { phone: 'This number is already in use.' });
      }
      const { first, last } = splitName(body.fullName);
      // An unusable random password until they choose their own from the invitation.
      const placeholder = await hashPassword(`${randomToken()}A1!`);
      const token = randomToken();
      const { rows } = await db.query<{ user_id: string }>(
        `INSERT INTO users (first_name, last_name, email, phone, password_hash, password_reset_token_hash, password_reset_expires)
         VALUES ($1, $2, $3, $4, $5, $6, now() + make_interval(days => $7)) RETURNING user_id`,
        [first, last, body.email, body.phone, placeholder, sha256(token), INVITE_DAYS],
      );
      userId = rows[0]!.user_id;
      const ids = await roleIds(['facility_staff'], db);
      await db.query('INSERT INTO user_roles (user_id, role_id) SELECT $1, unnest($2::smallint[]) ON CONFLICT DO NOTHING', [userId, ids]);
      invite = `${config.APP_URL}/reset-password?token=${encodeURIComponent(token)}&invite=1`;
    }

    const { rowCount: already } = await db.query(
      `SELECT 1 FROM facility_staff WHERE user_id = $1 AND removed_at IS NULL AND ground_id = ANY($2::bigint[])`,
      [userId, facilities.map((f) => f.ground_id)],
    );
    if (already && already === facilities.length) throw conflict('This person already works at the facilities you chose.');
    for (const f of facilities) {
      await db.query(
        `INSERT INTO facility_staff (ground_id, user_id, added_by) VALUES ($1, $2, $3)
         ON CONFLICT (ground_id, user_id) WHERE removed_at IS NULL DO NOTHING`,
        [f.ground_id, userId, me],
      );
    }
    const names = facilities.map((f) => f.ground_name).join(', ');
    await db.query(`SELECT 1 FROM create_notification($1, 'system', 'Added as staff', $2)`, [userId, `You can now manage bookings at ${names}.`]);
    return { staff: await loadStaff(me, userId, db), invite: invite ? { link: invite, names } : null };
  });

  const { rows: owner } = await pool.query<{ first_name: string; last_name: string | null }>('SELECT first_name, last_name FROM users WHERE user_id = $1', [me]);
  const from = owner[0] ? fullName(owner[0]) : 'A facility owner';
  const text = invite
    ? `Hi ${staff.first_name},\n\n${from} has added you as staff at ${invite.names} on Matchify.\n\nChoose your password to get started (this link works for ${INVITE_DAYS} days):\n${invite.link}`
    : `Hi ${staff.first_name},\n\n${from} has added you as staff on Matchify. Sign in to see the bookings.`;
  await mailer.send(staff.email, 'You’ve been added as staff on Matchify', text).catch((error) => log.error('[mail] staff invite failed', { error }));
  res.status(201).json(toStaff(staff));
});

/** Change which of the owner's facilities this person works at. */
staffRouter.put('/:id', async (req, res) => {
  const me = authOf(req).userId;
  const id = parseId(req.params.id, 'Staff member');
  const body = z.object({ facilityIds }).parse(req.body);
  const staff = await withTransaction(async (db) => {
    await loadStaff(me, id, db);
    const facilities = await ownFacilities(db, me, body.facilityIds);
    const keep = facilities.map((f) => f.ground_id);
    await db.query(
      `UPDATE facility_staff fs SET removed_at = now() FROM grounds g
        WHERE g.ground_id = fs.ground_id AND g.owner_id = $1 AND fs.user_id = $2 AND fs.removed_at IS NULL AND NOT (fs.ground_id = ANY($3::bigint[]))`,
      [me, id, keep],
    );
    for (const g of keep) {
      await db.query(
        `INSERT INTO facility_staff (ground_id, user_id, added_by) VALUES ($1, $2, $3) ON CONFLICT (ground_id, user_id) WHERE removed_at IS NULL DO NOTHING`,
        [g, id, me],
      );
    }
    return loadStaff(me, id, db);
  });
  res.json(toStaff(staff));
});

/** Remove from all of this owner's facilities. With no facility left anywhere, they're signed out. */
staffRouter.delete('/:id', async (req, res) => {
  const me = authOf(req).userId;
  const id = parseId(req.params.id, 'Staff member');
  await withTransaction(async (db) => {
    await loadStaff(me, id, db);
    await db.query(
      `UPDATE facility_staff fs SET removed_at = now() FROM grounds g
        WHERE g.ground_id = fs.ground_id AND g.owner_id = $1 AND fs.user_id = $2 AND fs.removed_at IS NULL`,
      [me, id],
    );
    const { rowCount } = await db.query('SELECT 1 FROM facility_staff WHERE user_id = $1 AND removed_at IS NULL', [id]);
    if (!rowCount) await revokeAllSessions(id, null, db);
  });
  res.json({ success: true });
});

/** Send a fresh invitation link to someone who hasn't chosen a password yet. */
staffRouter.post('/:id/resend-invite', async (req, res) => {
  const me = authOf(req).userId;
  const id = parseId(req.params.id, 'Staff member');
  const staff = await loadStaff(me, id);
  if (staff.last_active_at) throw conflict('They have already signed in. They can use “Forgot password” if they need a new one.');
  const token = randomToken();
  await pool.query(`UPDATE users SET password_reset_token_hash = $2, password_reset_expires = now() + make_interval(days => $3) WHERE user_id = $1`, [
    id,
    sha256(token),
    INVITE_DAYS,
  ]);
  const link = `${config.APP_URL}/reset-password?token=${encodeURIComponent(token)}&invite=1`;
  await mailer
    .send(staff.email, 'Your Matchify staff invitation', `Hi ${staff.first_name},\n\nHere is a new link to choose your password (works for ${INVITE_DAYS} days):\n${link}`)
    .catch((error) => log.error('[mail] staff invite failed', { error }));
  res.json({ success: true });
});
