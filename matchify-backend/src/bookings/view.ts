import { pool, type Queryable } from '../db.js';
import { notFound } from '../errors.js';
import { sportSlug } from '../sports.js';
import { hhmm } from '../venues/access.js';
import { checkInOf, lifecycleOf } from './lifecycle.js';

/** Database <-> web app vocabularies. */
export type WebBookingStatus = 'pending' | 'confirmed' | 'completed' | 'cancelled';
export type WebPaymentStatus = 'pending' | 'paid' | 'failed' | 'refunded' | 'void';
export type WebPaymentMethod = 'card' | 'bank_transfer' | 'wallet' | 'cash';

export const bookingStatusToDb: Record<WebBookingStatus, string[]> = {
  pending: ['Pending'],
  confirmed: ['Confirmed'],
  completed: ['Completed'],
  cancelled: ['Cancelled', 'Rejected'],
};

export function webBookingStatus(db: string): WebBookingStatus {
  if (db === 'Pending') return 'pending';
  if (db === 'Confirmed') return 'confirmed';
  if (db === 'Completed') return 'completed';
  return 'cancelled';
}

export const paymentStatusToDb: Record<WebPaymentStatus, string> = {
  pending: 'Pending',
  paid: 'Paid',
  failed: 'Failed',
  refunded: 'Refunded',
  void: 'Cancelled',
};

export function webPaymentStatus(db: string | null, bookingPaymentStatus: string): WebPaymentStatus {
  switch (db) {
    case 'Paid':
      return 'paid';
    case 'Failed':
      return 'failed';
    case 'Refunded':
      return 'refunded';
    case 'Cancelled':
      return 'void';
    case 'Pending':
    case 'Submitted': // a bank transfer the venue hasn't verified yet: still pending (see payment.verification)
      return 'pending';
    default:
      // Older bookings without a payments row: fall back to the booking's own column.
      return bookingPaymentStatus === 'Paid' ? 'paid' : bookingPaymentStatus === 'Refunded' ? 'refunded' : 'pending';
  }
}

export const methodToDb: Record<WebPaymentMethod, string> = {
  card: 'Card',
  bank_transfer: 'Bank Transfer',
  wallet: 'Wallet',
  cash: 'Cash',
};

export function webMethod(db: string | null): WebPaymentMethod {
  if (db === 'Wallet') return 'wallet';
  if (db === 'Bank Transfer') return 'bank_transfer';
  if (db === 'Card' || db === 'Online') return 'card';
  return 'cash';
}

export const reference = (bookingId: string | number) => `BK-${10000 + Number(bookingId)}`;

/** "BK-10042", "bk10042" or "10042" -> booking id 32, when the text looks like a reference. */
export function bookingIdFromReference(text: string): string | null {
  const digits = text.replace(/^\s*bk-?/i, '').trim();
  if (!/^\d{5,}$/.test(digits)) return null;
  const id = Number(digits) - 10000;
  return id > 0 ? String(id) : null;
}

export interface BookingRow {
  booking_id: string;
  slot_id: string;
  court_id: string;
  ground_id: string;
  owner_id: string;
  user_id: string;
  first_name: string;
  last_name: string | null;
  phone: string | null;
  email: string;
  booking_status: string;
  booking_payment_status: string;
  amount: number;
  booked_at: Date;
  confirmed_at: Date | null;
  completed_at: Date | null;
  cancelled_at: Date | null;
  cancelled_by: string | null;
  cancellation_reason: string | null;
  slot_date: string;
  start_time: string;
  end_time: string;
  ground_name: string;
  court_name: string;
  sport_name: string;
  payment_id: string | null;
  payment_method: string | null;
  payment_status: string | null;
  payment_amount: number | null;
  transaction_reference: string | null;
  paid_at: Date | null;
  payment_created_at: Date | null;
  refunded_at: Date | null;
  advance_amount: string | null;
  approved_amount: string | null;
  balance_received_at: Date | null;
  hold_expires_at: Date | null;
  review_note: string | null;
  attendance_status: string | null;
  attendance_marked_at: Date | null;
  session_ended: boolean;
  /** Check-in (migration 021). */
  check_in_token: string | null;
  checked_in_at: Date | null;
  checked_in_by_name: string | null;
  check_in_failed: number | null;
  check_in_locked_until: Date | null;
  /** The session's start and end, and the database clock, as instants (Pakistan time, like every slot). */
  starts_at: Date;
  ends_at: Date;
  db_now: Date;
}

