/**
 * The booking tracker: the stages a player and the venue see for one booking, like an order tracker.
 *
 *   1. placed              the player booked (waiting for the venue, or for their bank transfer to be checked)
 *   2. confirmed           the venue accepted it (or it was confirmed automatically)
 *   3. awaiting_check_in   confirmed and upcoming: the player shows their check-in code at the venue
 *   4. checked_in          the venue verified the code (POST /bookings/:id/check-in)
 *   5. completed           the session ended
 *
 * Ways out of the pipeline: rejected (the venue declined the request), cancelled (by the player, the venue or an
 * administrator), expired (no payment or no confirmation in time: cancelled by the system) and no_show (confirmed,
 * but the player never checked in and the venue or the no-show check recorded them absent).
 *
 * Nothing here is stored: the stage comes from bookings.booking_status (unchanged since the original schema),
 * booking_check_ins (migration 021) and booking_attendance, so the database stays the single source of truth and
 * every existing query on booking_status keeps working. Payment is tracked separately (BookingDto.payment).
 */

/** The check-in window opens this long before the session starts and closes when the session ends. */
export const CHECK_IN_OPENS_MINUTES = 60;
/**
 * Check-in instructions added to the player's "confirmed" notifications (in app, push and email). The code itself is
 * never put in a notification or an email: the player opens the booking in Matchify to see it.
 */
export const CHECK_IN_HINT = ` At the venue, show the check-in code from this booking in Matchify. Check-in opens ${CHECK_IN_OPENS_MINUTES} minutes before the start.`;
/** Wrong codes allowed for one booking before it is locked for CHECK_IN_LOCK_MINUTES. */
export const CHECK_IN_MAX_ATTEMPTS = 5;
export const CHECK_IN_LOCK_MINUTES = 15;

export type StepKey = 'placed' | 'confirmed' | 'awaiting_check_in' | 'checked_in' | 'completed';
export type ExceptionKey = 'rejected' | 'cancelled' | 'expired' | 'no_show';
export type Stage = StepKey | ExceptionKey;
export type StepState = 'done' | 'current' | 'upcoming' | 'skipped';

export interface LifecycleStep {
  key: StepKey;
  label: string;
  state: StepState;
  /** When the step was reached (ISO), when it was. */
  at: string | null;
}

export interface Lifecycle {
  stage: Stage;
  /** Short words for the current stage, e.g. "Awaiting check-in". */
  label: string;
  /** One sentence on what happens next, or why it ended. */
  detail: string;
  /** No further change is possible. */
  final: boolean;
  /** While placed: who the booking is waiting on. */
  waitingOn: 'payment' | 'venue' | null;
  steps: LifecycleStep[];
  /** How the booking left the pipeline, shown after the last step it reached. */
  exception: { key: ExceptionKey; label: string; at: string | null; by: string | null; reason: string | null } | null;
}

export type CheckInState = 'awaiting_confirmation' | 'not_open' | 'open' | 'verified' | 'closed';

export interface CheckInView {
  state: CheckInState;
  opensAt: string;
  closesAt: string;
  verifiedAt: string | null;
  verifiedBy: string | null;
  /** The code to show at the venue ("ABCD-EFGH"): only ever sent to the player who made the booking. */
  code?: string;
  /** For the venue: wrong codes left before a short lock, and the lock's end when locked. */
  attemptsLeft?: number;
  lockedUntil?: string | null;
}

/** The facts the stage is worked out from (a subset of BookingRow, plus the clock). */
export interface LifecycleFacts {
  booking_status: string;
  booked_at: Date;
  confirmed_at: Date | null;
  completed_at: Date | null;
  cancelled_at: Date | null;
  cancelled_by: string | null;
  cancellation_reason: string | null;
  payment_method: string | null;
  payment_status: string | null;
  attendance_status: string | null;
  attendance_marked_at: Date | null;
  checked_in_at: Date | null;
  starts_at: Date;
  ends_at: Date;
  db_now: Date;
}

const iso = (d: Date | null | undefined) => (d ? new Date(d).toISOString() : null);

const STEP_LABELS: Record<StepKey, string> = {
  placed: 'Booking placed',
  confirmed: 'Booking confirmed',
  awaiting_check_in: 'Awaiting check-in',
  checked_in: 'Checked in',
  completed: 'Booking completed',
};
const ORDER: StepKey[] = ['placed', 'confirmed', 'awaiting_check_in', 'checked_in', 'completed'];

