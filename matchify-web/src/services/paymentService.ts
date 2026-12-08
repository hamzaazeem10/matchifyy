import { api, ApiRequestError, isLive, mockDelay } from './api';
import { bookingService } from './bookingService';
import { addDaysISO, todayISO } from '@/utils/slotTime';
import { isoDateFromToday } from '@/utils/formatters';
import type {
  BookingWithDetails,
  DailyRevenuePoint,
  PaymentCounts,
  PaymentListResult,
  PaymentQuery,
  PaymentSummary,
  PaymentWithDetails,
  RevenueRange,
} from '@/types';

// ---------------------------------------------------------------------------
// MOCK: payments are derived from the same booking records the Bookings page uses, so a refund here
// also shows up on the booking's timeline. In production the backend owns every figure below —
// including what "revenue" means (here: paid payments, attributed to the session date).
// ---------------------------------------------------------------------------

export const DEFAULT_PAYMENT_PAGE_SIZE = 10;

/** Payments go live together with bookings (VITE_LIVE_MODULES=...,bookings). */
const paymentsMock = () => !isLive('bookings');

const PAYMENT_EVENT_LABELS = ['Payment received', 'Payment failed', 'Payment refunded'];

function toPayment(b: BookingWithDetails): PaymentWithDetails {
  return {
    id: b.payment.id,
    bookingId: b.id,
    bookingReference: b.reference,
    bookingStatus: b.status,
    bookingDate: b.booking_date,
    startTime: b.start_time,
    endTime: b.end_time,
    playerName: b.player_name,
    facilityName: b.facilityName,
    courtName: b.courtName,
    sportName: b.sportName,
    amount: b.payment.amount,
    method: b.payment.method,
    status: b.payment.status,
    transactionRef: b.payment.transactionRef,
    createdAt: b.payment.createdAt,
    events: b.history.filter((e) => PAYMENT_EVENT_LABELS.includes(e.label)),
  };
}

const allPayments = () => bookingService.getSnapshot().map(toPayment);

const localDate = (iso: string) => isoDateFromToday(Math.round((new Date(iso).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86_400_000));

function matches(p: PaymentWithDetails, q: PaymentQuery, ignoreStatus: boolean): boolean {
  if (!ignoreStatus && q.status && q.status !== 'all' && p.status !== q.status) return false;
  if (q.method && q.method !== 'all' && p.method !== q.method) return false;
  const paidOn = localDate(p.createdAt);
  if (q.from && paidOn < q.from) return false;
  if (q.to && paidOn > q.to) return false;
  if (q.search?.trim()) {
    const needle = q.search.trim().toLowerCase();
    const haystack = [p.transactionRef ?? '', p.bookingReference, p.playerName, p.facilityName, p.courtName].join(' ').toLowerCase();
    if (!haystack.includes(needle)) return false;
  }
  return true;
}

function sortPayments(list: PaymentWithDetails[], sort: PaymentQuery['sort']): PaymentWithDetails[] {
  const copy = [...list];
  switch (sort) {
    case 'date_asc':
      return copy.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    case 'amount_desc':
      return copy.sort((a, b) => b.amount - a.amount || b.createdAt.localeCompare(a.createdAt));
    case 'amount_asc':
      return copy.sort((a, b) => a.amount - b.amount || b.createdAt.localeCompare(a.createdAt));
    default:
      return copy.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
}

function mondayOfThisWeek(): string {
  const day = (new Date().getDay() + 6) % 7; // Monday = 0
  return isoDateFromToday(-day);
}

function firstOfThisMonth(): string {
  return `${todayISO().slice(0, 8)}01`;
}

export const paymentService = {
  async list(query: PaymentQuery = {}): Promise<PaymentListResult> {
    if (paymentsMock()) {
      const pageSize = query.pageSize ?? DEFAULT_PAYMENT_PAGE_SIZE;
      const everything = allPayments();

      const counts: PaymentCounts = { all: 0, paid: 0, pending: 0, failed: 0, refunded: 0, void: 0 };
      everything
        .filter((p) => matches(p, query, true))
        .forEach((p) => {
          counts.all++;
          counts[p.status]++;
        });

      const filtered = sortPayments(everything.filter((p) => matches(p, query, false)), query.sort);
      const total = filtered.length;
      const totalPages = Math.max(1, Math.ceil(total / pageSize));
      const page = Math.min(Math.max(1, query.page ?? 1), totalPages);

      return mockDelay({ data: filtered.slice((page - 1) * pageSize, page * pageSize), page, pageSize, total, totalPages, counts }, 400);
    }
    return api.get<PaymentListResult>('/payments', {
      params: {
        search: query.search,
        status: query.status,
        method: query.method,
        from: query.from,
        to: query.to,
        sort: query.sort,
        page: query.page,
        page_size: query.pageSize,
      },
    });
  },

  async getById(id: string): Promise<PaymentWithDetails> {
    if (paymentsMock()) {
      const payment = allPayments().find((p) => p.id === id);
      if (!payment) throw new ApiRequestError('Payment not found. It may have been removed.', 404);
      return mockDelay(payment, 300);
    }
    return api.get<PaymentWithDetails>(`/payments/${id}`);
  },

  async refund(id: string): Promise<PaymentWithDetails> {
    if (paymentsMock()) {
      const booking = await bookingService.refundPayment(id);
      return toPayment(booking);
    }
    return api.post<PaymentWithDetails>(`/payments/${id}/refund`, {});
  },

  async getSummary(): Promise<PaymentSummary> {
    if (paymentsMock()) {
      const today = todayISO();
      const week = mondayOfThisWeek();
      const month = firstOfThisMonth();
      const payments = allPayments();
      const paid = payments.filter((p) => p.status === 'paid');
      const sum = (list: PaymentWithDetails[]) => list.reduce((total, p) => total + p.amount, 0);

      const pending = payments.filter((p) => p.status === 'pending' && (p.bookingStatus === 'pending' || p.bookingStatus === 'confirmed'));
      const refunded = payments.filter((p) => p.status === 'refunded');

      return mockDelay(
        {
          revenueToday: sum(paid.filter((p) => p.bookingDate === today)),
          revenueWeek: sum(paid.filter((p) => p.bookingDate >= week && p.bookingDate <= today)),
          revenueMonth: sum(paid.filter((p) => p.bookingDate >= month && p.bookingDate <= today)),
          pendingAmount: sum(pending),
          pendingCount: pending.length,
          refundedAmount: sum(refunded),
          refundedCount: refunded.length,
        },
        350
      );
    }
    return api.get<PaymentSummary>('/payments/summary');
  },

  /** Daily paid revenue by session date: the last 7 days (collected) or the next 7 (already prepaid). */
  async getRevenueSeries(range: RevenueRange): Promise<DailyRevenuePoint[]> {
    if (paymentsMock()) {
      const today = todayISO();
      const start = range === 'past7' ? addDaysISO(today, -6) : addDaysISO(today, 1);
      const paid = allPayments().filter((p) => p.status === 'paid');

      const points: DailyRevenuePoint[] = Array.from({ length: 7 }, (_, i) => {
        const date = addDaysISO(start, i);
        const day = paid.filter((p) => p.bookingDate === date);
        const [y, m, d] = date.split('-').map(Number);
        return {
          date,
          label: new Date(y, m - 1, d).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric' }),
          revenue: day.reduce((total, p) => total + p.amount, 0),
          payments: day.length,
        };
      });
      return mockDelay(points, 350);
    }
    return api.get<DailyRevenuePoint[]>('/payments/revenue', { params: { range } });
  },
};
