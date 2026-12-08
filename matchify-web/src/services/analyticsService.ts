import { api, isLive, mockDelay } from './api';
import { bookingService } from './bookingService';
import { courtService } from './courtService';
import { groundService } from './groundService';
import { slotService } from './slotService';
import { formatTime12 } from '@/utils/formatters';
import { addDaysISO, daysBetweenISO, timeToMinutes } from '@/utils/slotTime';
import type {
  AnalyticsQuery,
  AnalyticsReport,
  BookingWithDetails,
  CourtPerformance,
  CourtWithDetails,
  SportPerformance,
  TopPlayer,
  TrendPoint,
} from '@/types';

// ---------------------------------------------------------------------------
// MOCK AGGREGATION. In production the backend computes every figure (SQL aggregates over bookings,
// payments and slots) and the UI only displays it. Definitions used here, to agree with the backend:
//   * Total bookings / cancellation rate  -> every booking, including cancelled ones.
//   * Peak hours/days, courts, sports, trend -> demand actually realised: cancelled bookings excluded.
//   * Revenue -> paid payments, attributed to the session date.
//   * Utilization -> booked hours / (booked + still-open hours). Blocked hours are not bookable, so excluded.
// ---------------------------------------------------------------------------

export const MAX_RANGE_DAYS = 366;

const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const HOURS = Array.from({ length: 12 }, (_, i) => 10 + i); // 10:00 - 21:00 start times, matching the facility's operating hours

const round1 = (n: number) => Math.round(n * 10) / 10;
const pct = (part: number, whole: number) => (whole > 0 ? round1((part / whole) * 100) : 0);
const hoursOf = (start: string, end: string) => (timeToMinutes(end) - timeToMinutes(start)) / 60;
const dayIndex = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return (new Date(y, m - 1, d).getDay() + 6) % 7; // Monday = 0
};

function matchesCourt(court: CourtWithDetails | undefined, q: AnalyticsQuery): boolean {
  if (!court) return false;
  if (q.facilityId && q.facilityId !== 'all' && court.ground_id !== q.facilityId) return false;
  if (q.sportId && q.sportId !== 'all' && court.sport_id !== q.sportId) return false;
  if (q.courtId && q.courtId !== 'all' && court.id !== q.courtId) return false;
  return true;
}

