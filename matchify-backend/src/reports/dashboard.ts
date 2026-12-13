import { Router } from 'express';
import { authOf, requireAuth, requireRole } from '../auth/middleware.js';
import { settleDueBookings, webBookingStatus } from '../bookings/view.js';
import { pkr, time12 } from '../bookings/actions.js';
import { pool } from '../db.js';
import { addDays } from './analytics.js';
import { liveBooking } from '../bookings/eligibility.js';
import { receivedSql } from '../payments/received.js';

/*
 * GET /owner/dashboard — everything the owner's home page shows, in one call.
 * Staff get the same page for the facilities they work at, without money (revenue figures are left out).
 * Definitions match Analytics and Payments: revenue = paid payments by session date; bookings exclude cancelled;
 * occupancy = booked / (booked + still-open) slots today on operating courts.
 */
export const ownerDashboardRouter = Router();
ownerDashboardRouter.use(requireAuth, requireRole('ground_owner', 'facility_staff'));

const MAX_TODAY_ROWS = 8;
const MAX_ACTIVITY = 8;
const round1 = (n: number) => Math.round(n * 10) / 10;
const weekday = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', timeZone: 'UTC' });
const month = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', timeZone: 'UTC' });

interface DayRow {
  slot_date: string;
  live: number;
  revenue: string;
}