/** Bookings joined with everything the screens show. The newest live payment wins when there are several. */
export const BOOKING_FROM = `
  FROM bookings b
  JOIN slots s ON s.slot_id = b.slot_id
  JOIN courts c ON c.court_id = s.court_id
  JOIN grounds g ON g.ground_id = c.ground_id
  JOIN sports sp ON sp.sport_id = c.sport_id
  JOIN users u ON u.user_id = b.user_id
  LEFT JOIN LATERAL (
    SELECT * FROM payments p
     WHERE p.booking_id = b.booking_id
     ORDER BY (p.payment_status IN ('Pending', 'Submitted', 'Paid')) DESC, p.payment_id DESC
     LIMIT 1
  ) p ON true
  LEFT JOIN booking_attendance ba ON ba.booking_id = b.booking_id
  LEFT JOIN booking_check_ins ck ON ck.booking_id = b.booking_id
  LEFT JOIN users cku ON cku.user_id = ck.verified_by`;

export const BOOKING_COLUMNS = `
  b.booking_id, b.slot_id, s.court_id, c.ground_id, g.owner_id, b.user_id, u.first_name, u.last_name, u.phone, u.email,
  b.booking_status, b.payment_status AS booking_payment_status, b.amount, b.booked_at, b.confirmed_at, b.completed_at,
  b.cancelled_at, b.cancelled_by, b.cancellation_reason, s.slot_date, s.start_time, s.end_time,
  g.ground_name, c.court_name, sp.sport_name,
  p.payment_id, p.payment_method, p.payment_status, p.amount AS payment_amount, p.transaction_reference,
  p.paid_at, p.created_at AS payment_created_at, p.refunded_at,
  p.advance_amount, p.approved_amount, p.balance_received_at, p.hold_expires_at, p.review_note,
  ba.status AS attendance_status, ba.marked_at AS attendance_marked_at,
  (s.slot_date + s.end_time) <= app_now() AS session_ended,
  ck.token AS check_in_token, ck.verified_at AS checked_in_at, cku.first_name AS checked_in_by_name,
  ck.failed_attempts AS check_in_failed,
  CASE WHEN ck.locked_until > now() THEN ck.locked_until END AS check_in_locked_until,
  (s.slot_date + s.start_time) AT TIME ZONE 'Asia/Karachi' AS starts_at,
  (s.slot_date + s.end_time) AT TIME ZONE 'Asia/Karachi' AS ends_at,
  app_now() AT TIME ZONE 'Asia/Karachi' AS db_now`;

type Tone = 'neutral' | 'success' | 'warning' | 'danger';

function history(r: BookingRow) {
  const events: { id: string; label: string; at: string; tone: Tone }[] = [];
  const add = (id: string, label: string, at: Date | null, tone: Tone) => {
    if (at) events.push({ id, label, at: at.toISOString(), tone });
  };
  add('requested', 'Booking requested', r.booked_at, 'neutral');
  if (r.payment_status === 'Paid' || r.payment_status === 'Refunded') add('paid', 'Payment received', r.paid_at, 'success');
  if (r.payment_status === 'Failed') add('failed', 'Payment failed', r.payment_created_at, 'danger');
  if (r.confirmed_at) {
    const automatic = r.confirmed_at.getTime() === r.booked_at.getTime();
    add('confirmed', automatic ? 'Confirmed automatically' : 'Confirmed by facility', r.confirmed_at, 'success');
  }
  add('completed', 'Session completed', r.completed_at, 'success');
  if (r.cancelled_at) {
    const label =
      r.cancelled_by === 'system'
        ? r.booking_status === 'Cancelled'
          ? 'Expired: no payment submitted in time'
          : 'Expired: not confirmed in time'
        : r.booking_status === 'Rejected'
          ? 'Request rejected by facility'
          : r.cancelled_by === 'player'
            ? 'Cancelled by player'
            : r.cancelled_by === 'owner'
              ? 'Cancelled by facility'
              : 'Booking cancelled';
    add('cancelled', label, r.cancelled_at, 'danger');
  }
  if (r.payment_status === 'Refunded') add('refunded', 'Payment refunded', r.refunded_at ?? r.cancelled_at, 'neutral');
  add('checked_in', `Checked in with code${r.checked_in_by_name ? ` by ${r.checked_in_by_name}` : ''}`, r.checked_in_at, 'success');
  if (r.attendance_status === 'Present' && !r.checked_in_at) add('attendance', 'Marked present', r.attendance_marked_at, 'success');
  if (r.attendance_status === 'Absent') add('attendance', 'Marked as no-show', r.attendance_marked_at, 'danger');
  return events.sort((a, b) => a.at.localeCompare(b.at));
}


