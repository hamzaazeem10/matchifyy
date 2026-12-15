import { Router, type Request } from 'express';
import { z } from 'zod';
import { authOf, requireAuth, requireRole } from '../auth/middleware.js';
import { settleDueBookings, webBookingStatus } from '../bookings/view.js';
import { time12 } from '../bookings/actions.js';
import { pool } from '../db.js';
import { badRequest } from '../errors.js';
import { listSports, sportSlug } from '../sports.js';
import { PEOPLE_CTE } from '../admin/users.js';
import { liveBooking } from '../bookings/eligibility.js';
import { receivedSql } from '../payments/received.js';

/*
 * Analytics. Owners see their own facilities; admins see the whole platform (and user activity).
 * Definitions (the web app's demo mode uses the same ones):
 *   - Total bookings / cancellation rate: every booking whose session falls in the period, cancelled ones included.
 *   - Peak hours / days, courts, sports, trend: bookings that weren't cancelled.
 *   - Revenue: what the venue keeps from each payment, attributed to the session date: paid payments in full, and the
 *     part of a late cancellation the cancellation policy didn't refund (payment_kept() in the database).
 *   - Utilisation: booked hours / (booked + still-open hours) on operating courts; blocked hours aren't bookable.
 */

export const MAX_RANGE_DAYS = 366;
const DAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

