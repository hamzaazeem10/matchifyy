import { hasTimePassed } from '@/utils/slotTime';
import type { BookingWithDetails } from '@/types';

export interface BookingActionState {
  /** Whether the action should be offered at all. */
  visible: boolean;
  /** Offered but not currently possible, with the reason to show the owner. */
  disabledReason?: string;
  label: string;
}

export interface BookingActions {
  confirm: BookingActionState;
  cancel: BookingActionState;
  /** Record a cash or bank-transfer payment as received. */
  markPaid: BookingActionState;
}

function markPaidState(booking: BookingWithDetails): BookingActionState {
  // Bank transfers are verified in the booking's Payment section (approve or reject what the player sent).
  const collectable = booking.payment.status === 'pending' && booking.payment.method === 'cash';
  if (!collectable || booking.status === 'cancelled') return { visible: false, label: '' };
  return { visible: true, label: 'Mark cash as received' };
}

/**
 * Which actions make sense for a booking right now. The UI uses this to hide or disable buttons;
 * the backend still re-checks every transition, so this is UX only.
 */
export function getBookingActions(booking: BookingWithDetails, now: Date = new Date()): BookingActions {
  const none: BookingActionState = { visible: false, label: '' };

  if (booking.status === 'pending') {
    let disabledReason: string | undefined;
    if (booking.payment.status === 'failed') disabledReason = 'The payment failed, so this request can only be rejected.';
    else if (booking.payment.method === 'bank_transfer' && booking.payment.status !== 'paid') disabledReason = 'Paid by bank transfer: it is confirmed when you approve the transfer under Payment.';
    else if (hasTimePassed(booking.booking_date, booking.start_time, now)) disabledReason = 'This slot has already started.';
    return {
      confirm: { visible: true, label: 'Confirm booking', disabledReason },
      cancel: { visible: true, label: 'Reject request' },
      markPaid: markPaidState(booking),
    };
  }

  if (booking.status === 'confirmed') {
    return { confirm: none, cancel: { visible: true, label: 'Cancel booking' }, markPaid: markPaidState(booking) };
  }

  // Completed and cancelled bookings can't change, though cash for a completed session may still be recorded.
  return { confirm: none, cancel: none, markPaid: markPaidState(booking) };
}

/** How long after a session the owner may still record or correct attendance (the backend enforces the same). */
export const ATTENDANCE_WINDOW_DAYS = 7;

/**
 * Whether the owner can record attendance (present / no-show) for a booking now. Offered for confirmed and
 * completed bookings, from the session's start until 7 days after it ended.
 */
export function getAttendanceAction(booking: BookingWithDetails, now: Date = new Date()): { visible: boolean; disabledReason?: string } {
  if (booking.status !== 'confirmed' && booking.status !== 'completed') return { visible: false };
  if (!hasTimePassed(booking.booking_date, booking.start_time, now)) {
    return { visible: true, disabledReason: 'You can record attendance once the session starts.' };
  }
  const [y, m, d] = booking.booking_date.split('-').map(Number);
  const [h, min] = booking.end_time.split(':').map(Number);
  const end = new Date(y, m - 1, d, h, min).getTime();
  if (now.getTime() - end > ATTENDANCE_WINDOW_DAYS * 86_400_000) {
    return { visible: true, disabledReason: `Attendance can only be recorded up to ${ATTENDANCE_WINDOW_DAYS} days after the session.` };
  }
  return { visible: true };
}
