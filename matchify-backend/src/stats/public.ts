import { Router } from 'express';
import { pool } from '../db.js';

/*
 * Real platform numbers for the public landing page (no sign-in): approved open facilities, players, sessions played,
 * and open matches still to come. Counted at most every 10 minutes.
 */

export interface PublicStats {
  facilities: number;
  players: number;
  gamesPlayed: number;
  openMatches: number;
}

const TTL_MS = 10 * 60_000;
let cache: { at: number; data: PublicStats } | null = null;

export async function publicStats(now = Date.now()): Promise<PublicStats> {
  if (cache && now - cache.at < TTL_MS) return cache.data;
  const { rows } = await pool.query<PublicStats>(
    `SELECT
       (SELECT count(*)::int FROM grounds g JOIN users o ON o.user_id = g.owner_id
         WHERE g.approval_status = 'approved' AND g.operating_status = 'active' AND o.is_active AND o.suspended_at IS NULL) AS facilities,
       (SELECT count(DISTINCT u.user_id)::int FROM users u JOIN user_roles ur ON ur.user_id = u.user_id JOIN roles r ON r.role_id = ur.role_id
         WHERE u.is_active AND NOT coalesce(u.is_simulated, false)
           AND lower(regexp_replace(r.role_name, '[\\s_-]+', '', 'g')) IN ('player', 'teamcaptain', 'captain')) AS players,
       (SELECT count(*)::int FROM bookings b JOIN users u ON u.user_id = b.user_id
         WHERE b.booking_status = 'Completed' AND NOT coalesce(u.is_simulated, false)) AS "gamesPlayed",
       (SELECT count(*)::int FROM matches m JOIN bookings b ON b.booking_id = m.booking_id JOIN slots s ON s.slot_id = b.slot_id
         WHERE m.match_status = 'Open' AND (s.slot_date + s.start_time) > app_now()) AS "openMatches"`,
  );
  cache = { at: now, data: rows[0]! };
  return cache.data;
}

export function resetPublicStats(): void {
  cache = null;
}

export const statsRouter = Router();

statsRouter.get('/public', async (_req, res) => {
  res.set('Cache-Control', 'public, max-age=300');
  res.json(await publicStats());
});
