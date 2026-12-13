import { Router } from 'express';
import { z } from 'zod';
import { authOf, requireAuth, requireRole } from '../auth/middleware.js';
import { pool, withTransaction, type Queryable } from '../db.js';
import { conflict, forbidden, notFound } from '../errors.js';
import { mailer } from '../mail.js';
import { parseId } from '../venues/access.js';
import { log } from '../logger.js';
import { liveBooking } from '../bookings/eligibility.js';
import { receivedSql } from '../payments/received.js';

/** Admin: platform overview, the user directory, and suspending / reinstating accounts. */
export const adminUsersRouter = Router();
adminUsersRouter.use(requireAuth, requireRole('admin'));

export const MIN_SUSPENSION_REASON = 5;

/**
 * Everyone (simulated AI training accounts excluded) with the one role the app shows them as:
 * the most privileged role they hold, like primaryRole() in auth/roles.ts.
 */
export const PEOPLE_CTE = `
  people AS (
    SELECT u.user_id, u.first_name, u.last_name, u.email, u.phone, u.created_at, u.is_active, u.suspended_at,
           u.suspension_reason, u.reliability_score,
           CASE
             WHEN bool_or(k.key IN ('admin', 'administrator')) THEN 'admin'
             WHEN bool_or(k.key IN ('groundowner', 'owner')) THEN 'ground_owner'
             WHEN bool_or(k.key IN ('facilitystaff', 'staff')) THEN 'facility_staff'
             WHEN bool_or(k.key IN ('teamcaptain', 'captain')) THEN 'team_captain'
             ELSE 'player'
           END AS role,
           CASE WHEN u.suspended_at IS NOT NULL THEN 'suspended' WHEN NOT u.is_active THEN 'deactivated' ELSE 'active' END AS status
      FROM users u
      LEFT JOIN user_roles ur ON ur.user_id = u.user_id
      LEFT JOIN roles r ON r.role_id = ur.role_id
      CROSS JOIN LATERAL (SELECT lower(regexp_replace(coalesce(r.role_name, ''), '[\\s_-]+', '', 'g')) AS key) k
     WHERE NOT coalesce(u.is_simulated, false)
     GROUP BY u.user_id
  )`;

interface PersonRow {
  user_id: string;
  first_name: string;
  last_name: string | null;
  email: string;
  phone: string | null;
  created_at: Date;
  role: string;
  status: 'active' | 'suspended' | 'deactivated';
  suspended_at: Date | null;
  suspension_reason: string | null;
  reliability_score: string | null;
  last_active_at: Date | null;
  bookings_count: number;
  matches_count: number;
}

const name = (r: { first_name: string; last_name: string | null }) => [r.first_name, r.last_name].filter(Boolean).join(' ');
const isPlayer = (role: string) => role === 'player' || role === 'team_captain';

function toUser(r: PersonRow) {
  return {
    id: r.user_id,
    fullName: name(r),
    email: r.email,
    ...(r.phone ? { phone: r.phone } : {}),
    role: r.role,
    joinedAt: r.created_at.toISOString(),
    status: r.status,
    ...(r.suspended_at ? { suspension: { reason: r.suspension_reason ?? '', at: r.suspended_at.toISOString() } } : {}),
    ...(isPlayer(r.role) && r.reliability_score !== null ? { reliabilityScore: Math.round(Number(r.reliability_score)) } : {}),
    ...(r.last_active_at ? { lastActiveAt: r.last_active_at.toISOString() } : {}),
    bookingsCount: r.bookings_count,
    matchesCount: r.matches_count,
  };
}

const PERSON_SELECT = `
  WITH ${PEOPLE_CTE}
  SELECT p.*,
         (SELECT max(coalesce(us.last_used_at, us.created_at)) FROM user_sessions us WHERE us.user_id = p.user_id) AS last_active_at,
         (SELECT count(*)::int FROM bookings b WHERE b.user_id = p.user_id AND ${liveBooking('b')}) AS bookings_count,
         (SELECT count(*)::int FROM match_players mp WHERE mp.user_id = p.user_id AND mp.player_status = 'Active') AS matches_count
    FROM people p`;

