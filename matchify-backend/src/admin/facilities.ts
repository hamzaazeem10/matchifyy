import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../auth/middleware.js';
import { pool, withTransaction, type Queryable } from '../db.js';
import { badRequest, conflict, notFound } from '../errors.js';
import { parseId } from '../venues/access.js';
import { COURT_BOOKABLE_SQL } from '../bookings/eligibility.js';

/** Admin review of facilities: approve or reject new ones, and close or reopen approved ones. */
export const adminFacilitiesRouter = Router();
adminFacilitiesRouter.use(requireAuth, requireRole('admin'));

const MIN_REASON_LENGTH = 10;

interface AdminRow {
  ground_id: string;
  ground_name: string;
  owner_id: string;
  first_name: string;
  last_name: string | null;
  city: string;
  operating_status: 'active' | 'temporarily_closed' | 'inactive';
  approval_status: 'pending' | 'approved' | 'rejected';
  approval_reason: string | null;
  created_at: Date;
  courts_count: number;
  hidden_reason: 'owner_inactive' | 'removed' | 'closed' | 'no_courts' | null;
  rating: number;
  total_reviews: number;
}

const ROW_SELECT = `
  SELECT g.ground_id, g.ground_name, g.owner_id, u.first_name, u.last_name, g.city, g.operating_status,
         g.approval_status, g.approval_reason, g.created_at, g.rating, g.total_reviews,
         (SELECT count(*)::int FROM courts c WHERE c.ground_id = g.ground_id) AS courts_count,
         -- Why an approved facility still isn't shown to players (same rules as Discover: GROUND_VISIBLE_SQL).
         CASE WHEN g.approval_status <> 'approved' THEN NULL
              WHEN NOT u.is_active THEN 'owner_inactive'
              WHEN NOT g.is_active THEN 'removed'
              WHEN g.operating_status <> 'active' THEN 'closed'
              WHEN NOT EXISTS (SELECT 1 FROM courts c WHERE c.ground_id = g.ground_id AND ${COURT_BOOKABLE_SQL}) THEN 'no_courts'
         END AS hidden_reason
    FROM grounds g JOIN users u ON u.user_id = g.owner_id`;

function toRow(r: AdminRow) {
  return {
    id: r.ground_id,
    name: r.ground_name,
    ownerId: r.owner_id,
    ownerName: [r.first_name, r.last_name].filter(Boolean).join(' '),
    city: r.city,
    status: r.operating_status,
    approval: r.approval_status,
    ...(r.approval_reason ? { approvalReason: r.approval_reason } : {}),
    submittedAt: r.created_at.toISOString(),
    courtsCount: r.courts_count,
    ...(r.hidden_reason ? { hiddenReason: r.hidden_reason } : {}),
    rating: Number(r.rating),
    reviewsCount: r.total_reviews,
  };
}

async function loadRow(id: string, db: Queryable = pool) {
  const { rows } = await db.query<AdminRow>(`${ROW_SELECT} WHERE g.ground_id = $1`, [id]);
  if (!rows[0]) throw notFound('That facility no longer exists.');
  return toRow(rows[0]);
}

async function notify(db: Queryable, userId: string, title: string, message: string) {
  await db.query(`SELECT 1 FROM create_notification($1, 'system', $2, $3)`, [userId, title, message]);
}

const listQuery = z.object({
  search: z.string().max(100).optional(),
  approval: z.enum(['pending', 'approved', 'rejected', 'all']).optional(),
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).transform((n) => Math.min(n, 500)).optional(),
});

