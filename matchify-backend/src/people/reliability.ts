import { Router } from 'express';
import { z } from 'zod';
import { authOf, requireAuth } from '../auth/middleware.js';
import { pool, type Queryable } from '../db.js';
import { badRequest } from '../errors.js';

/** Players below this score are flagged to owners and must pay up front (no "pay at the venue"). */
export const LOW_RELIABILITY = 40;

type Tier = 'Excellent' | 'Good' | 'Fair' | 'Low';
const tierFor = (score: number): Tier => (score >= 85 ? 'Excellent' : score >= 70 ? 'Good' : score >= 50 ? 'Fair' : 'Low');

export interface Reliability {
  score: number;
  tier: Tier;
  attended: number;
  noShows: number;
  reviewsCount: number;
  averageRating: number | null;
  isNew: boolean;
  /** Cancelled after the free window (lowers the score; not a no-show). */
  lateCancellations: number;
  /** Bank-transfer holds that ran out with nothing paid (lowers the score). */
  missedPayments: number;
  /** Completed bookings that were paid before the session started (raise the score). */
  onTimePayments: number;
}

interface Row {
  user_id: string;
  score: number;
  attended: number;
  no_shows: number;
  reviews_count: number;
  average_rating: number | null;
  late_cancellations: number;
  missed_payments: number;
  on_time_payments: number;
}

/**
 * Reliability for several players at once, computed by the database's reliability_breakdown() from recorded
 * attendance (bookings and matches), player reviews, late cancellations and payment behaviour (migration 023). Same formula as the web app's computeReliability().
 */
export async function reliabilityOf(userIds: string[], db: Queryable = pool): Promise<Record<string, Reliability>> {
  if (userIds.length === 0) return {};
  const { rows } = await db.query<Row>(
    `SELECT u.user_id, r.*, f.* FROM users u CROSS JOIN LATERAL reliability_breakdown(u.user_id) r CROSS JOIN LATERAL reliability_factors(u.user_id) f
      WHERE u.user_id = ANY($1::bigint[])`,
    [userIds],
  );
  return Object.fromEntries(
    rows.map((r) => [
      r.user_id,
      {
        score: r.score,
        tier: tierFor(r.score),
        attended: r.attended,
        noShows: r.no_shows,
        reviewsCount: r.reviews_count,
        averageRating: r.average_rating === null ? null : Number(r.average_rating),
        isNew: r.attended + r.no_shows + r.reviews_count === 0,
        lateCancellations: r.late_cancellations,
        missedPayments: r.missed_payments,
        onTimePayments: r.on_time_payments,
      },
    ]),
  );
}

/** Recomputes and stores users.reliability_score; returns the new score. */
export async function refreshReliability(userId: string, db: Queryable = pool): Promise<number> {
  const { rows } = await db.query<{ score: number }>('SELECT refresh_reliability($1) AS score', [userId]);
  return Number(rows[0]!.score);
}

export const playersRouter = Router();
playersRouter.use(requireAuth);

/** What owners, hosts and other players see about someone else: a coarse tier, never the score or its inputs. */
export interface ReliabilityTierView {
  reliabilityTier: Tier;
  isNew: boolean;
  /** Below LOW_RELIABILITY: this player must pay up front (a booking rule, not the score). */
  paysUpFront: boolean;
}
export const tierView = (r: Reliability): ReliabilityTierView => ({ reliabilityTier: r.tier, isNew: r.isNew, paysUpFront: r.score < LOW_RELIABILITY });

/**
 * GET /players/reliability?ids=1,2,3 — the warning on owners' booking lists. The full breakdown (score, attended,
 * no-shows) only for the player themself and for admins; everyone else gets the tier view.
 */
playersRouter.get('/reliability', async (req, res) => {
  const { ids } = z.object({ ids: z.string().max(2000) }).parse(req.query);
  // Ids that can't be players (not numbers) are simply left out of the answer.
  const list = [...new Set(ids.split(',').map((s) => s.trim()).filter((id) => /^\d{1,18}$/.test(id)))];
  if (list.length > 200) throw badRequest('Ask for at most 200 players at once.');
  const all = await reliabilityOf(list);
  const { userId, role } = authOf(req);
  res.json(Object.fromEntries(Object.entries(all).map(([id, r]) => [id, id === userId || role === 'admin' ? r : tierView(r)])));
});