/**
 * Who the booking is being shown to: its own player (who alone gets the check-in code), the venue (owner, staff or an
 * administrator: wrong-code attempts left), or anyone else (neither).
 */
export type BookingViewer = 'player' | 'venue' | 'other';

export function toBooking(r: BookingRow, viewer: BookingViewer = 'other') {
  const status = webBookingStatus(r.booking_status);
  return {
    id: r.booking_id,
    reference: reference(r.booking_id),
    slot_id: r.slot_id,
    court_id: r.court_id,
    ground_id: r.ground_id,
    player_id: r.user_id,
    player_name: [r.first_name, r.last_name].filter(Boolean).join(' '),
    status,
    total_amount: Number(r.amount),
    created_at: r.booked_at.toISOString(),
    booking_date: r.slot_date,
    start_time: hhmm(r.start_time),
    end_time: hhmm(r.end_time),
    facilityName: r.ground_name,
    courtName: r.court_name,
    sportName: r.sport_name,
    sportId: sportSlug(r.sport_name),
    playerPhone: r.phone ?? '',
    playerEmail: r.email,
    payment: {
      id: r.payment_id ?? `none-${r.booking_id}`,
      method: webMethod(r.payment_method),
      status: webPaymentStatus(r.payment_status, r.booking_payment_status),
      amount: Number(r.payment_amount ?? r.amount),
      ...(r.transaction_reference ? { transactionRef: r.transaction_reference } : {}),
      createdAt: (r.payment_created_at ?? r.booked_at).toISOString(),
      ...(r.payment_method === 'Bank Transfer' ? { transfer: transferSummary(r) } : {}),
    },
    attendance:
      r.attendance_status === 'Present'
        ? 'present'
        : r.attendance_status === 'Absent'
          ? 'absent'
          : (status === 'pending' || status === 'confirmed') && !r.session_ended
            ? 'upcoming'
            : 'not_marked',
    history: history(r),
    /** The booking tracker (bookings/lifecycle.ts): its stage and every step with its time. */
    lifecycle: lifecycleOf(r, viewer === 'player' ? 'player' : 'venue'),
    // (rows.map(toBooking) passes an index as the second argument: anything unexpected is 'other'.)
    checkIn: checkInOf(r, viewer === 'player' || viewer === 'venue' ? viewer : 'other'),
    ...(r.cancellation_reason ? { cancellationReason: r.cancellation_reason } : {}),
  };
}

/** Where a bank transfer stands (migration 020); the details are at GET /bookings/:id/payment. */
function transferSummary(r: BookingRow) {
  const total = Number(r.amount);
  const approved = r.approved_amount === null ? null : Number(r.approved_amount);
  const verification =
    r.payment_status === 'Paid' || r.payment_status === 'Refunded'
      ? 'approved'
      : r.payment_status === 'Submitted'
        ? 'awaiting_review'
        : r.payment_status === 'Cancelled' || r.booking_status === 'Cancelled' || r.booking_status === 'Rejected'
          ? 'closed'
          : r.review_note
            ? 'rejected'
            : 'awaiting_submission';
  return {
    verification,
    advanceDue: Number(r.advance_amount ?? total),
    ...(r.hold_expires_at && r.payment_status === 'Pending' ? { holdExpiresAt: r.hold_expires_at.toISOString() } : {}),
    ...(approved !== null ? { balanceDue: r.balance_received_at ? 0 : Math.max(0, total - approved) } : {}),
  };
}

export type BookingDto = ReturnType<typeof toBooking>;

export async function loadBooking(id: string, db: Queryable = pool): Promise<BookingRow> {
  const { rows } = await db.query<BookingRow>(`SELECT ${BOOKING_COLUMNS} ${BOOKING_FROM} WHERE b.booking_id = $1`, [id]);
  if (!rows[0]) throw notFound('Booking not found. It may have been removed.');
  return rows[0];
}

/**
 * Runs the database's settlement: finished sessions complete, unconfirmed past requests expire, and then
 * matches follow their bookings (played once the session ends, cancelled if the booking was).
 */
export async function settleDueBookings(db: Queryable = pool): Promise<number> {
  const { rows } = await db.query<{ n: number }>('SELECT settle_due_bookings() AS n');
  const { rows: matches } = await db.query<{ n: number }>('SELECT settle_due_matches() AS n');
  // Bank-transfer holds that ran out, and unverified transfers on bookings that ended (migration 020).
  const { rows: holds } = await db.query<{ n: number }>('SELECT expire_payment_holds() AS n');
  return (rows[0]?.n ?? 0) + (matches[0]?.n ?? 0) + (holds[0]?.n ?? 0);
}
