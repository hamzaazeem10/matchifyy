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

/** Card details are typed by the player and passed straight to the payment provider. They are never stored. */
export interface CardDetails {
  number: string;
  name: string;
  expiry: string; // MM/YY
  cvc: string;
}

export interface CreateBookingRequest {
  slotId: string;
  method: PaymentMethod;
  card?: CardDetails;
  /** One per payment attempt, so a double-click or a retried request can never book twice. */
  idempotencyKey: string;
}

/** What happened after the player paid: the next step for them, not just a status. */
export type BookingOutcome = 'confirmed' | 'awaiting_owner' | 'awaiting_payment';

export interface CreateBookingResult {
  booking: BookingWithDetails;
  outcome: BookingOutcome;
}
