/*
 * Facility-management rules shared by the facility and court routes: sensible court capacities per sport, and the
 * checks that stop an owner from stranding players who already booked (closing a venue or court, or shrinking a court
 * below a match that was already organised on it).
 */
import type { Queryable } from '../db.js';
import { conflict } from '../errors.js';
import { liveBooking } from '../bookings/eligibility.js';

/** Most players one court of the sport can hold, squads and substitutes included. Other sports fall back to MAX_CAPACITY. */
export const SPORT_MAX_CAPACITY: Record<string, number> = {
  futsal: 16,
  cricket: 30,
  padel: 4,
  basketball: 15,
  badminton: 4,
  'table tennis': 4,
};
export const MAX_CAPACITY = 100;

/** Why a capacity doesn't fit the sport, or null. */
export function capacityProblem(sportName: string, capacity: number): string | null {
  if (!Number.isInteger(capacity) || capacity < 1) return 'Capacity must be a whole number of at least 1.';
  const max = SPORT_MAX_CAPACITY[sportName.toLowerCase()] ?? MAX_CAPACITY;
  return capacity > max ? `A ${sportName} court holds at most ${max} players.` : null;
}

/** Live bookings (pending or confirmed) for sessions that haven't started, at a facility or on a court. */
export async function upcomingBookings(db: Queryable, where: { groundId: string } | { courtId: string }): Promise<number> {
  const byGround = 'groundId' in where;
  const { rows } = await db.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM bookings b JOIN slots s ON s.slot_id = b.slot_id JOIN courts c ON c.court_id = s.court_id
      WHERE ${byGround ? 'c.ground_id' : 'c.court_id'} = $1 AND ${liveBooking('b')} AND b.booking_status <> 'Completed'
        AND (s.slot_date + s.start_time) > app_now()`,
    [byGround ? where.groundId : where.courtId],
  );
  return rows[0]!.n;
}

/** 409 when taking a facility or court out of service would leave upcoming bookings without a venue. */
export async function assertNoUpcomingBookings(db: Queryable, where: { groundId: string } | { courtId: string }, action: string): Promise<void> {
  const n = await upcomingBookings(db, where);
  if (n > 0) {
    throw conflict(`There ${n === 1 ? 'is 1 upcoming booking' : `are ${n} upcoming bookings`} here, so it can’t be ${action} yet. Cancel or move ${n === 1 ? 'it' : 'them'} first, or wait until ${n === 1 ? 'it has' : 'they have'} been played.`);
  }
}

/** 409 when a smaller capacity can't fit a match already organised on the court for a future session. */
export async function assertCapacityFitsMatches(db: Queryable, courtId: string, capacity: number): Promise<void> {
  const { rows } = await db.query<{ needed: number; title: string }>(
    `SELECT greatest(m.max_players,
                     (SELECT count(*)::int FROM match_players mp WHERE mp.match_id = m.match_id AND mp.player_status = 'Active')) AS needed,
            m.title
       FROM matches m JOIN bookings b ON b.booking_id = m.booking_id JOIN slots s ON s.slot_id = b.slot_id
      WHERE s.court_id = $1 AND m.match_status NOT IN ('Cancelled', 'Completed') AND (s.slot_date + s.start_time) > app_now()
      ORDER BY 1 DESC LIMIT 1`,
    [courtId],
  );
  const top = rows[0];
  if (top && top.needed > capacity) {
    throw conflict(`The upcoming match “${top.title}” on this court is for ${top.needed} players, so the capacity can’t go below ${top.needed}.`);
  }
}

/** Optional ?limit=&offset= for owner lists (bounded); the response stays an array, with X-Total-Count. */
export function listWindow(query: Record<string, unknown>): { limit: number; offset: number } {
  const limit = Math.min(500, Math.max(1, Number.parseInt(String(query.limit ?? '200'), 10) || 200));
  const offset = Math.max(0, Number.parseInt(String(query.offset ?? '0'), 10) || 0);
  return { limit, offset };
}
