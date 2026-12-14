import type { Booking, BookingStatus, PaymentMethod, PaymentStatus, ISODateTime } from './entities';
import type { PaginatedResponse } from './api';

// Booking status and payment status are deliberately separate everywhere in the UI
// (they are separate tables in the database too).

export type AttendanceState = 'upcoming' | 'present' | 'absent' | 'not_marked';

export interface BookingPayment {
  id: string;
  method: PaymentMethod;
  status: PaymentStatus;
  amount: number;
  transactionRef?: string;
  createdAt: ISODateTime;
}

export interface BookingEvent {
  id: string;
  label: string;
  at: ISODateTime;
  tone: 'neutral' | 'success' | 'warning' | 'danger';
}

/**
 * The booking tracker, worked out by the backend (matchify-backend/src/bookings/lifecycle.ts) from the booking, its
 * check-in and its attendance. The five steps run in order; a booking that leaves the pipeline carries an exception.
 */
export type LifecycleStepKey = 'placed' | 'confirmed' | 'awaiting_check_in' | 'checked_in' | 'completed';
export type LifecycleExceptionKey = 'rejected' | 'cancelled' | 'expired' | 'no_show';
export type LifecycleStage = LifecycleStepKey | LifecycleExceptionKey;

export interface LifecycleStep {
  key: LifecycleStepKey;
  label: string;
  state: 'done' | 'current' | 'upcoming' | 'skipped';
  at: ISODateTime | null;
}

export interface BookingLifecycle {
  stage: LifecycleStage;
  label: string;
  detail: string;
  final: boolean;
  waitingOn: 'payment' | 'venue' | null;
  steps: LifecycleStep[];
  exception: { key: LifecycleExceptionKey; label: string; at: ISODateTime | null; by: string | null; reason: string | null } | null;
}

export type CheckInState = 'awaiting_confirmation' | 'not_open' | 'open' | 'verified' | 'closed';

export interface BookingCheckIn {
  state: CheckInState;
  opensAt: ISODateTime;
  closesAt: ISODateTime;
  verifiedAt: ISODateTime | null;
  verifiedBy: string | null;
  /** The player's own code ("ABCD-2345"). Only the player who made the booking ever receives it. */
  code?: string;
  /** For the venue: wrong codes left before a short lock. */
  attemptsLeft?: number;
  lockedUntil?: ISODateTime | null;
}

/** A Booking joined with the data the owner needs on screen. The backend returns this from a joined query. */
export interface BookingWithDetails extends Booking {
  reference: string; // human-friendly, e.g. BK-10428
  facilityName: string;
  courtName: string;
  sportName: string;
  playerPhone: string;
  playerEmail: string;
  payment: BookingPayment;
  attendance: AttendanceState;
  history: BookingEvent[];
  /** Why the facility declined or cancelled, when they said. */
  cancellationReason?: string;
  /** The tracker. Always sent by the backend; the demo data works it out (utils/bookingLifecycle.ts). */
  lifecycle?: BookingLifecycle;
  checkIn?: BookingCheckIn;
}

export type BookingSort = 'date_desc' | 'date_asc' | 'amount_desc' | 'amount_asc';

export interface BookingQuery {
  search?: string;
  status?: BookingStatus | 'all';
  paymentStatus?: PaymentStatus | 'all';
  facilityId?: string;
  courtId?: string;
  sportId?: string;
  from?: string; // YYYY-MM-DD, inclusive
  to?: string; // YYYY-MM-DD, inclusive
  sort?: BookingSort;
  page?: number;
  pageSize?: number;
}

export type BookingCounts = Record<BookingStatus | 'all', number>;

export interface BookingListResult extends PaginatedResponse<BookingWithDetails> {
  /** Counts per status for the current filters *except* status, so the tabs stay meaningful. */
  counts: BookingCounts;
}

export interface BookingFilterState {
  search: string;
  from: string;
  to: string;
  facilityId: string;
  courtId: string;
  sportId: string;
  paymentStatus: PaymentStatus | 'all';
  sort: BookingSort;
}

export interface CreateBookingRequest {
  slotId: string;
  method: PaymentMethod;
  /** One per payment attempt, so a double-click or a retried request can never book twice. */
  idempotencyKey: string;
  /** The price on the page. If the venue changed it since, nothing is booked and the player is told. */
  expectedAmount?: number;
}

/** Would this slot book right now? Asked when a player picks a time (GET /bookings/check); booking checks again. */
export interface BookingCheck {
  ok: boolean;
  problems: { code: 'unavailable' | 'too_far_ahead' | 'own_facility' | 'paused' | 'clash'; message: string }[];
  price: number | null;
  cashAllowed: boolean;
}

/** What happened after the player paid: the next step for them, not just a status. */
export type BookingOutcome = 'confirmed' | 'awaiting_owner' | 'awaiting_payment';

export interface CreateBookingResult {
  booking: BookingWithDetails;
  outcome: BookingOutcome;
}