/** "18:00" in Pakistan time from an instant, e.g. "6:00 PM". */
export function pkTime(d: Date): string {
  return new Date(d).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Karachi' });
}

export function checkInOpensAt(startsAt: Date): Date {
  return new Date(new Date(startsAt).getTime() - CHECK_IN_OPENS_MINUTES * 60_000);
}

/** Ended by the system: a hold that ran out (Cancelled) or a request never confirmed in time (Rejected). */
const isExpiry = (f: LifecycleFacts) => f.cancelled_by === 'system';

/** `viewer` only changes the wording of `detail`: the player is told what to do, the venue what it is waiting for. */
export function lifecycleOf(f: LifecycleFacts, viewer: 'player' | 'venue' | 'other' = 'player'): Lifecycle {
  const reached: Partial<Record<StepKey, Date | null>> = { placed: f.booked_at };
  if (f.confirmed_at || f.booking_status === 'Confirmed' || f.booking_status === 'Completed') {
    const confirmedAt = f.confirmed_at ?? f.booked_at;
    reached.confirmed = confirmedAt;
    reached.awaiting_check_in = confirmedAt;
  }
  if (f.checked_in_at) reached.checked_in = f.checked_in_at;
  if (f.booking_status === 'Completed') reached.completed = f.completed_at ?? f.ends_at;

  let exception: Lifecycle['exception'] = null;
  if (f.booking_status === 'Rejected' || f.booking_status === 'Cancelled') {
    // An expired or cancelled booking never reached the later steps, whatever was recorded before.
    delete reached.checked_in;
    delete reached.completed;
    if (f.booking_status === 'Rejected') {
      delete reached.confirmed;
      delete reached.awaiting_check_in;
    }
    const key: ExceptionKey = isExpiry(f) ? 'expired' : f.booking_status === 'Rejected' ? 'rejected' : 'cancelled';
    const label =
      key === 'expired'
        ? f.booking_status === 'Rejected'
          ? 'Expired: not confirmed in time'
          : 'Expired: payment not received in time'
        : key === 'rejected'
          ? 'Rejected by the venue'
          : f.cancelled_by === 'player'
            ? 'Cancelled by the player'
            : f.cancelled_by === 'owner'
              ? 'Cancelled by the venue'
              : f.cancelled_by === 'admin'
                ? 'Cancelled by Matchify'
                : 'Booking cancelled';
    exception = { key, label, at: iso(f.cancelled_at), by: f.cancelled_by, reason: f.cancellation_reason };
  } else if (f.booking_status === 'Completed' && !f.checked_in_at && f.attendance_status === 'Absent') {
    delete reached.completed;
    exception = { key: 'no_show', label: 'Missed: the player didn’t check in', at: iso(f.attendance_marked_at ?? f.completed_at), by: null, reason: null };
  }

  const lastReached = ORDER.reduce((last, k, i) => (reached[k] !== undefined ? i : last), 0);
  const ended = !!exception || f.booking_status === 'Completed';
  const current = ORDER[lastReached]!;
  // Reached steps are done (the latest one is current while the booking is still going); the rest are still to come,
  // or skipped once the booking has ended, e.g. a completed session that was never checked in with a code.
  const steps: LifecycleStep[] = ORDER.map((key) => {
    const at = reached[key];
    const state: StepState = at !== undefined ? (key === current && !ended ? 'current' : 'done') : ended ? 'skipped' : 'upcoming';
    return { key, label: STEP_LABELS[key], state, at: iso(at ?? null) };
  });

  const stage: Stage = exception ? exception.key : ORDER[lastReached]!;
  const waitingOn = stage === 'placed' ? (f.payment_method === 'Bank Transfer' && f.payment_status === 'Pending' ? 'payment' : 'venue') : null;
  return { stage, label: stageLabel(stage), detail: viewer === 'player' ? stageDetail(stage, f, waitingOn) : venueDetail(stage, f, waitingOn), final: ended, waitingOn, steps, exception };
}

function stageLabel(stage: Stage): string {
  switch (stage) {
    case 'rejected':
      return 'Rejected';
    case 'cancelled':
      return 'Cancelled';
    case 'expired':
      return 'Expired';
    case 'no_show':
      return 'Missed';
    default:
      return STEP_LABELS[stage];
  }
}

