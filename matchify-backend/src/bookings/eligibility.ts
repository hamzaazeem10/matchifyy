import { DEFAULT_SETTINGS } from './settings.js';

/*
 * Which slots the booking system would actually accept, as SQL conditions to put in a WHERE clause. It is the union
 * of every check a booking goes through, so anything that uses it (the chat assistant's availability) never offers a
 * slot that POST /api/bookings would refuse:
 *
 *   visible to players      (venues/discovery.ts)  facility approved and open, owner account active, court active
 *   POST /api/bookings      (bookings/routes.ts)   facility approved, owner active, within the owner's advance-booking
 *                                                  window (DEFAULT_SETTINGS.advanceBookingDays when unset)
 *   create_booking()        (migration 002)        slot 'Available' (not booked or blocked), not started yet,
 *                                                  court and ground active, no live (pending/confirmed) booking on it
 *
 * Used by: Discover (venues/discovery.ts), the chat assistant (assistant/retrieval.ts), AI slot suggestions and rivals
 * (ai/suggestions.ts OPEN_SLOTS), and the window check in POST /api/bookings.
 *
 * Checks that depend on who is booking (an owner can't book their own facility, a player can't hold two bookings at
 * the same time, cash limits) are applied separately, with the viewer known (see assistant/retrieval.ts).
 *
 * Expects these aliases: s = slots, c = courts, g = grounds, obs = owner_booking_settings (LEFT JOIN on the owner).
 */

/** The facility is one players can see and book at. */
/**
 * SQL: the booking aliased `alias` is live (it holds its slot and counts in statistics): anything but Cancelled or
 * Rejected. The one definition: every query that counts, fills or values bookings uses it.
 */
export const liveBooking = (alias = 'b') => `${alias}.booking_status NOT IN ('Cancelled', 'Rejected')`;

export const GROUND_VISIBLE_SQL = `g.approval_status = 'approved' AND g.operating_status = 'active' AND g.is_active
  AND EXISTS (SELECT 1 FROM users o WHERE o.user_id = g.owner_id AND o.is_active)`;

/** The court takes bookings. */
export const COURT_BOOKABLE_SQL = `c.court_status = 'active' AND c.is_active`;

/**
 * The owner's advance-booking window: the only place it is written. An owner's own setting wins; without one,
 * DEFAULT_SETTINGS.advanceBookingDays (bookings/settings.ts) applies. Used by POST /api/bookings, Discover, AI slot
 * suggestions and the chat assistant, so they can never disagree about how far ahead a slot can be booked.
 */
export const WITHIN_WINDOW_SQL = `s.slot_date <= app_now()::date + coalesce(obs.advance_booking_days, ${DEFAULT_SETTINGS.advanceBookingDays})`;

/** The slot itself can be booked right now. */
export const SLOT_BOOKABLE_SQL = `s.status = 'Available'
  AND (s.slot_date + s.start_time) > app_now()
  AND ${WITHIN_WINDOW_SQL}
  AND NOT EXISTS (SELECT 1 FROM bookings live WHERE live.slot_id = s.slot_id AND live.booking_status IN ('Pending', 'Confirmed'))`;

/** Everything together. */
export const BOOKING_ELIGIBLE_SQL = `${GROUND_VISIBLE_SQL} AND ${COURT_BOOKABLE_SQL} AND ${SLOT_BOOKABLE_SQL}`;

/** The FROM clause these conditions expect. */
export const ELIGIBLE_FROM = `
  FROM slots s
  JOIN courts c ON c.court_id = s.court_id
  JOIN grounds g ON g.ground_id = c.ground_id
  JOIN sports sp ON sp.sport_id = c.sport_id
  LEFT JOIN owner_booking_settings obs ON obs.owner_id = g.owner_id`;