async function loadUser(id: string, db: Queryable = pool) {
  const { rows } = await db.query<PersonRow>(`${PERSON_SELECT} WHERE p.user_id = $1`, [id]);
  if (!rows[0]) throw notFound('That user couldn’t be found.');
  return rows[0];
}

// ------------------------------------------------------------------ overview
adminUsersRouter.get('/overview', async (_req, res) => {
  const { rows } = await pool.query<{
    total_users: number;
    new_users_week: number;
    total_facilities: number;
    pending_facilities: number;
    bookings_month: number;
    revenue_month: string;
    active_matches: number;
    open_tournaments: number;
  }>(
    `WITH ${PEOPLE_CTE}
     SELECT (SELECT count(*)::int FROM people WHERE status = 'active') AS total_users,
            (SELECT count(*)::int FROM people WHERE created_at >= (now() AT TIME ZONE 'UTC') - interval '7 days') AS new_users_week,
            (SELECT count(*)::int FROM grounds WHERE approval_status = 'approved') AS total_facilities,
            (SELECT count(*)::int FROM grounds WHERE approval_status = 'pending') AS pending_facilities,
            (SELECT count(*)::int FROM bookings b JOIN slots s ON s.slot_id = b.slot_id
              WHERE date_trunc('month', s.slot_date) = date_trunc('month', app_now()) AND ${liveBooking('b')}) AS bookings_month,
            (SELECT coalesce(sum(payment_kept(p.payment_status, ${receivedSql()}, p.refunded_amount)), 0) FROM payments p JOIN bookings b ON b.booking_id = p.booking_id JOIN slots s ON s.slot_id = b.slot_id
              WHERE p.payment_status IN ('Paid', 'Refunded') AND date_trunc('month', s.slot_date) = date_trunc('month', app_now())) AS revenue_month,
            (SELECT count(*)::int FROM matches m JOIN bookings b ON b.booking_id = m.booking_id JOIN slots s ON s.slot_id = b.slot_id
              WHERE m.match_status IN ('Open', 'Full', 'Started') AND (s.slot_date + s.end_time) > app_now()) AS active_matches,
            (SELECT count(*)::int FROM tournaments WHERE tournament_status IN ('Open', 'Ongoing')) AS open_tournaments`,
  );
  const s = rows[0]!;
  const [{ rows: recent }, { rows: pending }] = await Promise.all([
    pool.query<PersonRow>(`${PERSON_SELECT} ORDER BY p.created_at DESC, p.user_id DESC LIMIT 5`),
    pool.query<{ ground_id: string; ground_name: string; city: string; created_at: Date; first_name: string; last_name: string | null }>(
      `SELECT g.ground_id, g.ground_name, g.city, g.created_at, u.first_name, u.last_name
         FROM grounds g JOIN users u ON u.user_id = g.owner_id
        WHERE g.approval_status = 'pending' ORDER BY g.created_at, g.ground_id LIMIT 5`,
    ),
  ]);
  res.json({
    stats: {
      totalUsers: s.total_users,
      newUsersThisWeek: s.new_users_week,
      totalFacilities: s.total_facilities,
      pendingFacilities: s.pending_facilities,
      bookingsThisMonth: s.bookings_month,
      platformRevenue: Number(s.revenue_month),
      activeMatches: s.active_matches,
      openTournaments: s.open_tournaments,
    },
    recentUsers: recent.map((r) => {
      const u = toUser(r);
      return { id: u.id, fullName: u.fullName, email: u.email, role: u.role, joinedAt: u.joinedAt, status: u.status };
    }),
    pendingFacilities: pending.map((g) => ({ id: g.ground_id, name: g.ground_name, ownerName: name(g), city: g.city, submittedAt: g.created_at.toISOString() })),
  });
});

// ------------------------------------------------------------------ directory
const listQuery = z.object({
  search: z.string().max(100).optional(),
  role: z.enum(['player', 'team_captain', 'ground_owner', 'facility_staff', 'admin', 'all']).optional(),
  status: z.enum(['active', 'suspended', 'deactivated', 'all']).optional(),
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).transform((n) => Math.min(n, 500)).optional(),
});