// A real calendar date (2026-02-30 and 2026-13-01 are refused, not rolled over).
const dateField = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a YYYY-MM-DD date.')
  .refine((v) => {
    const d = new Date(`${v}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
  }, 'That date doesn’t exist.');
export const reportQuery = z
  .object({
    from: dateField,
    to: dateField,
    ground_id: z.string().optional(),
    sport_id: z.string().optional(),
    court_id: z.string().optional(),
  })
  .refine((q) => q.to >= q.from, { message: 'The end date must be on or after the start date.', path: ['to'] });

export type ReportQuery = z.infer<typeof reportQuery>;

const round1 = (n: number) => Math.round(n * 10) / 10;
const pct = (part: number, whole: number) => (whole > 0 ? round1((part / whole) * 100) : 0);
const isoDay = (iso: string) => new Date(`${iso}T00:00:00Z`);
export const addDays = (iso: string, n: number) => new Date(isoDay(iso).getTime() + n * 86_400_000).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string) => Math.round((isoDay(to).getTime() - isoDay(from).getTime()) / 86_400_000);
const dayIndex = (iso: string) => (isoDay(iso).getUTCDay() + 6) % 7; // Monday = 0
const idOrAll = (v?: string) => (v && v !== 'all' ? v : null);

/** Who is asking, and over which facilities. */
export interface Scope {
  isAdmin: boolean;
  userId: string;
}
export function scopeOf(req: Request): Scope {
  const auth = authOf(req);
  return { isAdmin: auth.role === 'admin', userId: auth.userId };
}

/** SQL filters for the scope and the facility/court/sport filters; `g`, `c` are grounds and courts. */
export async function filtersFor(scope: Scope, q: Pick<ReportQuery, 'ground_id' | 'court_id' | 'sport_id'>, params: unknown[]): Promise<string[]> {
  const where: string[] = [];
  const add = (sql: (n: string) => string, value: unknown) => {
    params.push(value);
    where.push(sql(`$${params.length}`));
  };
  if (!scope.isAdmin) add((n) => `g.owner_id = ${n}`, scope.userId);
  const ground = idOrAll(q.ground_id);
  const court = idOrAll(q.court_id);
  const sport = idOrAll(q.sport_id);
  if (ground) {
    if (!/^\d{1,18}$/.test(ground)) throw badRequest('Choose a facility from the list.');
    add((n) => `g.ground_id = ${n}`, ground);
  }
  if (court) {
    if (!/^\d{1,18}$/.test(court)) throw badRequest('Choose a court from the list.');
    add((n) => `c.court_id = ${n}`, court);
  }
  if (sport) {
    const match = (await listSports()).find((s) => s.id === sport);
    if (!match) throw badRequest('Choose a sport from the list.');
    add((n) => `c.sport_id = ${n}`, match.dbId);
  }
  return where;
}

interface BookingFact {
  booking_id: string;
  user_id: string;
  player_name: string;
  slot_date: string;
  start_time: string;
  end_time: string;
  court_id: string;
  ground_id: string;
  sport_name: string;
  booking_status: string;
  paid: string;
}

function trendLabel(iso: string, days: number) {
  return isoDay(iso).toLocaleDateString('en-GB', days <= 14 ? { weekday: 'short', day: 'numeric', timeZone: 'UTC' } : { day: 'numeric', month: 'short', timeZone: 'UTC' });
}

export async function buildReport(scope: Scope, q: ReportQuery) {
  const days = daysBetween(q.from, q.to) + 1;
  if (days > MAX_RANGE_DAYS) throw badRequest(`Choose a range of ${MAX_RANGE_DAYS} days or fewer.`);
  await settleDueBookings();

  const params: unknown[] = [q.from, q.to];
  const where = await filtersFor(scope, q, params);
  const scopeSql = where.length ? `AND ${where.join(' AND ')}` : '';

  const [{ rows: facts }, { rows: courtRows }, { rows: firsts }] = await Promise.all([
    pool.query<BookingFact>(
      `SELECT b.booking_id, b.user_id, concat_ws(' ', u.first_name, u.last_name) AS player_name, s.slot_date::text AS slot_date,
              s.start_time::text AS start_time, s.end_time::text AS end_time, c.court_id, g.ground_id, sp.sport_name, b.booking_status,
              coalesce((SELECT sum(payment_kept(p.payment_status, ${receivedSql()}, p.refunded_amount)) FROM payments p WHERE p.booking_id = b.booking_id), 0) AS paid
         FROM bookings b
         JOIN slots s ON s.slot_id = b.slot_id
         JOIN courts c ON c.court_id = s.court_id
         JOIN grounds g ON g.ground_id = c.ground_id
         JOIN sports sp ON sp.sport_id = c.sport_id
         JOIN users u ON u.user_id = b.user_id
        WHERE s.slot_date BETWEEN $1 AND $2 ${scopeSql}`,
      params,
    ),
    // Operating courts in scope with their booked / still-open hours in the period.
    pool.query<{ court_id: string; court_name: string; ground_name: string; sport_name: string; booked_hours: string; open_hours: string }>(
      `SELECT c.court_id, c.court_name, g.ground_name, sp.sport_name,
              coalesce(sum(extract(epoch FROM (s.end_time - s.start_time)) / 3600) FILTER (WHERE s.status = 'Booked'), 0) AS booked_hours,
              coalesce(sum(extract(epoch FROM (s.end_time - s.start_time)) / 3600) FILTER (WHERE s.status = 'Available'), 0) AS open_hours
         FROM courts c
         JOIN grounds g ON g.ground_id = c.ground_id
         JOIN sports sp ON sp.sport_id = c.sport_id
         LEFT JOIN slots s ON s.court_id = c.court_id AND s.slot_date BETWEEN $1 AND $2
        WHERE c.court_status = 'active' ${scopeSql}
        GROUP BY c.court_id, c.court_name, g.ground_name, sp.sport_name`,
      params,
    ),
    // Each player's first-ever booking in this scope, to tell new players from returning ones.
    pool.query<{ user_id: string; first_date: string }>(
      `SELECT b.user_id, min(s.slot_date)::text AS first_date
         FROM bookings b JOIN slots s ON s.slot_id = b.slot_id JOIN courts c ON c.court_id = s.court_id JOIN grounds g ON g.ground_id = c.ground_id
        WHERE ${liveBooking('b')} AND s.slot_date <= $2 ${scopeSql}
          AND $1::date IS NOT NULL
        GROUP BY b.user_id`,
      params,
    ),
  ]);

  const status = (f: BookingFact) => webBookingStatus(f.booking_status);
  const live = facts.filter((f) => status(f) !== 'cancelled');
  const paid = (f: BookingFact) => Number(f.paid);

  const statusBreakdown = { pending: 0, confirmed: 0, completed: 0, cancelled: 0 };
  facts.forEach((f) => statusBreakdown[status(f)]++);

  const bookedHours = courtRows.reduce((t, c) => t + Number(c.booked_hours), 0);
  const openHours = courtRows.reduce((t, c) => t + Number(c.open_hours), 0);
  const players = new Set(live.map((f) => f.user_id));

  const byDate = new Map<string, BookingFact[]>();
  facts.forEach((f) => byDate.set(f.slot_date, [...(byDate.get(f.slot_date) ?? []), f]));
  const trend = Array.from({ length: days }, (_, i) => {
    const date = addDays(q.from, i);
    const list = byDate.get(date) ?? [];
    return {
      date,
      label: trendLabel(date, days),
      bookings: list.filter((f) => status(f) !== 'cancelled').length,
      cancelled: list.filter((f) => status(f) === 'cancelled').length,
      revenue: list.reduce((t, f) => t + paid(f), 0),
    };
  });

  // Peak hours across the hours this scope actually opens (10:00–21:00 when there's nothing yet).
  const startHours = live.map((f) => Number(f.start_time.slice(0, 2)));
  const lo = Math.min(10, ...startHours);
  const hi = Math.max(21, ...startHours);
  const peakHours = Array.from({ length: hi - lo + 1 }, (_, i) => {
    const hour = lo + i;
    return { hour, label: time12(`${String(hour).padStart(2, '0')}:00`), bookings: startHours.filter((h) => h === hour).length };
  });
  const peakDays = DAY_NAMES.map((day, i) => ({ day, bookings: live.filter((f) => dayIndex(f.slot_date) === i).length }));

  const courts = courtRows
    .map((c) => {
      const mine = live.filter((f) => f.court_id === c.court_id);
      const booked = Number(c.booked_hours);
      const open = Number(c.open_hours);
      return {
        courtId: c.court_id,
        name: c.court_name,
        facilityName: c.ground_name,
        sportName: c.sport_name,
        bookings: mine.length,
        revenue: mine.reduce((t, f) => t + paid(f), 0),
        utilization: pct(booked, booked + open),
        bookedHours: round1(booked),
        availableHours: round1(booked + open),
      };
    })
    .sort((a, b) => b.bookings - a.bookings || b.revenue - a.revenue || a.name.localeCompare(b.name));

  const sportMap = new Map<string, { sportId: string; name: string; bookings: number; revenue: number; share: number }>();
  live.forEach((f) => {
    const entry = sportMap.get(f.sport_name) ?? { sportId: sportSlug(f.sport_name), name: f.sport_name, bookings: 0, revenue: 0, share: 0 };
    entry.bookings++;
    entry.revenue += paid(f);
    sportMap.set(f.sport_name, entry);
  });
  const sports = [...sportMap.values()].map((s) => ({ ...s, share: pct(s.bookings, live.length) })).sort((a, b) => b.bookings - a.bookings);

  const firstDate = new Map(firsts.map((r) => [r.user_id, r.first_date]));
  let newPlayers = 0;
  players.forEach((id) => {
    if ((firstDate.get(id) ?? q.from) >= q.from) newPlayers++;
  });
  const playerMap = new Map<string, { playerId: string; name: string; bookings: number; spent: number }>();
  live.forEach((f) => {
    const entry = playerMap.get(f.user_id) ?? { playerId: f.user_id, name: f.player_name, bookings: 0, spent: 0 };
    entry.bookings++;
    entry.spent += paid(f);
    playerMap.set(f.user_id, entry);
  });
  const topPlayers = [...playerMap.values()].sort((a, b) => b.bookings - a.bookings || b.spent - a.spent).slice(0, 5);

  const maxHour = [...peakHours].sort((a, b) => b.bookings - a.bookings)[0];
  const maxDay = [...peakDays].sort((a, b) => b.bookings - a.bookings)[0];
  const top = courts[0];

  return {
    range: { from: q.from, to: q.to, days },
    kpis: {
      totalBookings: facts.length,
      revenue: facts.reduce((t, f) => t + paid(f), 0),
      utilization: pct(bookedHours, bookedHours + openHours),
      bookedHours: round1(bookedHours),
      availableHours: round1(bookedHours + openHours),
      cancellationRate: pct(statusBreakdown.cancelled, facts.length),
      activePlayers: players.size,
    },
    statusBreakdown,
    trend,
    peakHours,
    peakDays,
    courts,
    sports,
    customers: { newPlayers, returningPlayers: players.size - newPlayers, topPlayers },
    highlights: {
      ...(maxHour && maxHour.bookings > 0 ? { busiestHour: maxHour.label } : {}),
      ...(maxDay && maxDay.bookings > 0 ? { busiestDay: maxDay.day } : {}),
      ...(top && top.bookings > 0 ? { topCourt: `${top.name} (${top.facilityName})` } : {}),
      ...(sports[0] ? { topSport: sports[0].name } : {}),
    },
    ...(scope.isAdmin ? { userActivity: await userActivity(q.from, q.to, days) } : {}),
  };
}

/** Admins: sign-ups and sign-ins over the period, and who the new people are. */
async function userActivity(from: string, to: string, days: number) {
  const [{ rows: signups }, { rows: signins }, { rows: byRole }] = await Promise.all([
    pool.query<{ d: string; n: number }>(
      `WITH ${PEOPLE_CTE}
       SELECT created_at::date::text AS d, count(*)::int AS n FROM people
        WHERE created_at::date BETWEEN $1 AND $2 GROUP BY 1`,
      [from, to],
    ),
    pool.query<{ d: string; n: number; users: number }>(
      `SELECT (us.created_at AT TIME ZONE 'Asia/Karachi')::date::text AS d, count(*)::int AS n, count(DISTINCT us.user_id)::int AS users
         FROM user_sessions us JOIN users u ON u.user_id = us.user_id AND NOT coalesce(u.is_simulated, false)
        WHERE (us.created_at AT TIME ZONE 'Asia/Karachi')::date BETWEEN $1 AND $2 GROUP BY 1`,
      [from, to],
    ),
    pool.query<{ role: string; n: number }>(
      `WITH ${PEOPLE_CTE} SELECT role, count(*)::int AS n FROM people WHERE created_at::date BETWEEN $1 AND $2 GROUP BY role`,
      [from, to],
    ),
  ]);
  const { rows: active } = await pool.query<{ n: number }>(
    `SELECT count(DISTINCT us.user_id)::int AS n
       FROM user_sessions us JOIN users u ON u.user_id = us.user_id AND NOT coalesce(u.is_simulated, false)
      WHERE (coalesce(us.last_used_at, us.created_at) AT TIME ZONE 'Asia/Karachi')::date BETWEEN $1 AND $2
         OR (us.created_at AT TIME ZONE 'Asia/Karachi')::date BETWEEN $1 AND $2`,
    [from, to],
  );
  const s = new Map(signups.map((r) => [r.d, r.n]));
  const i = new Map(signins.map((r) => [r.d, r.n]));
  const roles = { player: 0, team_captain: 0, ground_owner: 0, facility_staff: 0, admin: 0 } as Record<string, number>;
  byRole.forEach((r) => (roles[r.role] = r.n));
  return {
    newUsers: signups.reduce((t, r) => t + r.n, 0),
    activeUsers: active[0]!.n,
    signIns: signins.reduce((t, r) => t + r.n, 0),
    newUsersByRole: roles,
    trend: Array.from({ length: days }, (_, k) => {
      const date = addDays(from, k);
      return { date, label: trendLabel(date, days), signups: s.get(date) ?? 0, signIns: i.get(date) ?? 0 };
    }),
  };
}

export const analyticsRouter = Router();
analyticsRouter.use(requireAuth, requireRole('ground_owner', 'admin'));

analyticsRouter.get('/', async (req, res) => {
  res.json(await buildReport(scopeOf(req), reportQuery.parse(req.query)));
});