adminFacilitiesRouter.get('/', async (req, res) => {
  const q = listQuery.parse(req.query);
  const pageSize = q.pageSize ?? 10;
  const filters = `WHERE ($1::text IS NULL OR g.approval_status = $1)
                     AND ($2::text IS NULL OR concat_ws(' ', g.ground_name, u.first_name, u.last_name, g.city) ILIKE '%' || $2 || '%')`;
  const approval = q.approval && q.approval !== 'all' ? q.approval : null;
  const search = q.search?.trim() ? q.search.trim().replace(/[%_\\]/g, (c) => `\\${c}`) : null;

  const [{ rows: counts }, { rows: pending }] = await Promise.all([
    pool.query<{ total: number }>(`SELECT count(*)::int AS total FROM grounds g JOIN users u ON u.user_id = g.owner_id ${filters}`, [approval, search]),
    pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM grounds WHERE approval_status = 'pending'`),
  ]);
  const total = counts[0]!.total;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(q.page ?? 1, totalPages);

  // Applications waiting longest come first; everything else alphabetically.
  const { rows } = await pool.query<AdminRow>(
    `${ROW_SELECT} ${filters}
     ORDER BY (g.approval_status = 'pending') DESC,
              CASE WHEN g.approval_status = 'pending' THEN g.created_at END ASC,
              g.ground_name ASC
     LIMIT $3 OFFSET $4`,
    [approval, search, pageSize, (page - 1) * pageSize],
  );
  res.json({ data: rows.map(toRow), page, pageSize, total, totalPages, pendingCount: pending[0]!.n });
});

const decisionBody = z.object({
  decision: z.enum(['approved', 'rejected'], { error: 'Choose approve or reject.' }),
  reason: z.string().max(500).optional().default(''),
});

adminFacilitiesRouter.patch('/:id/review', async (req, res) => {
  const id = parseId(req.params.id, 'Facility');
  const { decision, reason } = decisionBody.parse(req.body);
  if (decision === 'rejected' && reason.trim().length < MIN_REASON_LENGTH) {
    throw badRequest(`Tell the owner why (at least ${MIN_REASON_LENGTH} characters).`);
  }

  const row = await withTransaction(async (db) => {
    const { rows } = await db.query<{ approval_status: string; owner_id: string; ground_name: string }>(
      'SELECT approval_status, owner_id, ground_name FROM grounds WHERE ground_id = $1 FOR UPDATE',
      [id],
    );
    const facility = rows[0];
    if (!facility) throw notFound('That facility no longer exists.');
    if (facility.approval_status !== 'pending') throw conflict('This facility isn’t waiting for approval.');

    await db.query(
      `UPDATE grounds SET approval_status = $2, approval_reason = $3, approval_decided_at = now() WHERE ground_id = $1`,
      [id, decision, decision === 'rejected' ? reason.trim() : null],
    );
    await notify(
      db,
      facility.owner_id,
      decision === 'approved' ? 'Facility approved' : 'Facility not approved',
      decision === 'approved'
        ? `${facility.ground_name} is approved and now visible to players.`
        : `${facility.ground_name} wasn’t approved: ${reason.trim()} Edit the facility to send it for review again.`,
    );
    return loadRow(id, db);
  });
  res.json(row);
});

adminFacilitiesRouter.patch('/:id/status', async (req, res) => {
  const id = parseId(req.params.id, 'Facility');
  const { status } = z.object({ status: z.enum(['active', 'inactive'], { error: 'Choose active or inactive.' }) }).parse(req.body);

  const row = await withTransaction(async (db) => {
    const { rows } = await db.query<{ approval_status: string; owner_id: string; ground_name: string }>(
      'SELECT approval_status, owner_id, ground_name FROM grounds WHERE ground_id = $1 FOR UPDATE',
      [id],
    );
    const facility = rows[0];
    if (!facility) throw notFound('That facility no longer exists.');
    if (facility.approval_status !== 'approved') throw conflict('Only approved facilities can be opened or closed here.');
    await db.query('UPDATE grounds SET operating_status = $2, updated_at = CURRENT_TIMESTAMP WHERE ground_id = $1', [id, status]);
    await notify(
      db,
      facility.owner_id,
      status === 'inactive' ? 'Facility deactivated' : 'Facility reactivated',
      `${facility.ground_name} was ${status === 'inactive' ? 'deactivated' : 'reactivated'} by Matchify.`,
    );
    return loadRow(id, db);
  });
  res.json(row);
});