adminUsersRouter.get('/users', async (req, res) => {
  const q = listQuery.parse(req.query);
  const pageSize = q.pageSize ?? 10;
  const role = q.role && q.role !== 'all' ? q.role : null;
  const status = q.status && q.status !== 'all' ? q.status : null;
  const search = q.search?.trim() ? q.search.trim().replace(/[%_\\]/g, (c) => `\\${c}`) : null;
  const filter = `WHERE ($1::text IS NULL OR p.role = $1) AND ($2::text IS NULL OR p.status = $2)
                    AND ($3::text IS NULL OR concat_ws(' ', p.first_name, p.last_name, p.email, p.phone) ILIKE '%' || $3 || '%')`;

  const { rows: count } = await pool.query<{ n: number }>(`WITH ${PEOPLE_CTE} SELECT count(*)::int AS n FROM people p ${filter}`, [role, status, search]);
  const total = count[0]!.n;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(q.page ?? 1, totalPages);
  const { rows } = await pool.query<PersonRow>(
    `${PERSON_SELECT} ${filter} ORDER BY p.created_at DESC, p.user_id DESC LIMIT $4 OFFSET $5`,
    [role, status, search, pageSize, (page - 1) * pageSize],
  );
  res.json({ data: rows.map(toUser), page, pageSize, total, totalPages });
});

adminUsersRouter.get('/users/:id', async (req, res) => {
  res.json(toUser(await loadUser(parseId(req.params.id, 'User'))));
});

// ------------------------------------------------------------------ suspension
const suspensionBody = z.object({
  suspended: z.boolean({ error: 'Choose suspend or reinstate.' }),
  reason: z.string().trim().max(500).optional(),
});

/**
 * Suspending signs the person out everywhere and blocks sign-in until reinstated; they are told why.
 * An owner's facilities disappear from Discover while they are suspended (and can't be booked).
 * Admins can't be suspended from here, and nobody can suspend themselves.
 */
adminUsersRouter.patch('/users/:id/suspension', async (req, res) => {
  const admin = authOf(req);
  const id = parseId(req.params.id, 'User');
  const body = suspensionBody.parse(req.body);

  const user = await withTransaction(async (db) => {
    const { rowCount } = await db.query('SELECT 1 FROM users WHERE user_id = $1 FOR UPDATE', [id]);
    if (!rowCount) throw notFound('That user couldn’t be found.');
    const u = await loadUser(id, db);
    if (id === admin.userId) throw forbidden('You can’t suspend your own account.');
    if (u.role === 'admin') throw forbidden('Admin accounts can’t be suspended from here.');

    if (body.suspended) {
      if (u.status === 'suspended') throw conflict('This account is already suspended.');
      if (u.status === 'deactivated') throw conflict('This account was closed by its owner, so there is nothing to suspend.');
      const reason = body.reason ?? '';
      if (reason.length < MIN_SUSPENSION_REASON) {
        throw conflict(`Give a reason (at least ${MIN_SUSPENSION_REASON} characters). The person will see it when they try to sign in.`);
      }
      await db.query(
        `UPDATE users SET is_active = false, suspended_at = now(), suspension_reason = $2, suspended_by = $3,
                          refresh_token_hash = NULL, updated_at = CURRENT_TIMESTAMP
          WHERE user_id = $1`,
        [id, reason, admin.userId],
      );
      await db.query('UPDATE user_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL', [id]);
      await mailer
        .send(u.email, 'Your Matchify account has been suspended', `Hi ${u.first_name},\n\nYour Matchify account has been suspended: ${reason}\n\nIf you think this is a mistake, reply to this email.`)
        .catch((error) => log.error('[mail] suspension email failed', { error }));
    } else {
      if (u.status !== 'suspended') throw conflict('This account isn’t suspended.');
      await db.query(
        `UPDATE users SET is_active = true, suspended_at = NULL, suspension_reason = NULL, suspended_by = NULL, updated_at = CURRENT_TIMESTAMP
          WHERE user_id = $1`,
        [id],
      );
      await db.query(`SELECT 1 FROM create_notification($1, 'system', 'Account reinstated', 'Your Matchify account has been reinstated.')`, [id]);
      await mailer
        .send(u.email, 'Your Matchify account is active again', `Hi ${u.first_name},\n\nYour Matchify account has been reinstated. You can sign in again.`)
        .catch((error) => log.error('[mail] reinstatement email failed', { error }));
    }
    return loadUser(id, db);
  });
  res.json(toUser(user));
});
