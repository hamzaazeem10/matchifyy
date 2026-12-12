/**
 * Join requests (6.5): the per-player rate limit, and lapsing pending requests that can no longer be accepted.
 */
import { rateLimit } from 'express-rate-limit';
import { authOf } from '../auth/middleware.js';
import { config } from '../config.js';
import { pool, type Queryable } from '../db.js';
import { log } from '../logger.js';
import { limiterStore } from '../rateLimitStore.js';
import { JOIN_REQUESTS_PER_10_MIN } from '../ai/matchingConfig.js';

export const joinLimiter = rateLimit({
  windowMs: 10 * 60_000,
  limit: JOIN_REQUESTS_PER_10_MIN,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: limiterStore('join-requests'),
  keyGenerator: (req) => `join:${authOf(req).userId}`,
  skip: () => !config.RATE_LIMIT,
  handler: (_req, res) => void res.status(429).json({ message: 'Too many join requests. Please wait a few minutes and try again.' }),
});

/** At most this many requests lapse per call, so one sweep never runs unbounded. */
const BATCH = 500;

/**
 * Pending requests for matches that have started, filled up or been cancelled lapse (status Cancelled) and their
 * players are told once. Safe to run any number of times: a lapsed request is no longer pending. `matchId` limits it
 * to one match (called inside the approval transaction when the last spot goes).
 */
export async function expireJoinRequests(db: Queryable = pool, matchId: string | null = null): Promise<number> {
  const { rows } = await db.query<{ request_id: string; user_id: string; match_id: string; title: string; why: string }>(
    `WITH due AS (
       SELECT jr.request_id, jr.user_id, m.match_id, m.title,
              CASE WHEN m.match_status = 'Cancelled' THEN 'was cancelled'
                   WHEN (s.slot_date + s.start_time) <= app_now() THEN 'has started'
                   ELSE 'is now full' END AS why
         FROM join_requests jr
         JOIN matches m ON m.match_id = jr.match_id
         JOIN bookings b ON b.booking_id = m.booking_id JOIN slots s ON s.slot_id = b.slot_id
        WHERE jr.request_status = 'Pending' AND ($1::bigint IS NULL OR m.match_id = $1::bigint)
          AND (m.match_status = 'Cancelled' OR (s.slot_date + s.start_time) <= app_now()
               OR (SELECT count(*) FROM match_players mp WHERE mp.match_id = m.match_id AND mp.player_status = 'Active') >= m.max_players)
        ORDER BY jr.request_id
        LIMIT ${BATCH}
     )
     UPDATE join_requests jr SET request_status = 'Cancelled', responded_at = CURRENT_TIMESTAMP
       FROM due WHERE jr.request_id = due.request_id AND jr.request_status = 'Pending'
     RETURNING due.request_id, due.user_id, due.match_id, due.title, due.why`,
    [matchId],
  );
  for (const r of rows) {
    try {
      await db.query('SELECT 1 FROM create_notification($1, $2, $3, $4, NULL, $5, $6)', [
        r.user_id, 'join_request', 'Join request closed', `Your request to join ${r.title} has lapsed: the match ${r.why}.`, r.match_id, r.request_id,
      ]);
    } catch (error) {
      log.warn('[matches] request-closed notification failed', { requestId: r.request_id, error }); // the lapse itself stands
    }
  }
  return rows.length;
}