function buildReport(q: AnalyticsQuery): AnalyticsReport {
  if (!q.from || !q.to || q.to < q.from) throw new Error('Choose a valid date range (the end date must be on or after the start date).');
  const days = daysBetweenISO(q.from, q.to) + 1;
  if (days > MAX_RANGE_DAYS) throw new Error(`Choose a range of ${MAX_RANGE_DAYS} days or fewer.`);

  const courts = courtService.getSnapshot();
  const courtsById = Object.fromEntries(courts.map((c) => [c.id, c]));
  const facilityNames = Object.fromEntries(groundService.getSnapshot().map((f) => [f.id, f.name]));
  const allBookings = bookingService.getSnapshot();

  const bookings = allBookings.filter((b) => b.booking_date >= q.from && b.booking_date <= q.to && matchesCourt(courtsById[b.court_id], q));
  const live = bookings.filter((b) => b.status !== 'cancelled');
  const paid = (b: BookingWithDetails) => (b.payment.status === 'paid' ? b.payment.amount : 0);

  // ---- status mix & KPIs
  const statusBreakdown = { pending: 0, confirmed: 0, completed: 0, cancelled: 0 };
  bookings.forEach((b) => statusBreakdown[b.status]++);

  const slots = slotService
    .getSnapshot()
    .filter((s) => s.date >= q.from && s.date <= q.to && matchesCourt(courtsById[s.court_id], q) && courtsById[s.court_id]?.status === 'active');
  const bookedHours = slots.filter((s) => s.status === 'booked').reduce((t, s) => t + hoursOf(s.start_time, s.end_time), 0);
  const openHours = slots.filter((s) => s.status === 'available').reduce((t, s) => t + hoursOf(s.start_time, s.end_time), 0);

  const players = new Set(live.map((b) => b.player_id));

  // ---- daily trend
  const trend: TrendPoint[] = Array.from({ length: days }, (_, i) => {
    const date = addDaysISO(q.from, i);
    const [y, m, d] = date.split('-').map(Number);
    const dayBookings = bookings.filter((b) => b.booking_date === date);
    return {
      date,
      label: new Date(y, m - 1, d).toLocaleDateString('en-GB', days <= 14 ? { weekday: 'short', day: 'numeric' } : { day: 'numeric', month: 'short' }),
      bookings: dayBookings.filter((b) => b.status !== 'cancelled').length,
      cancelled: dayBookings.filter((b) => b.status === 'cancelled').length,
      revenue: dayBookings.reduce((t, b) => t + paid(b), 0),
    };
  });

  // ---- peak hours / days
  const peakHours = HOURS.map((hour) => ({
    hour,
    label: formatTime12(`${String(hour).padStart(2, '0')}:00`),
    bookings: live.filter((b) => Number(b.start_time.slice(0, 2)) === hour).length,
  }));
  const peakDays = DAY_NAMES.map((day, i) => ({ day, bookings: live.filter((b) => dayIndex(b.booking_date) === i).length }));

  // ---- courts
  const courtRows: CourtPerformance[] = courts
    .filter((c) => matchesCourt(c, q) && c.status === 'active')
    .map((court) => {
      const mine = live.filter((b) => b.court_id === court.id);
      const courtSlots = slots.filter((s) => s.court_id === court.id);
      const booked = courtSlots.filter((s) => s.status === 'booked').reduce((t, s) => t + hoursOf(s.start_time, s.end_time), 0);
      const open = courtSlots.filter((s) => s.status === 'available').reduce((t, s) => t + hoursOf(s.start_time, s.end_time), 0);
      return {
        courtId: court.id,
        name: court.name,
        facilityName: facilityNames[court.ground_id] ?? '',
        sportName: court.sport.name,
        bookings: mine.length,
        revenue: mine.reduce((t, b) => t + paid(b), 0),
        utilization: pct(booked, booked + open),
        bookedHours: booked,
        availableHours: booked + open,
      };
    })
    .sort((a, b) => b.bookings - a.bookings || b.revenue - a.revenue || a.name.localeCompare(b.name));

  // ---- sports
  const sportMap = new Map<string, SportPerformance>();
  live.forEach((b) => {
    const court = courtsById[b.court_id];
    const entry = sportMap.get(court.sport_id) ?? { sportId: court.sport_id, name: court.sport.name, bookings: 0, revenue: 0, share: 0 };
    entry.bookings++;
    entry.revenue += paid(b);
    sportMap.set(court.sport_id, entry);
  });
  const sports = [...sportMap.values()]
    .map((s) => ({ ...s, share: pct(s.bookings, live.length) }))
    .sort((a, b) => b.bookings - a.bookings);

  // ---- customers: "new" means their first-ever booking falls inside this period
  const firstBooking = new Map<string, string>();
  allBookings
    .filter((b) => b.status !== 'cancelled')
    .forEach((b) => {
      const seen = firstBooking.get(b.player_id);
      if (!seen || b.booking_date < seen) firstBooking.set(b.player_id, b.booking_date);
    });
  let newPlayers = 0;
  players.forEach((id) => {
    if ((firstBooking.get(id) ?? '') >= q.from) newPlayers++;
  });

  const playerMap = new Map<string, TopPlayer>();
  live.forEach((b) => {
    const entry = playerMap.get(b.player_id) ?? { playerId: b.player_id, name: b.player_name, bookings: 0, spent: 0 };
    entry.bookings++;
    entry.spent += paid(b);
    playerMap.set(b.player_id, entry);
  });
  const topPlayers = [...playerMap.values()].sort((a, b) => b.bookings - a.bookings || b.spent - a.spent).slice(0, 5);

  // ---- highlights (plain facts from the data above, not predictions)
  const maxHour = [...peakHours].sort((a, b) => b.bookings - a.bookings)[0];
  const maxDay = [...peakDays].sort((a, b) => b.bookings - a.bookings)[0];

  return {
    range: { from: q.from, to: q.to, days },
    kpis: {
      totalBookings: bookings.length,
      revenue: bookings.reduce((t, b) => t + paid(b), 0),
      utilization: pct(bookedHours, bookedHours + openHours),
      bookedHours,
      availableHours: bookedHours + openHours,
      cancellationRate: pct(statusBreakdown.cancelled, bookings.length),
      activePlayers: players.size,
    },
    statusBreakdown,
    trend,
    peakHours,
    peakDays,
    courts: courtRows,
    sports,
    customers: { newPlayers, returningPlayers: players.size - newPlayers, topPlayers },
    highlights: {
      busiestHour: maxHour && maxHour.bookings > 0 ? maxHour.label : undefined,
      busiestDay: maxDay && maxDay.bookings > 0 ? maxDay.day : undefined,
      topCourt: courtRows[0] && courtRows[0].bookings > 0 ? `${courtRows[0].name} (${courtRows[0].facilityName})` : undefined,
      topSport: sports[0]?.name,
    },
  };
}

export const analyticsService = {
  async getReport(query: AnalyticsQuery): Promise<AnalyticsReport> {
    if (!isLive('reports')) {
      const report = buildReport(query); // throws a user-readable Error for an invalid range
      return mockDelay(report, 450);
    }
    return api.get<AnalyticsReport>('/analytics', {
      params: { from: query.from, to: query.to, ground_id: query.facilityId, sport_id: query.sportId, court_id: query.courtId },
    });
  },
};
