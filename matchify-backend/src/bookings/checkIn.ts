/**
 * POST /bookings/:id/check-in — the venue verifies the player's check-in code (migration 021).
 *
 * Only the facility's owner, or staff who manage it, can check a booking in; a player can never check themselves in,
 * and anyone else gets "not found". The code must belong to this booking, the booking must be confirmed, the session
 * must be inside its check-in window (from CHECK_IN_OPENS_MINUTES before the start until the end), and the code must
 * not have been used. A successful check-in records the time and who verified it, marks the player present and uses
 * the code up. Wrong codes are counted per booking: after CHECK_IN_MAX_ATTEMPTS the booking is locked for
 * CHECK_IN_LOCK_MINUTES. The booking row and its code are locked for the whole check, so two devices verifying at
 * once can't both succeed.
 *
 * Error responses carry errors.reason: not_confirmed, cancelled, already_checked_in, expired, too_early, locked,
 * invalid_code (with errors.attemptsLeft) or no_code.
 */
import { timingSafeEqual } from 'node:crypto';
import type { Request } from 'express';
import { z } from 'zod';
import { authOf } from '../auth/middleware.js';
import { withTransaction } from '../db.js';
import { HttpError, conflict, forbidden, notFound } from '../errors.js';
import { refreshReliability } from '../people/reliability.js';
import { managesGround, parseId } from '../venues/access.js';
import { describe, lockBooking, notify } from './actions.js';
import { CHECK_IN_LOCK_MINUTES, CHECK_IN_MAX_ATTEMPTS, CHECK_IN_OPENS_MINUTES, checkInOpensAt, normaliseToken, pkTime } from './lifecycle.js';
import { loadBooking, reference, toBooking, type BookingRow } from './view.js';

const body = z
  .object({
    token: z
      .string({ error: 'Enter the check-in code the player shows you.' })
      .trim()
      .min(1, 'Enter the check-in code the player shows you.')
      .max(20, 'That’s longer than a check-in code. Check it and try again.'),
  })
  .strict();

function sameCode(typed: string, stored: string): boolean {
  const a = Buffer.from(typed);
  const b = Buffer.from(stored);
  return a.length === b.length && timingSafeEqual(a, b);
}

type Result = { ok: true; row: BookingRow } | { ok: false; error: HttpError };

