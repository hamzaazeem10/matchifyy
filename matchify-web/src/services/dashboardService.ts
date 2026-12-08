import { api, isLive, mockDelay } from './api';
import { bookingService } from './bookingService';
import { courtService } from './courtService';
import { slotService } from './slotService';
import { formatPKR, formatTimeRange } from '@/utils/formatters';
import { addDaysISO, hasTimePassed, todayISO } from '@/utils/slotTime';
import type {
  ActivityItem,
  ActivityType,
  BookingTrendPoint,
  BookingTrendRange,
  BookingWithDetails,
  OwnerDashboardData,
  RevenuePoint,
  TodaysBooking,
} from '@/types';

// ---------------------------------------------------------------------------
// MOCK COMPOSITION. In production a single backend endpoint returns this payload. Here it is derived from the
// same booking/slot records every other page uses, so the dashboard can never disagree with Bookings, Payments
// or Slots. Definitions match Payments/Analytics: revenue = paid payments by session date; bookings exclude
// cancelled; occupancy = booked / (booked + still-open) slots, blocked slots excluded.
// ---------------------------------------------------------------------------

const MAX_TODAY_ROWS = 8;
const MAX_ACTIVITY = 8;

const round1 = (n: number) => Math.round(n * 10) / 10;
const weekday = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-GB', { weekday: 'short' });
};
const paidAmount = (b: BookingWithDetails) => (b.payment.status === 'paid' ? b.payment.amount : 0);

function revenueOn(bookings: BookingWithDetails[], date: string): number {
  return bookings.filter((b) => b.booking_date === date).reduce((t, b) => t + paidAmount(b), 0);
}

function liveBetween(bookings: BookingWithDetails[], from: string, to: string): number {
  return bookings.filter((b) => b.status !== 'cancelled' && b.booking_date >= from && b.booking_date <= to).length;
}

function buildTrend(bookings: BookingWithDetails[], today: string): Record<BookingTrendRange, BookingTrendPoint[]> {
  const sevenDays = Array.from({ length: 7 }, (_, i) => addDaysISO(today, i - 6)).map((date) => ({
    label: weekday(date),
    bookings: liveBetween(bookings, date, date),
  }));

  // Four rolling weeks ending today, oldest first.
  const fourWeeks = Array.from({ length: 4 }, (_, i) => {
    const to = addDaysISO(today, -7 * (3 - i));
    return { label: `Week ${i + 1}`, bookings: liveBetween(bookings, addDaysISO(to, -6), to) };
  });

  // The last three calendar months; the current one runs up to today only.
  const [y, m] = today.split('-').map(Number);
  const threeMonths = [2, 1, 0].map((back) => {
    const first = new Date(y, m - 1 - back, 1);
    const last = new Date(first.getFullYear(), first.getMonth() + 1, 0);
    const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const to = iso(last) < today ? iso(last) : today;
    return { label: first.toLocaleDateString('en-GB', { month: 'short' }), bookings: liveBetween(bookings, iso(first), to) };
  });

  return { '7d': sevenDays, '30d': fourWeeks, '3m': threeMonths };
}

function toTodaysBooking(b: BookingWithDetails): TodaysBooking {
  return {
    id: b.id,
    time: formatTimeRange(b.start_time, b.end_time),
    customerName: b.player_name,
    facilityName: b.facilityName,
    courtName: b.courtName,
    sportName: b.sportName,
    amount: b.total_amount,
    status: b.status,
  };
}

const activityMap: Record<string, { type: ActivityType; text: (b: BookingWithDetails) => string }> = {
  'Booking requested': { type: 'booking_created', text: (b) => `New booking from ${b.player_name} for ${b.courtName}` },
  'Payment received': { type: 'payment_received', text: (b) => `${formatPKR(b.payment.amount)} received from ${b.player_name}` },
  'Confirmed by facility': { type: 'booking_confirmed', text: (b) => `You confirmed ${b.player_name}’s booking on ${b.courtName}` },
  'Confirmed automatically': { type: 'booking_confirmed', text: (b) => `${b.player_name}’s booking on ${b.courtName} was confirmed automatically` },
  'Booking cancelled': { type: 'booking_cancelled', text: (b) => `${b.player_name}’s booking on ${b.courtName} was cancelled` },
  'Payment refunded': { type: 'payment_refunded', text: (b) => `${formatPKR(b.payment.amount)} refunded to ${b.player_name}` },
};

function buildActivity(bookings: BookingWithDetails[]): ActivityItem[] {
  const now = Date.now();
  const items: ActivityItem[] = [];
  bookings.forEach((b) =>
    b.history.forEach((event) => {
      const mapped = activityMap[event.label];
      if (mapped && new Date(event.at).getTime() <= now) {
        items.push({ id: `${b.id}_${event.id}`, type: mapped.type, description: mapped.text(b), timestamp: event.at });
      }
    })
  );
  return items.sort((a, b) => b.timestamp.localeCompare(a.timestamp)).slice(0, MAX_ACTIVITY);
}

function buildDashboard(): OwnerDashboardData {
  const today = todayISO();
  const yesterday = addDaysISO(today, -1);
  const bookings = bookingService.getSnapshot();

  // Today's slots, for the operating (active) courts only.
  const activeCourtIds = new Set(courtService.getSnapshot().filter((c) => c.status === 'active').map((c) => c.id));
  const todaysSlots = slotService.getSnapshot().filter((s) => s.date === today && activeCourtIds.has(s.court_id));
  const booked = todaysSlots.filter((s) => s.status === 'booked').length;
  const open = todaysSlots.filter((s) => s.status === 'available');

  // Today's sessions, soonest first. Show what's still to play; once the day is done, show how it went.
  const todayLive = bookings.filter((b) => b.booking_date === today && b.status !== 'cancelled').sort((a, b) => a.start_time.localeCompare(b.start_time));
  const remaining = todayLive.filter((b) => !hasTimePassed(b.booking_date, b.end_time));
  const shown = remaining.length > 0 ? remaining.slice(0, MAX_TODAY_ROWS) : todayLive.slice(-MAX_TODAY_ROWS);

  const revenue: RevenuePoint[] = Array.from({ length: 7 }, (_, i) => {
    const date = addDaysISO(today, i - 6);
    return { date: weekday(date), revenue: revenueOn(bookings, date) };
  });

  return {
    stats: {
      revenueToday: revenueOn(bookings, today),
      revenueYesterday: revenueOn(bookings, yesterday),
      bookingsToday: todayLive.length,
      bookingsYesterday: liveBetween(bookings, yesterday, yesterday),
      availableSlotsToday: open.filter((s) => !hasTimePassed(s.date, s.start_time)).length,
      bookedSlotsToday: booked,
      bookableSlotsToday: booked + open.length,
      occupancyToday: booked + open.length > 0 ? round1((booked / (booked + open.length)) * 100) : 0,
      pendingRequests: bookings.filter((b) => b.status === 'pending' && b.booking_date >= today).length,
    },
    revenue,
    bookingTrend: buildTrend(bookings, today),
    todaysBookings: { total: todayLive.length, remaining: remaining.length, items: shown.map(toTodaysBooking) },
    recentActivity: buildActivity(bookings),
  };
}

export const dashboardService = {
  async getOwnerDashboard(): Promise<OwnerDashboardData> {
    if (!isLive('reports')) return mockDelay(buildDashboard(), 450);
    return api.get<OwnerDashboardData>('/owner/dashboard');
  },
};