function stageDetail(stage: Stage, f: LifecycleFacts, waitingOn: Lifecycle['waitingOn']): string {
  switch (stage) {
    case 'placed':
      return waitingOn === 'payment'
        ? 'Waiting for your bank transfer. The venue confirms once it has checked the money arrived.'
        : f.payment_status === 'Submitted'
          ? 'The venue is checking your payment.'
          : 'Waiting for the venue to confirm.';
    case 'confirmed':
    case 'awaiting_check_in':
      return `Show your check-in code at the venue. Check-in opens at ${pkTime(checkInOpensAt(f.starts_at))}.`;
    case 'checked_in':
      return 'You’re checked in. Enjoy your game!';
    case 'completed':
      return f.checked_in_at ? 'Session complete. Thanks for playing!' : 'Session ended.';
    case 'rejected':
      return f.cancellation_reason ? `The venue declined: ${f.cancellation_reason}` : 'The venue declined this request.';
    case 'cancelled':
      return f.cancellation_reason ? `Reason: ${f.cancellation_reason}` : 'This booking was cancelled.';
    case 'expired':
      return f.cancellation_reason ?? 'This booking ran out of time and was released.';
    case 'no_show':
      return 'The session ended without a check-in, so it was recorded as a no-show.';
  }
}

/** The same stages, worded for the venue (and anyone else who isn't the player). */
function venueDetail(stage: Stage, f: LifecycleFacts, waitingOn: Lifecycle['waitingOn']): string {
  switch (stage) {
    case 'placed':
      return waitingOn === 'payment'
        ? 'Waiting for the player’s bank transfer.'
        : f.payment_status === 'Submitted'
          ? 'The player sent payment details: check your account and approve or reject them under Payment.'
          : 'Waiting for you to confirm or reject this request.';
    case 'confirmed':
    case 'awaiting_check_in':
      return `Waiting for the player to arrive. Check-in opens at ${pkTime(checkInOpensAt(f.starts_at))}: enter the code they show you.`;
    case 'checked_in':
      return 'The player is checked in.';
    case 'completed':
      return f.checked_in_at ? 'Session complete.' : 'Session ended without a code check-in.';
    case 'no_show':
      return 'The session ended without a check-in, so it was recorded as a no-show.';
    default:
      return stageDetail(stage, f, waitingOn);
  }
}

export interface CheckInFacts extends LifecycleFacts {
  check_in_token: string | null;
  checked_in_by_name: string | null;
  check_in_failed: number | null;
  /** The end of a wrong-code lock that is still in force; null otherwise. */
  check_in_locked_until: Date | null;
}

/** "ABCD2345" -> "ABCD-2345", the way it is shown and read out. */
export const formatToken = (t: string) => `${t.slice(0, 4)}-${t.slice(4)}`;

/**
 * What someone typed -> the stored form: capitals, no spaces or dashes, and the letters people confuse with digits
 * read the way the alphabet means them (O -> 0, I and L -> 1), as in Crockford's base 32.
 */
export function normaliseToken(input: string): string {
  return input.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
}

/** The check-in part of a booking. `viewer` 'player' (the booking's own player) gets the code; nobody else does. */
export function checkInOf(f: CheckInFacts, viewer: 'player' | 'venue' | 'other'): CheckInView {
  const opensAt = checkInOpensAt(f.starts_at);
  const now = new Date(f.db_now).getTime();
  let state: CheckInState;
  if (f.checked_in_at) state = 'verified';
  else if (f.booking_status === 'Pending') state = 'awaiting_confirmation';
  else if (f.booking_status !== 'Confirmed' || now >= new Date(f.ends_at).getTime()) state = 'closed';
  else if (now < opensAt.getTime()) state = 'not_open';
  else state = 'open';

  const view: CheckInView = {
    state,
    opensAt: opensAt.toISOString(),
    closesAt: new Date(f.ends_at).toISOString(),
    verifiedAt: iso(f.checked_in_at),
    verifiedBy: f.checked_in_by_name,
  };
  // The code is the player's proof of booking: shown to them once the venue has confirmed, and kept after use.
  if (viewer === 'player' && f.check_in_token && state !== 'awaiting_confirmation' && (state !== 'closed' || f.booking_status === 'Completed')) {
    view.code = formatToken(f.check_in_token);
  }
  if (viewer === 'venue' && state !== 'verified') {
    const locked = f.check_in_locked_until; // only set while the lock lasts (BOOKING_COLUMNS)
    view.attemptsLeft = locked ? 0 : Math.max(0, CHECK_IN_MAX_ATTEMPTS - (f.check_in_failed ?? 0));
    view.lockedUntil = iso(locked);
  }
  return view;
}
