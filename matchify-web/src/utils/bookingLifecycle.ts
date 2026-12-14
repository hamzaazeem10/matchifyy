import type { BookingCheckIn, BookingLifecycle, BookingWithDetails, LifecycleStep, LifecycleStepKey } from '@/types';

/**
 * The booking tracker for a booking. The backend always sends it (it is the source of truth); this only works it out
 * for the demo data, which has no backend, from the booking's status, history and attendance.
 */
export const CHECK_IN_OPENS_MINUTES = 60;

const LABELS: Record<LifecycleStepKey, string> = {
  placed: 'Booking placed',
  confirmed: 'Booking confirmed',
  awaiting_check_in: 'Awaiting check-in',
  checked_in: 'Checked in',
  completed: 'Booking completed',
};
const ORDER: LifecycleStepKey[] = ['placed', 'confirmed', 'awaiting_check_in', 'checked_in', 'completed'];

/** The session's start and end as instants (slot times are Pakistan time, UTC+5 all year). */
export function sessionInstants(b: Pick<BookingWithDetails, 'booking_date' | 'start_time' | 'end_time'>) {
  const at = (t: string) => new Date(`${b.booking_date}T${t.slice(0, 5)}:00+05:00`);
  return { startsAt: at(b.start_time), endsAt: at(b.end_time) };
}

function demoLifecycle(b: BookingWithDetails, viewer: 'player' | 'venue'): BookingLifecycle {
  const event = (test: (label: string) => boolean) => b.history.find((e) => test(e.label))?.at ?? null;
  const confirmedAt = event((l) => l.startsWith('Confirmed'));
  const checkedInAt = event((l) => l.startsWith('Checked in')) ?? (b.attendance === 'present' ? event((l) => l === 'Marked present') : null);
  const reached: Partial<Record<LifecycleStepKey, string | null>> = { placed: b.created_at };
  if (b.status === 'confirmed' || b.status === 'completed' || (b.status === 'cancelled' && confirmedAt)) {
    reached.confirmed = confirmedAt ?? b.created_at;
    reached.awaiting_check_in = confirmedAt ?? b.created_at;
  }
  if (checkedInAt && b.status !== 'cancelled') reached.checked_in = checkedInAt;
  let exception: BookingLifecycle['exception'] = null;
  if (b.status === 'completed' && b.attendance === 'absent' && !checkedInAt) {
    exception = { key: 'no_show', label: 'Missed: the player didn’t check in', at: null, by: null, reason: null };
  } else if (b.status === 'completed') {
    reached.completed = sessionInstants(b).endsAt.toISOString();
  }
  if (b.status === 'cancelled') {
    const at = event((l) => /cancel|reject|expire/i.test(l));
    exception = { key: 'cancelled', label: 'Cancelled', at, by: null, reason: b.cancellationReason ?? null };
  }
  const last = ORDER.reduce((acc, k, i) => (reached[k] !== undefined ? i : acc), 0);
  const ended = !!exception || b.status === 'completed';
  const steps: LifecycleStep[] = ORDER.map((key, i) => ({
    key,
    label: LABELS[key],
    state: reached[key] !== undefined ? (i === last && !ended ? 'current' : 'done') : ended ? 'skipped' : 'upcoming',
    at: reached[key] ?? null,
  }));
  const stage = exception ? exception.key : ORDER[last];
  const waitingOn = stage === 'placed' ? (b.payment.method === 'bank_transfer' && b.payment.status === 'pending' ? 'payment' : 'venue') : null;
  const detail =
    stage === 'placed'
      ? waitingOn === 'payment'
        ? 'Waiting for your bank transfer. The venue confirms once it has checked the money arrived.'
        : 'Waiting for the venue to confirm.'
      : stage === 'awaiting_check_in'
        ? viewer === 'venue'
          ? 'Waiting for the player to arrive: enter the code they show you.'
          : 'Show your check-in code at the venue.'
        : stage === 'checked_in'
          ? 'You’re checked in. Enjoy your game!'
          : stage === 'completed'
            ? 'Session ended.'
            : stage === 'no_show'
              ? 'The session ended without a check-in, so it was recorded as a no-show.'
              : b.cancellationReason
                ? `Reason: ${b.cancellationReason}`
                : 'This booking was cancelled.';
  const label = exception ? (exception.key === 'no_show' ? 'Missed' : 'Cancelled') : LABELS[ORDER[last]];
  return { stage, label, detail, final: ended, waitingOn, steps, exception };
}

/** `viewer` words the demo's detail line; the backend words it for whoever asked. */
export function lifecycleOf(b: BookingWithDetails, viewer: 'player' | 'venue' = 'player'): BookingLifecycle {
  return b.lifecycle ?? demoLifecycle(b, viewer);
}

export function checkInOf(b: BookingWithDetails, now = Date.now()): BookingCheckIn {
  if (b.checkIn) return b.checkIn;
  const { startsAt, endsAt } = sessionInstants(b);
  const opensAt = new Date(startsAt.getTime() - CHECK_IN_OPENS_MINUTES * 60_000);
  const lifecycle = lifecycleOf(b);
  const verifiedAt = lifecycle.steps.find((s) => s.key === 'checked_in')?.at ?? null;
  const state: BookingCheckIn['state'] = verifiedAt
    ? 'verified'
    : b.status === 'pending'
      ? 'awaiting_confirmation'
      : b.status !== 'confirmed' || now >= endsAt.getTime()
        ? 'closed'
        : now < opensAt.getTime()
          ? 'not_open'
          : 'open';
  return { state, opensAt: opensAt.toISOString(), closesAt: endsAt.toISOString(), verifiedAt, verifiedBy: null };
}

/** "6:00 PM" in Pakistan time. */
export function pkTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Karachi' });
}

/** A timestamp on the tracker: "Sat 12 Dec, 6:05 PM" (Pakistan time). */
export function trackerTime(iso: string): string {
  const d = new Date(iso);
  const day = d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Karachi' });
  return `${day}, ${pkTime(iso)}`;
}

/** What someone typed -> the stored form (capitals, no spaces or dashes; O read as 0, I and L as 1). */
export function normaliseCheckInCode(input: string): string {
  return input.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
}
