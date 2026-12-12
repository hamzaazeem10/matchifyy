/**
 * No-show & attendance (6.8) endpoints. Mounted at /api before the other routers; every route checks its own access.
 *   GET  /players/me/reliability              own score with its breakdown, penalties, booking pause and tips
 *   GET  /bookings/:id/cancellation-preview   the player's own booking: may they cancel now, and the refund
 *   GET  /grounds/:id/cancellation-policy     the facility's policy (owner)
 *   PUT  /grounds/:id/cancellation-policy     owner saves a policy (needs docs/attendance_schema_change.sql)
 *   POST /admin/no-shows/detect               admin runs no-show detection (idempotent)
 *   POST /admin/penalties/:id/revoke          admin lifts a warning or booking pause (audited)
 */
import { Router } from 'express';
import { z } from 'zod';
import { authOf, requireAuth, requireRole } from '../auth/middleware.js';
import { pool, withTransaction } from '../db.js';
import { HttpError, notFound } from '../errors.js';
import { reliabilityOf } from '../people/reliability.js';
import { assertOwnsGround, parseId } from '../venues/access.js';
import { activeSuspension, cancellationFacts, detectNoShows, facilityPolicy, hasPolicyColumn, revokePenalty } from './penalties.js';
import { RELIABILITY_FORMULA, cancellationPolicySchema, computeCancellation, reliabilityTips } from './rules.js';

export const attendanceRouter = Router();

attendanceRouter.get('/players/me/reliability', requireAuth, async (req, res) => {
  const me = authOf(req).userId;
  const [rel, suspension, history, late] = await Promise.all([
    reliabilityOf([me]).then((r) => r[me]!),
    activeSuspension(me),
    pool.query<{ log_id: string; reason: string; delta: string; score_after: string; created_at: Date }>(
      `SELECT log_id, reason, delta, score_after, created_at FROM penalty_log
        WHERE user_id = $1 AND reason NOT LIKE 'attendance_audit:%' ORDER BY created_at DESC, log_id DESC LIMIT 20`,
      [me],
    ),
    pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM penalty_log WHERE user_id = $1 AND reason = 'late_cancellation'`, [me]),
  ]);
  const suspendedUntil = suspension?.until.toISOString() ?? null;
  res.json({
    ...rel,
    lateCancellations: late.rows[0]!.n,
    formula: RELIABILITY_FORMULA,
    suspendedUntil,
    history: history.rows.map((h) => ({ id: h.log_id, reason: h.reason, delta: Number(h.delta), scoreAfter: Number(h.score_after), at: h.created_at })),
    tips: reliabilityTips({ ...rel, suspendedUntil }),
  });
});

attendanceRouter.get('/bookings/:id/cancellation-preview', requireAuth, async (req, res) => {
  const id = parseId(req.params.id, 'Booking');
  const { rows } = await pool.query<{ user_id: string }>('SELECT user_id FROM bookings WHERE booking_id = $1', [id]);
  if (rows[0]?.user_id !== authOf(req).userId) throw notFound('Booking not found. It may have been removed.');
  const facts = await cancellationFacts(id);
  const outcome = computeCancellation(facts, facts.now);
  const freeUntil = facts.policy.freeHours > 0 ? new Date(facts.startsAt.getTime() - facts.policy.freeHours * 3_600_000).toISOString() : null;
  res.json({ ...outcome, amount: facts.amount, policy: facts.policy, freeUntil, startsAt: facts.startsAt.toISOString() });
});

const owned = Router({ mergeParams: true });
owned.use(requireAuth, requireRole('ground_owner'));
owned.get('/', async (req, res) => {
  const id = parseId((req.params as { id?: string }).id, 'Facility');
  await assertOwnsGround(pool, id, authOf(req).userId);
  res.json({ ...(await facilityPolicy(id)), editable: await hasPolicyColumn('grounds') });
});
owned.put('/', async (req, res) => {
  const id = parseId((req.params as { id?: string }).id, 'Facility');
  const policy = cancellationPolicySchema.parse(req.body);
  await assertOwnsGround(pool, id, authOf(req).userId);
  if (!(await hasPolicyColumn('grounds'))) {
    throw new HttpError(422, 'Custom cancellation policies need a database update that hasn’t been applied yet. Your free-cancellation hours in booking settings still apply.');
  }
  await pool.query('UPDATE grounds SET cancellation_policy = $2 WHERE ground_id = $1', [id, JSON.stringify(policy)]);
  res.json({ policy, custom: true, editable: true });
});
attendanceRouter.use('/grounds/:id/cancellation-policy', owned);

attendanceRouter.post('/admin/no-shows/detect', requireAuth, requireRole('admin'), async (_req, res) => {
  const { flagged } = await withTransaction((db) => detectNoShows(db));
  res.json({ flagged });
});

attendanceRouter.post('/admin/penalties/:id/revoke', requireAuth, requireRole('admin'), async (req, res) => {
  const id = parseId(req.params.id, 'Penalty');
  z.object({}).strict().parse(req.body ?? {});
  await withTransaction((db) => revokePenalty(id, authOf(req).userId, db));
  res.json({ revoked: id });
});
