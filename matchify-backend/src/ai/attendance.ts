import { pool, type Queryable } from '../db.js';

/*
 * "I'm coming": a player confirms they'll turn up for an upcoming booking. Stored in ai_notification_log (kind
 * attendance_confirmed, key = booking id), whose unique (user, kind, key) makes it idempotent with no schema change.
 * A confirmed booking gets no "See you soon?" reminder, no owner alert, and the owner sees the confirmation. It is
 * not attendance: the venue still marks present or no-show after the session.
 */
export const CONFIRM_KIND = 'attendance_confirmed';

/** Which of these bookings their own player has confirmed. */
export async function attendanceConfirmed(bookingIds: string[], db: Queryable = pool): Promise<Set<string>> {
  if (!bookingIds.length) return new Set();
  const { rows } = await db.query<{ booking_id: string }>(
    `SELECT b.booking_id::text FROM bookings b
       JOIN ai_notification_log l ON l.user_id = b.user_id AND l.kind = $2 AND l.key = b.booking_id::text
      WHERE b.booking_id = ANY($1::bigint[])`,
    [bookingIds, CONFIRM_KIND],
  );
  return new Set(rows.map((r) => r.booking_id));
}
