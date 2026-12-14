import { HttpError } from '../errors.js';
import { assertCanBook } from '../attendance/penalties.js';
import { LOW_RELIABILITY, reliabilityOf } from '../people/reliability.js';
import type { Queryable } from '../db.js';
import { time12 } from './actions.js';
import { BOOKING_ELIGIBLE_SQL, ELIGIBLE_FROM, WITHIN_WINDOW_SQL } from './eligibility.js';
import { ownerSettings } from './settings.js';

/*
 * The checks a booking goes through, asked before paying: GET /bookings/check?slot_id=. A player finds out about a
 * clash, a paused account or a changed price when they pick a time, not after choosing how to pay. It changes nothing
 * and reserves nothing; POST /bookings checks everything again and has the last word.
 */

export interface Clash {
  start_time: string;
  end_time: string;
  ground_name: string;
}

/** Another live booking of this player that overlaps these hours, or undefined. Also used by POST /bookings. */
export async function clashFor(db: Queryable, userId: string, slot: { slot_date: string; start_time: string; end_time: string }): Promise<Clash | undefined> {
  const { rows } = await db.query<Clash>(
    `SELECT s.start_time, s.end_time, g.ground_name
       FROM bookings b JOIN slots s ON s.slot_id = b.slot_id JOIN courts c ON c.court_id = s.court_id JOIN grounds g ON g.ground_id = c.ground_id
      WHERE b.user_id = $1 AND b.booking_status IN ('Pending', 'Confirmed') AND s.slot_date = $2
        AND s.start_time < $4::time AND s.end_time > $3::time
      LIMIT 1`,
    [userId, slot.slot_date, slot.start_time, slot.end_time],
  );
  return rows[0];
}

export const clashMessage = (c: Clash) => `You already have a booking at ${c.ground_name} from ${time12(c.start_time)} to ${time12(c.end_time)} that day.`;

export type ProblemCode = 'unavailable' | 'too_far_ahead' | 'own_facility' | 'paused' | 'clash';

export interface BookingCheck {
  ok: boolean;
  /** Why it can't be booked, most important first. */
  problems: { code: ProblemCode; message: string }[];
  /** The price now; the page warns when it isn't the one it showed. */
  price: number | null;
  /** false when the facility asks for payment up front, or after too many missed bookings. */
  cashAllowed: boolean;
}

export async function checkBooking(db: Queryable, userId: string, slotId: string): Promise<BookingCheck> {
  const { rows } = await db.query<{ slot_date: string; start_time: string; end_time: string; price: number; owner_id: string; ground_name: string; within_window: boolean; eligible: boolean }>(
    `SELECT s.slot_date, s.start_time, s.end_time, s.price, g.owner_id, g.ground_name, ${WITHIN_WINDOW_SQL} AS within_window, (${BOOKING_ELIGIBLE_SQL}) AS eligible
       ${ELIGIBLE_FROM} WHERE s.slot_id = $1`,
    [slotId],
  );
  const slot = rows[0];
  if (!slot) return { ok: false, problems: [{ code: 'unavailable', message: 'That slot is no longer available. Please choose another time.' }], price: null, cashAllowed: false };

  const problems: BookingCheck['problems'] = [];
  const rules = await ownerSettings(slot.owner_id, db);
  if (slot.owner_id === userId) problems.push({ code: 'own_facility', message: 'You can’t book a court at your own facility.' });
  if (!slot.within_window) problems.push({ code: 'too_far_ahead', message: `${slot.ground_name} accepts bookings up to ${rules.advanceBookingDays} days ahead.` });
  else if (!slot.eligible) problems.push({ code: 'unavailable', message: 'That slot is no longer available. Please choose another time.' });
  try {
    await assertCanBook(userId, db);
  } catch (error) {
    if (!(error instanceof HttpError)) throw error;
    problems.push({ code: 'paused', message: error.message });
  }
  const clash = await clashFor(db, userId, slot);
  if (clash) problems.push({ code: 'clash', message: clashMessage(clash) });

  const score = (await reliabilityOf([userId], db))[userId]?.score;
  return { ok: problems.length === 0, problems, price: Number(slot.price), cashAllowed: !rules.requireAdvancePayment && !(score !== undefined && score < LOW_RELIABILITY) };
}
