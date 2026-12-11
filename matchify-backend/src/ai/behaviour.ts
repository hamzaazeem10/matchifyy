/*
 * User behaviour analysis (proposal 6.14): an anonymised, platform-level summary of how players book, for the admin AI
 * page. Counts and shares only: no names, no user ids leave this query.
 *
 * Tracks what the proposal lists: when people play (busiest day and hour, weekend share), how far ahead they book,
 * preferred sports, cancellation patterns, paying in advance, coming back, and no-shows.
 *
 * A no-show is a session the owner marked Absent (booking_attendance). There is no "No-Show" booking status: a missed
 * session still ends as Completed, so counting by booking status always gave 0.
 */
import { pool, type Queryable } from '../db.js';
import { liveBooking } from '../bookings/eligibility.js';

/** SQL: the booking aliased `alias` was marked as a no-show by the venue. The one definition used everywhere. */
export const isNoShow = (alias: string) => `EXISTS (SELECT 1 FROM booking_attendance ba WHERE ba.booking_id = ${alias}.booking_id AND ba.status = 'Absent')`;
/** SQL: the venue recorded attendance (present or absent) for the booking aliased `alias`. */
const isMarked = (alias: string) => `EXISTS (SELECT 1 FROM booking_attendance ba WHERE ba.booking_id = ${alias}.booking_id AND ba.status IN ('Present', 'Absent'))`;

export const BEHAVIOUR_DAYS = 60;

export interface BehaviourSummary {
  bookings: number;
  busiest_hour: number | null;
  busiest_day: number | null;
  /** Share of (not cancelled) bookings on Saturday or Sunday. */
  weekend_share: number | null;
  avg_lead_hours: number | null;
  prepaid_share: number | null;
  repeat_share: number | null;
  /** No-shows over sessions whose attendance was recorded. */
  noshow_rate: number | null;
  /** Bookings the player cancelled, over all bookings made. */
  cancel_rate: number | null;
  /** Of cancellations by the player, the share made within 24 hours of the session. */
  late_cancel_share: number | null;
  top_sports: { sport: string; share: number }[];
}

export async function behaviourSummary(db: Queryable = pool): Promise<BehaviourSummary> {
  const { rows } = await db.query<Omit<BehaviourSummary, 'top_sports'> & { top_sports: BehaviourSummary['top_sports'] | null }>(
    `WITH every AS (
       SELECT b.booking_id, b.user_id, b.booking_status, b.booked_at, b.cancelled_at, b.cancelled_by, s.slot_date, s.start_time, sp.sport_name
         FROM bookings b JOIN slots s ON s.slot_id = b.slot_id JOIN courts c ON c.court_id = s.court_id JOIN sports sp ON sp.sport_id = c.sport_id
        WHERE s.slot_date > app_now()::date - $1::int
     ), b AS (
       SELECT e.*, EXISTS (SELECT 1 FROM payments p WHERE p.booking_id = e.booking_id AND p.payment_status = 'Paid') AS prepaid
         FROM every e WHERE ${liveBooking('e')}
     )
     SELECT (SELECT count(*)::int FROM b) AS bookings,
            (SELECT extract(hour FROM start_time)::int FROM b GROUP BY 1 ORDER BY count(*) DESC, 1 LIMIT 1) AS busiest_hour,
            (SELECT extract(isodow FROM slot_date)::int FROM b GROUP BY 1 ORDER BY count(*) DESC, 1 LIMIT 1) AS busiest_day,
            (SELECT avg((extract(isodow FROM slot_date) IN (6, 7))::int)::float FROM b) AS weekend_share,
            (SELECT avg(extract(epoch FROM ((slot_date + start_time) - (booked_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Karachi'))) / 3600)::float FROM b) AS avg_lead_hours,
            (SELECT avg(prepaid::int)::float FROM b) AS prepaid_share,
            (SELECT avg((n > 1)::int)::float FROM (SELECT user_id, count(*) AS n FROM b GROUP BY 1) x) AS repeat_share,
            (SELECT (count(*) FILTER (WHERE ${isNoShow('b')}))::float / nullif(count(*) FILTER (WHERE ${isMarked('b')}), 0) FROM b) AS noshow_rate,
            (SELECT (count(*) FILTER (WHERE booking_status = 'Cancelled' AND cancelled_by = 'player'))::float / nullif(count(*), 0) FROM every) AS cancel_rate,
            (SELECT avg(((slot_date + start_time) - (cancelled_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Karachi') < interval '24 hours')::int)::float
               FROM every WHERE booking_status = 'Cancelled' AND cancelled_by = 'player' AND cancelled_at IS NOT NULL) AS late_cancel_share,
            (SELECT json_agg(json_build_object('sport', sport_name, 'share', share) ORDER BY share DESC, sport_name)
               FROM (SELECT sport_name, round(count(*)::numeric / sum(count(*)) OVER (), 3)::float AS share FROM b GROUP BY 1 ORDER BY count(*) DESC, 1 LIMIT 3) t) AS top_sports`,
    [BEHAVIOUR_DAYS],
  );
  const r = rows[0]!;
  return { ...r, top_sports: r.top_sports ?? [] };
}
