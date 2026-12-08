import type { BookingStatus, ISODateTime, PaymentMethod, PaymentStatus } from './entities';
import type { PaginatedResponse } from './api';

/** A Payment joined with the booking context an owner needs. Mirrors a joined payments + bookings query. */
export interface PaymentWithDetails {
  id: string;
  bookingId: string;
  bookingReference: string;
  bookingStatus: BookingStatus;
  bookingDate: string; // session date, YYYY-MM-DD
  startTime: string;
  endTime: string;
  playerName: string;
  facilityName: string;
  courtName: string;
  sportName: string;
  amount: number; // PKR
  method: PaymentMethod;
  status: PaymentStatus;
  transactionRef?: string;
  createdAt: ISODateTime;
  events: { id: string; label: string; at: ISODateTime; tone: 'neutral' | 'success' | 'warning' | 'danger' }[];
}

export type PaymentSort = 'date_desc' | 'date_asc' | 'amount_desc' | 'amount_asc';

export interface PaymentQuery {
  search?: string;
  status?: PaymentStatus | 'all';
  method?: PaymentMethod | 'all';
  from?: string; // payment date, inclusive
  to?: string;
  sort?: PaymentSort;
  page?: number;
  pageSize?: number;
}

export type PaymentCounts = Record<PaymentStatus | 'all', number>;

export interface PaymentListResult extends PaginatedResponse<PaymentWithDetails> {
  counts: PaymentCounts;
}

/** Figures come from the backend in production; the UI only displays them and never recalculates money. */
export interface PaymentSummary {
  revenueToday: number;
  revenueWeek: number;
  revenueMonth: number;
  pendingAmount: number;
  pendingCount: number;
  refundedAmount: number;
  refundedCount: number;
}

export type RevenueRange = 'past7' | 'next7';

export interface DailyRevenuePoint {
  date: string;
  label: string;
  revenue: number;
  payments: number;
}

export interface PaymentFilterState {
  search: string;
  method: PaymentMethod | 'all';
  from: string;
  to: string;
  sort: PaymentSort;
}