export async function checkInBooking(req: Request): Promise<ReturnType<typeof toBooking>> {
  const auth = authOf(req);
  if (auth.role !== 'ground_owner' && auth.role !== 'facility_staff') {
    throw forbidden('Only the venue can check a booking in. Show your check-in code to the venue staff when you arrive.');
  }
  const id = parseId(req.params.id as string, 'Booking');
  const typed = normaliseToken(body.parse(req.body ?? {}).token);

  // Wrong codes must be counted even though the request fails, so the transaction returns the error instead of
  // throwing it (a throw would roll the count back).
  const result: Result = await withTransaction(async (db) => {
    const b = await lockBooking(db, id);
    if (b.user_id === auth.userId) throw forbidden('You can’t check in your own booking. The venue verifies your code when you arrive.');
    if (b.owner_id !== auth.userId && !(await managesGround(db, b.ground_id, auth.userId))) {
      throw notFound('Booking not found. It may have been removed.');
    }
    const { rows } = await db.query<{
      token: string; verified_at: Date | null; failed_attempts: number; locked_until: Date | null; locked: boolean; too_early: boolean; ended: boolean;
    }>(
      `SELECT k.token, k.verified_at, k.failed_attempts, k.locked_until, coalesce(k.locked_until > now(), false) AS locked,
              ($2::date + $3::time) - make_interval(mins => $5) > app_now() AS too_early,
              ($2::date + $4::time) <= app_now() AS ended
         FROM booking_check_ins k WHERE k.booking_id = $1 FOR UPDATE`,
      [id, b.slot_date, b.start_time, b.end_time, CHECK_IN_OPENS_MINUTES],
    );
    const k = rows[0];
    const ref = reference(id);

    if (k?.verified_at) {
      throw conflict(`${ref} was already checked in at ${pkTime(k.verified_at)}. A check-in code works only once.`, { reason: 'already_checked_in' });
    }
    if (b.booking_status === 'Pending') {
      throw conflict(`${ref} isn’t confirmed yet. Confirm it (or approve the player’s payment) before checking the player in.`, { reason: 'not_confirmed' });
    }
    if (b.booking_status === 'Cancelled' || b.booking_status === 'Rejected') {
      const what = b.cancelled_by === 'system' ? 'expired' : b.booking_status === 'Rejected' ? 'was rejected' : 'was cancelled';
      throw conflict(`${ref} ${what}, so it can’t be checked in.`, { reason: 'cancelled' });
    }
    if (b.booking_status === 'Completed' || k?.ended) {
      throw conflict(`The session for ${ref} has ended, so its check-in code has expired.`, { reason: 'expired' });
    }
    if (!k) throw conflict(`${ref} has no check-in code. Record attendance under Attendance instead.`, { reason: 'no_code' });
    if (k.locked) {
      throw new HttpError(429, `Too many wrong codes for ${ref}. Try again after ${pkTime(k.locked_until!)}.`, { reason: 'locked' });
    }
    if (k.too_early) {
      throw conflict(`Check-in for ${ref} opens at ${pkTime(checkInOpensAt(b.starts_at))}, an hour before the session.`, { reason: 'too_early' });
    }

    if (!sameCode(typed, k.token)) {
      const failed = k.failed_attempts + 1;
      if (failed >= CHECK_IN_MAX_ATTEMPTS) {
        const { rows: lock } = await db.query<{ until: Date }>(
          `UPDATE booking_check_ins SET failed_attempts = 0, last_attempt_at = now(),
                  locked_until = now() + make_interval(mins => $2) WHERE booking_id = $1 RETURNING locked_until AS until`,
          [id, CHECK_IN_LOCK_MINUTES],
        );
        return {
          ok: false,
          error: new HttpError(429, `That code is wrong, and there have been too many wrong tries. Check-in for ${ref} is locked until ${pkTime(lock[0]!.until)}.`, { reason: 'locked' }),
        };
      }
      await db.query(`UPDATE booking_check_ins SET failed_attempts = $2, last_attempt_at = now() WHERE booking_id = $1`, [id, failed]);
      const left = CHECK_IN_MAX_ATTEMPTS - failed;
      return {
        ok: false,
        error: new HttpError(422, `That code doesn’t match ${ref}. Check it with the player and try again (${left} ${left === 1 ? 'try' : 'tries'} left).`, {
          reason: 'invalid_code',
          attemptsLeft: String(left),
        }),
      };
    }

    // The code is right: use it up, and record the player as present.
    await db.query(
      `UPDATE booking_check_ins SET verified_at = now(), verified_by = $2, failed_attempts = 0, locked_until = NULL, last_attempt_at = now()
        WHERE booking_id = $1`,
      [id, auth.userId],
    );
    const before = b.attendance_status;
    await db.query(
      `INSERT INTO booking_attendance (booking_id, status, marked_at, marked_by, no_show_processed, notes)
       VALUES ($1, 'Present', now(), $2, false, 'check-in code verified')
       ON CONFLICT (booking_id) DO UPDATE SET status = 'Present', marked_at = now(), marked_by = $2, no_show_processed = false,
              notes = concat_ws(E'\\n', booking_attendance.notes, 'check-in code verified'), updated_at = now()`,
      [id, auth.userId],
    );
    if (before === 'Absent') {
      // Marked as a no-show earlier in the session, but the player did turn up: the penalty is reversed.
      const { rows: s } = await db.query<{ score: number }>('SELECT coalesce(reliability_score, 100) AS score FROM users WHERE user_id = $1', [b.user_id]);
      const after = await refreshReliability(b.user_id, db);
      await db.query(
        `INSERT INTO penalty_log (user_id, booking_id, reason, score_before, score_after, delta, source) VALUES ($1, $2, 'no_show_reversed', $3, $4, $5, 'owner')`,
        [b.user_id, id, Number(s[0]!.score), after, after - Number(s[0]!.score)],
      );
    }
    await notify(db, b.user_id, 'Checked in', `${b.ground_name} checked you in for ${describe(b)}. Enjoy your game!`, id);
    return { ok: true, row: await loadBooking(id, db) };
  });

  if (!result.ok) throw result.error;
  return toBooking(result.row, 'venue');
}