ownerDashboardRouter.get('/dashboard', async (req, res) => {
  const auth = authOf(req);
  const withMoney = auth.role === 'ground_owner';
  await settleDueBookings();
  const scope = 'manages_ground(g.ground_id, $1)';

  const { rows: clock } = await pool.query<{ today: string; now_time: string }>(`SELECT app_now()::date::text AS today, app_now()::time::text AS now_time`);
  const today = clock[0]!.today;
  const nowTime = clock[0]!.now_time;
  const yesterday = addDays(today, -1);
  // Three calendar months back to today covers every chart on the page.
  const [y, m] = today.split('-').map(Number) as [number, number];
  const from = new Date(Date.UTC(y, m - 3, 1)).toISOString().slice(0, 10);

  const [{ rows: days }, { rows: slots }, { rows: todays }, { rows: pending }, { rows: events }] = await Promise.all([
    pool.query<DayRow>(
      `SELECT s.slot_date::text AS slot_date,
              count(*) FILTER (WHERE ${liveBooking('b')})::int AS live,
              coalesce(sum((SELECT sum(payment_kept(p.payment_status, ${receivedSql()}, p.refunded_amount)) FROM payments p WHERE p.booking_id = b.booking_id)), 0) AS revenue
         FROM bookings b JOIN slots s ON s.slot_id = b.slot_id JOIN courts c ON c.court_id = s.court_id JOIN grounds g ON g.ground_id = c.ground_id
        WHERE ${scope} AND s.slot_date BETWEEN $2 AND $3
        GROUP BY s.slot_date`,
      [auth.userId, from, today],
    ),
    pool.query<{ booked: number; open: number; open_upcoming: number }>(
      `SELECT count(*) FILTER (WHERE s.status = 'Booked')::int AS booked,
              count(*) FILTER (WHERE s.status = 'Available')::int AS open,
              count(*) FILTER (WHERE s.status = 'Available' AND s.start_time > $3::time)::int AS open_upcoming
         FROM slots s JOIN courts c ON c.court_id = s.court_id JOIN grounds g ON g.ground_id = c.ground_id
        WHERE ${scope} AND c.court_status = 'active' AND s.slot_date = $2`,
      [auth.userId, today, nowTime],
    ),
    pool.query<{ booking_id: string; start_time: string; end_time: string; player: string; ground_name: string; court_name: string; sport_name: string; amount: string; booking_status: string; ended: boolean }>(
      `SELECT b.booking_id, s.start_time::text AS start_time, s.end_time::text AS end_time, concat_ws(' ', u.first_name, u.last_name) AS player,
              g.ground_name, c.court_name, sp.sport_name, b.amount, b.booking_status, s.end_time <= $3::time AS ended
         FROM bookings b JOIN slots s ON s.slot_id = b.slot_id JOIN courts c ON c.court_id = s.court_id JOIN grounds g ON g.ground_id = c.ground_id
         JOIN sports sp ON sp.sport_id = c.sport_id JOIN users u ON u.user_id = b.user_id
        WHERE ${scope} AND s.slot_date = $2 AND ${liveBooking('b')}
        ORDER BY s.start_time, c.court_name`,
      [auth.userId, today, nowTime],
    ),
    pool.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM bookings b JOIN slots s ON s.slot_id = b.slot_id JOIN courts c ON c.court_id = s.court_id JOIN grounds g ON g.ground_id = c.ground_id
        WHERE ${scope} AND b.booking_status = 'Pending' AND s.slot_date >= $2`,
      [auth.userId, today],
    ),
    pool.query<{ id: string; type: string; at: Date; player: string; court_name: string; amount: string }>(
      `WITH mine AS (
         SELECT b.*, concat_ws(' ', u.first_name, u.last_name) AS player, c.court_name
           FROM bookings b JOIN slots s ON s.slot_id = b.slot_id JOIN courts c ON c.court_id = s.court_id JOIN grounds g ON g.ground_id = c.ground_id
           JOIN users u ON u.user_id = b.user_id
          WHERE ${scope} AND b.booked_at > (now() AT TIME ZONE 'UTC') - interval '60 days'
       )
       SELECT * FROM (
         SELECT 'c' || booking_id AS id, 'booking_created' AS type, booked_at AT TIME ZONE 'UTC' AS at, player, court_name, amount FROM mine
         UNION ALL
         SELECT 'k' || booking_id, CASE WHEN confirmed_at = booked_at AT TIME ZONE 'UTC' THEN 'booking_auto_confirmed' ELSE 'booking_confirmed' END,
                confirmed_at, player, court_name, amount FROM mine WHERE confirmed_at IS NOT NULL
         UNION ALL
         SELECT 'x' || booking_id, 'booking_cancelled', cancelled_at AT TIME ZONE 'UTC', player, court_name, amount FROM mine WHERE cancelled_at IS NOT NULL
         UNION ALL
         SELECT 'p' || p.payment_id, 'payment_received', p.paid_at AT TIME ZONE 'UTC', mine.player, mine.court_name, ${receivedSql()}
           FROM payments p JOIN mine ON mine.booking_id = p.booking_id WHERE p.paid_at IS NOT NULL AND p.payment_status IN ('Paid', 'Refunded')
         UNION ALL
         SELECT 'r' || p.payment_id, 'payment_refunded', p.refunded_at, mine.player, mine.court_name, coalesce(p.refunded_amount, p.amount)
           FROM payments p JOIN mine ON mine.booking_id = p.booking_id WHERE p.refunded_at IS NOT NULL
       ) e
       WHERE e.at <= now()
       ORDER BY e.at DESC
       LIMIT ${MAX_ACTIVITY * 2}`,
      [auth.userId],
    ),
  ]);

  const day = new Map(days.map((d) => [d.slot_date, d]));
  const liveOn = (d: string) => day.get(d)?.live ?? 0;
  const revenueOn = (d: string) => Number(day.get(d)?.revenue ?? 0);
  const liveBetween = (a: string, b: string) => days.filter((d) => d.slot_date >= a && d.slot_date <= b).reduce((t, d) => t + d.live, 0);

  const s = slots[0]!;
  const remaining = todays.filter((b) => !b.ended);
  const shown = remaining.length > 0 ? remaining.slice(0, MAX_TODAY_ROWS) : todays.slice(-MAX_TODAY_ROWS);

  const threeMonths = [2, 1, 0].map((back) => {
    const first = new Date(Date.UTC(y, m - 1 - back, 1)).toISOString().slice(0, 10);
    const last = new Date(Date.UTC(y, m - back, 0)).toISOString().slice(0, 10);
    return { label: month(first), bookings: liveBetween(first, last < today ? last : today) };
  });

  const describe = (e: (typeof events)[number]) => {
    switch (e.type) {
      case 'booking_created':
        return { type: 'booking_created', text: `New booking from ${e.player} for ${e.court_name}` };
      case 'booking_confirmed':
        return { type: 'booking_confirmed', text: `${e.player}’s booking on ${e.court_name} was confirmed` };
      case 'booking_auto_confirmed':
        return { type: 'booking_confirmed', text: `${e.player}’s booking on ${e.court_name} was confirmed automatically` };
      case 'booking_cancelled':
        return { type: 'booking_cancelled', text: `${e.player}’s booking on ${e.court_name} was cancelled` };
      case 'payment_received':
        return { type: 'payment_received', text: withMoney ? `${pkr(Number(e.amount))} received from ${e.player}` : `Payment received from ${e.player}` };
      default:
        return { type: 'payment_refunded', text: withMoney ? `${pkr(Number(e.amount))} refunded to ${e.player}` : `Payment refunded to ${e.player}` };
    }
  };

  res.json({
    stats: {
      ...(withMoney ? { revenueToday: revenueOn(today), revenueYesterday: revenueOn(yesterday) } : { revenueToday: 0, revenueYesterday: 0 }),
      bookingsToday: todays.length,
      bookingsYesterday: liveOn(yesterday),
      availableSlotsToday: s.open_upcoming,
      bookedSlotsToday: s.booked,
      bookableSlotsToday: s.booked + s.open,
      occupancyToday: s.booked + s.open > 0 ? round1((s.booked / (s.booked + s.open)) * 100) : 0,
      pendingRequests: pending[0]!.n,
    },
    revenue: withMoney ? Array.from({ length: 7 }, (_, i) => addDays(today, i - 6)).map((d) => ({ date: weekday(d), revenue: revenueOn(d) })) : [],
    bookingTrend: {
      '7d': Array.from({ length: 7 }, (_, i) => addDays(today, i - 6)).map((d) => ({ label: weekday(d), bookings: liveOn(d) })),
      '30d': Array.from({ length: 4 }, (_, i) => {
        const to = addDays(today, -7 * (3 - i));
        return { label: `Week ${i + 1}`, bookings: liveBetween(addDays(to, -6), to) };
      }),
      '3m': threeMonths,
    },
    todaysBookings: {
      total: todays.length,
      remaining: remaining.length,
      items: shown.map((b) => ({
        id: b.booking_id,
        time: `${time12(b.start_time)} – ${time12(b.end_time)}`,
        customerName: b.player,
        facilityName: b.ground_name,
        courtName: b.court_name,
        sportName: b.sport_name,
        amount: withMoney ? Number(b.amount) : 0,
        status: webBookingStatus(b.booking_status),
      })),
    },
    recentActivity: events.slice(0, MAX_ACTIVITY).map((e) => {
      const d = describe(e);
      return { id: e.id, type: d.type, description: d.text, timestamp: e.at.toISOString() };
    }),
    ...(withMoney ? {} : { limitedTo: 'staff' }),
  });
});
