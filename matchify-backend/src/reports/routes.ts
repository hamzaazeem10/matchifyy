import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, requireRole } from '../auth/middleware.js';
import { reference, settleDueBookings, webBookingStatus } from '../bookings/view.js';
import { pool } from '../db.js';
import { badRequest, forbidden } from '../errors.js';
import { PEOPLE_CTE } from '../admin/users.js';
import { buildReport, daysBetween, filtersFor, MAX_RANGE_DAYS, reportQuery, scopeOf, type ReportQuery, type Scope } from './analytics.js';
import { sendReport, type Report } from './render.js';
import { liveBooking } from '../bookings/eligibility.js';
import { receivedSql } from '../payments/received.js';

/*
 * GET /reports/:type?from&to[&ground_id&sport_id&court_id]&format=json|csv|pdf
 *   bookings     every booking whose session is in the period
 *   revenue      money collected, refunded and still to collect, by day, facility and payment method
 *   tournaments  tournaments running in the period, with teams, games and champion
 *   users        (admins) every account with its activity in the period
 *   analytics    the Analytics page as a document
 * Owners get their own facilities; admins the whole platform. JSON is for the on-screen preview (rows capped).
 */
export const reportsRouter = Router();
reportsRouter.use(requireAuth, requireRole('ground_owner', 'admin'));

export const REPORT_TYPES = ['bookings', 'revenue', 'tournaments', 'users', 'analytics'] as const;
type ReportType = (typeof REPORT_TYPES)[number];
const JSON_ROW_LIMIT = 200;

const formatQuery = z.object({ format: z.enum(['json', 'csv', 'pdf']).optional() });

const pkTime = () =>
  new Date().toLocaleString('en-GB', { timeZone: 'Asia/Karachi', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });
const longDate = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const period = (q: ReportQuery) => (q.from === q.to ? longDate(q.from) : `${longDate(q.from)} – ${longDate(q.to)}`);
const money = (n: number) => `PKR ${Math.round(n).toLocaleString('en-US')}`;
const pct = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 1000) / 10}%` : '0%');

async function scopeLabel(scope: Scope, q: ReportQuery): Promise<string> {
  if (q.ground_id && q.ground_id !== 'all' && /^\d+$/.test(q.ground_id)) {
    const { rows } = await pool.query<{ ground_name: string }>('SELECT ground_name FROM grounds WHERE ground_id = $1', [q.ground_id]);
    if (rows[0]) return rows[0].ground_name;
  }
  return scope.isAdmin ? 'All facilities' : 'All your facilities';
}

function base(title: string, subtitle: string): Report {
  return { title, subtitle, generatedAt: pkTime(), summary: [], sections: [] };
}

// ------------------------------------------------------------------ bookings
async function bookingsReport(scope: Scope, q: ReportQuery): Promise<Report> {
  await settleDueBookings();
  const params: unknown[] = [q.from, q.to];
  const where = await filtersFor(scope, q, params);
  const { rows } = await pool.query<{
    booking_id: string; slot_date: string; start_time: string; end_time: string; ground_name: string; court_name: string; sport_name: string;
    player: string; phone: string | null; booking_status: string; payment_method: string | null; payment_status: string | null; amount: string; booked_at: string;
    attendance: string | null;
  }>(
    `SELECT b.booking_id, s.slot_date::text AS slot_date, to_char(s.start_time, 'HH24:MI') AS start_time, to_char(s.end_time, 'HH24:MI') AS end_time,
            g.ground_name, c.court_name, sp.sport_name, concat_ws(' ', u.first_name, u.last_name) AS player, u.phone, b.booking_status,
            p.payment_method, p.payment_status, b.amount,
            to_char((b.booked_at AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Karachi', 'YYYY-MM-DD HH24:MI') AS booked_at,
            ba.status AS attendance
       FROM bookings b
       JOIN slots s ON s.slot_id = b.slot_id JOIN courts c ON c.court_id = s.court_id JOIN grounds g ON g.ground_id = c.ground_id
       JOIN sports sp ON sp.sport_id = c.sport_id JOIN users u ON u.user_id = b.user_id
       LEFT JOIN LATERAL (SELECT * FROM payments p WHERE p.booking_id = b.booking_id ORDER BY p.payment_id DESC LIMIT 1) p ON true
       LEFT JOIN booking_attendance ba ON ba.booking_id = b.booking_id
      WHERE s.slot_date BETWEEN $1 AND $2 ${where.length ? `AND ${where.join(' AND ')}` : ''}
      ORDER BY s.slot_date, s.start_time, g.ground_name, c.court_name`,
    params,
  );
  const r = base('Booking report', `${await scopeLabel(scope, q)} · ${period(q)}`);
  const status = (s: string) => webBookingStatus(s);
  const counts = { pending: 0, confirmed: 0, completed: 0, cancelled: 0 };
  rows.forEach((b) => counts[status(b.booking_status)]++);
  const paid = rows.filter((b) => b.payment_status === 'Paid').reduce((t, b) => t + Number(b.amount), 0);
  const noShows = rows.filter((b) => b.attendance === 'Absent').length;
  r.summary = [
    { label: 'Bookings', value: String(rows.length) },
    { label: 'Completed', value: String(counts.completed) },
    { label: 'Upcoming', value: String(counts.pending + counts.confirmed) },
    { label: 'Cancelled', value: `${counts.cancelled} (${pct(counts.cancelled, rows.length)})` },
    { label: 'Paid', value: money(paid) },
    { label: 'No-shows', value: String(noShows) },
  ];
  r.sections.push({
    title: 'Bookings',
    columns: [
      { key: 'reference', label: 'Reference', width: 0.9 },
      { key: 'date', label: 'Date', width: 1 },
      { key: 'time', label: 'Time', width: 1.05 },
      ...(scope.isAdmin || !q.ground_id || q.ground_id === 'all' ? [{ key: 'facility', label: 'Facility', width: 1.4 }] : []),
      { key: 'court', label: 'Court', width: 0.9 },
      { key: 'sport', label: 'Sport', width: 0.8 },
      { key: 'player', label: 'Player', width: 1.4 },
      { key: 'phone', label: 'Phone', width: 1, csvOnly: true },
      { key: 'status', label: 'Status', width: 0.95 },
      { key: 'attendance', label: 'Attendance', width: 0.9 },
      { key: 'method', label: 'Payment', width: 0.9 },
      { key: 'paymentStatus', label: 'Payment status', width: 1 },
      { key: 'amount', label: 'Amount', align: 'right', kind: 'money', width: 1 },
      { key: 'bookedAt', label: 'Booked at', width: 1.1, csvOnly: true },
    ],
    rows: rows.map((b) => ({
      reference: reference(b.booking_id),
      date: b.slot_date,
      time: `${b.start_time}–${b.end_time}`,
      facility: b.ground_name,
      court: b.court_name,
      sport: b.sport_name,
      player: b.player,
      phone: b.phone,
      status: status(b.booking_status),
      attendance: b.attendance === 'Present' ? 'present' : b.attendance === 'Absent' ? 'no-show' : '',
      method: b.payment_method,
      paymentStatus: b.payment_status?.toLowerCase() ?? '',
      amount: Number(b.amount),
      bookedAt: b.booked_at,
    })),
  });
  return r;
}

// ------------------------------------------------------------------ revenue
async function revenueReport(scope: Scope, q: ReportQuery): Promise<Report> {
  await settleDueBookings();
  const params: unknown[] = [q.from, q.to];
  const where = await filtersFor(scope, q, params);
  const { rows } = await pool.query<{ slot_date: string; ground_name: string; method: string; status: string; amount: string; refunded: string; live: boolean }>(
    `SELECT s.slot_date::text AS slot_date, g.ground_name, p.payment_method AS method, p.payment_status AS status, ${receivedSql()} AS amount,
            coalesce(p.refunded_amount, p.amount) AS refunded,
            ${liveBooking('b')} AS live
       FROM payments p
       JOIN bookings b ON b.booking_id = p.booking_id JOIN slots s ON s.slot_id = b.slot_id
       JOIN courts c ON c.court_id = s.court_id JOIN grounds g ON g.ground_id = c.ground_id
      WHERE s.slot_date BETWEEN $1 AND $2 AND p.payment_status IN ('Paid', 'Refunded', 'Pending') ${where.length ? `AND ${where.join(' AND ')}` : ''}`,
    params,
  );
  type Agg = { collected: number; refunded: number; outstanding: number; payments: number };
  const blank = (): Agg => ({ collected: 0, refunded: 0, outstanding: 0, payments: 0 });
  const add = (a: Agg, p: (typeof rows)[number]) => {
    const amt = Number(p.amount);
    if (p.status === 'Paid') {
      a.collected += amt;
      a.payments++;
    } else if (p.status === 'Refunded') {
      // A late cancellation refunds only part; the venue keeps the rest, which counts as collected.
      const back = Math.min(amt, Number(p.refunded));
      a.refunded += back;
      a.collected += amt - back;
    }
    else if (p.live) a.outstanding += amt;
  };
  const total = blank();
  const byDay = new Map<string, Agg>();
  const byFacility = new Map<string, Agg>();
  const byMethod = new Map<string, Agg>();
  rows.forEach((p) => {
    add(total, p);
    for (const [map, key] of [[byDay, p.slot_date], [byFacility, p.ground_name], [byMethod, p.method]] as const) {
      if (!map.has(key)) map.set(key, blank());
      add(map.get(key)!, p);
    }
  });

  const r = base('Revenue report', `${await scopeLabel(scope, q)} · ${period(q)} · by session date`);
  r.summary = [
    { label: 'Collected', value: money(total.collected) },
    { label: 'Refunded', value: money(total.refunded) },
    { label: 'Still to collect', value: money(total.outstanding) },
    { label: 'Paid bookings', value: String(total.payments) },
  ];
  const cols = (first: { key: string; label: string; width?: number }) => [
    first,
    { key: 'payments', label: 'Paid bookings', align: 'right' as const, kind: 'number' as const },
    { key: 'collected', label: 'Collected', align: 'right' as const, kind: 'money' as const },
    { key: 'refunded', label: 'Refunded', align: 'right' as const, kind: 'money' as const },
    { key: 'outstanding', label: 'Still to collect', align: 'right' as const, kind: 'money' as const },
  ];
  const days = daysBetween(q.from, q.to) + 1;
  r.sections.push({
    title: 'By day',
    columns: cols({ key: 'date', label: 'Date' }),
    rows: Array.from({ length: days }, (_, i) => {
      const date = new Date(Date.parse(`${q.from}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10);
      return { date, ...(byDay.get(date) ?? blank()) };
    }).filter((row) => days <= 31 || row.payments > 0 || row.refunded > 0 || row.outstanding > 0),
    ...(days > 31 ? { note: 'Days with no payments are left out.' } : {}),
  });
  if (byFacility.size > 1 || scope.isAdmin) {
    r.sections.push({
      title: 'By facility',
      columns: cols({ key: 'facility', label: 'Facility', width: 2 }),
      rows: [...byFacility.entries()].map(([facility, a]) => ({ facility, ...a })).sort((a, b) => b.collected - a.collected),
    });
  }
  r.sections.push({
    title: 'By payment method',
    columns: cols({ key: 'method', label: 'Method', width: 1.5 }),
    rows: [...byMethod.entries()].map(([method, a]) => ({ method, ...a })).sort((a, b) => b.collected - a.collected),
  });
  return r;
}

// ------------------------------------------------------------------ tournaments
async function tournamentsReport(scope: Scope, q: ReportQuery): Promise<Report> {
  const params: unknown[] = [q.from, q.to];
  const where = await filtersFor(scope, { ground_id: q.ground_id, sport_id: q.sport_id }, params);
  const { rows } = await pool.query<{
    tournament_name: string; ground_name: string; sport_name: string; tournament_format: string | null; tournament_status: string;
    start: string; end: string; max_teams: number; teams: number; played: number; scheduled: number; goals: number; champion: string | null;
  }>(
    `SELECT tr.tournament_name, g.ground_name, sp.sport_name, tr.tournament_format, tr.tournament_status,
            tr.tournament_start::text AS start, tr.tournament_end::text AS "end", tr.max_teams,
            (SELECT count(*)::int FROM tournament_teams tt WHERE tt.tournament_id = tr.tournament_id AND tt.registration_status = 'Approved') AS teams,
            (SELECT count(*)::int FROM tournament_matches tm WHERE tm.tournament_id = tr.tournament_id AND tm.match_status = 'Completed' AND NOT coalesce(tm.is_bye, false)) AS played,
            (SELECT count(*)::int FROM tournament_matches tm WHERE tm.tournament_id = tr.tournament_id AND NOT coalesce(tm.is_bye, false)) AS scheduled,
            (SELECT coalesce(sum(coalesce(tm.team1_score, 0) + coalesce(tm.team2_score, 0)), 0)::int FROM tournament_matches tm
              WHERE tm.tournament_id = tr.tournament_id AND tm.match_status = 'Completed') AS goals,
            (SELECT t.team_name FROM teams t WHERE t.team_id = tr.champion_team_id) AS champion
       FROM tournaments tr
       JOIN grounds g ON g.ground_id = tr.ground_id
       JOIN sports sp ON sp.sport_id = tr.sport_id
      WHERE tr.tournament_start <= $2 AND coalesce(tr.tournament_end, tr.tournament_start) >= $1 AND tr.tournament_status <> 'Draft'
        ${where.length ? `AND ${where.map((w) => w.replace(/c\.sport_id/g, 'tr.sport_id')).join(' AND ')}` : ''}
      ORDER BY tr.tournament_start, tr.tournament_name`,
    params,
  );
  const r = base('Tournament statistics', `${await scopeLabel(scope, q)} · ${period(q)}`);
  const by = (s: string) => rows.filter((t) => t.tournament_status === s).length;
  const played = rows.reduce((t, x) => t + x.played, 0);
  r.summary = [
    { label: 'Tournaments', value: String(rows.length) },
    { label: 'Completed', value: String(by('Completed')) },
    { label: 'Running or open', value: String(by('Ongoing') + by('Open')) },
    { label: 'Cancelled', value: String(by('Cancelled')) },
    { label: 'Teams taking part', value: String(rows.reduce((t, x) => t + x.teams, 0)) },
    { label: 'Games played', value: String(played) },
    { label: 'Average score per game', value: played > 0 ? (rows.reduce((t, x) => t + x.goals, 0) / played).toFixed(1) : '0' },
  ];
  const statusLabel = (s: string) => ({ Open: 'registration', Ongoing: 'in progress', Completed: 'completed', Cancelled: 'cancelled' })[s] ?? s.toLowerCase();
  r.sections.push({
    title: 'Tournaments',
    columns: [
      { key: 'name', label: 'Tournament', width: 1.6 },
      { key: 'facility', label: 'Facility', width: 1.4 },
      { key: 'sport', label: 'Sport', width: 0.8 },
      { key: 'format', label: 'Format', width: 0.8 },
      { key: 'status', label: 'Status', width: 0.9 },
      { key: 'dates', label: 'Dates', width: 1.4 },
      { key: 'teams', label: 'Teams', align: 'right', kind: 'number', width: 0.6 },
      { key: 'games', label: 'Games played', align: 'right', width: 0.9 },
      { key: 'champion', label: 'Champion', width: 1.2 },
    ],
    rows: rows.map((t) => ({
      name: t.tournament_name,
      facility: t.ground_name,
      sport: t.sport_name,
      format: (t.tournament_format ?? 'knockout').toLowerCase().includes('league') ? 'league' : 'knockout',
      status: statusLabel(t.tournament_status),
      dates: t.start === t.end || !t.end ? t.start : `${t.start} to ${t.end}`,
      teams: t.teams,
      games: `${t.played} of ${t.scheduled}`,
      champion: t.champion,
    })),
  });
  return r;
}

// ------------------------------------------------------------------ users (admins)
async function usersReport(q: ReportQuery): Promise<Report> {
  const { rows } = await pool.query<{
    first_name: string; last_name: string | null; email: string; phone: string | null; role: string; status: string; joined: string;
    last_active: string | null; bookings: number; matches: number; reliability: string | null; is_new: boolean; active: boolean;
  }>(
    `WITH ${PEOPLE_CTE}
     SELECT p.first_name, p.last_name, p.email, p.phone, p.role, p.status, p.created_at::date::text AS joined,
            (SELECT to_char(max(coalesce(us.last_used_at, us.created_at)) AT TIME ZONE 'Asia/Karachi', 'YYYY-MM-DD') FROM user_sessions us WHERE us.user_id = p.user_id) AS last_active,
            (SELECT count(*)::int FROM bookings b JOIN slots s ON s.slot_id = b.slot_id
              WHERE b.user_id = p.user_id AND s.slot_date BETWEEN $1 AND $2 AND ${liveBooking('b')}) AS bookings,
            (SELECT count(*)::int FROM match_players mp JOIN matches m ON m.match_id = mp.match_id JOIN bookings b ON b.booking_id = m.booking_id
               JOIN slots s ON s.slot_id = b.slot_id
              WHERE mp.user_id = p.user_id AND mp.player_status = 'Active' AND m.match_status <> 'Cancelled' AND s.slot_date BETWEEN $1 AND $2) AS matches,
            p.reliability_score AS reliability,
            p.created_at::date BETWEEN $1 AND $2 AS is_new,
            EXISTS (SELECT 1 FROM user_sessions us WHERE us.user_id = p.user_id
                     AND (coalesce(us.last_used_at, us.created_at) AT TIME ZONE 'Asia/Karachi')::date BETWEEN $1 AND $2) AS active
       FROM people p
      WHERE p.created_at::date <= $2
      ORDER BY p.created_at DESC, p.user_id DESC`,
    [q.from, q.to],
  );
  const r = base('User activity report', `All users · ${period(q)}`);
  const roleLabel: Record<string, string> = { player: 'Player', team_captain: 'Team captain', ground_owner: 'Facility owner', facility_staff: 'Facility staff', admin: 'Admin' };
  r.summary = [
    { label: 'Accounts', value: String(rows.length) },
    { label: 'New in period', value: String(rows.filter((u) => u.is_new).length) },
    { label: 'Signed in during period', value: String(rows.filter((u) => u.active).length) },
    { label: 'Booked during period', value: String(rows.filter((u) => u.bookings > 0).length) },
    { label: 'Suspended', value: String(rows.filter((u) => u.status === 'suspended').length) },
  ];
  r.sections.push({
    title: 'Users',
    columns: [
      { key: 'name', label: 'Name', width: 1.3 },
      { key: 'email', label: 'Email', width: 1.8 },
      { key: 'phone', label: 'Phone', width: 1 },
      { key: 'role', label: 'Role', width: 1 },
      { key: 'status', label: 'Status', width: 0.8 },
      { key: 'joined', label: 'Joined', width: 0.9 },
      { key: 'lastActive', label: 'Last active', width: 0.9 },
      { key: 'bookings', label: 'Bookings', align: 'right', kind: 'number', width: 0.7 },
      { key: 'matches', label: 'Matches', align: 'right', kind: 'number', width: 0.7 },
      { key: 'reliability', label: 'Reliability', align: 'right', kind: 'number', width: 0.7 },
    ],
    rows: rows.map((u) => ({
      name: [u.first_name, u.last_name].filter(Boolean).join(' '),
      email: u.email,
      phone: u.phone,
      role: roleLabel[u.role] ?? u.role,
      status: u.status,
      joined: u.joined,
      lastActive: u.last_active,
      bookings: u.bookings,
      matches: u.matches,
      reliability: (u.role === 'player' || u.role === 'team_captain') && u.reliability !== null ? Math.round(Number(u.reliability)) : null,
    })),
  });
  return r;
}

// ------------------------------------------------------------------ analytics as a document
async function analyticsReport(scope: Scope, q: ReportQuery): Promise<Report> {
  const a = await buildReport(scope, q);
  const r = base('Analytics report', `${await scopeLabel(scope, q)} · ${period(q)}`);
  r.summary = [
    { label: 'Bookings', value: String(a.kpis.totalBookings) },
    { label: 'Revenue', value: money(a.kpis.revenue) },
    { label: 'Utilisation', value: `${a.kpis.utilization}%` },
    { label: 'Cancellation rate', value: `${a.kpis.cancellationRate}%` },
    { label: 'Active players', value: String(a.kpis.activePlayers) },
    { label: 'Booked hours', value: `${a.kpis.bookedHours} of ${a.kpis.availableHours}` },
    ...(a.highlights.busiestDay ? [{ label: 'Busiest day', value: a.highlights.busiestDay }] : []),
    ...(a.highlights.busiestHour ? [{ label: 'Busiest hour', value: a.highlights.busiestHour }] : []),
  ];
  r.sections.push({
    title: 'Courts',
    columns: [
      { key: 'name', label: 'Court', width: 1.2 },
      { key: 'facilityName', label: 'Facility', width: 1.6 },
      { key: 'sportName', label: 'Sport' },
      { key: 'bookings', label: 'Bookings', align: 'right', kind: 'number' },
      { key: 'revenue', label: 'Revenue', align: 'right', kind: 'money' },
      { key: 'utilization', label: 'Utilisation', align: 'right', kind: 'percent' },
      { key: 'bookedHours', label: 'Booked hours', align: 'right', kind: 'number' },
    ],
    rows: a.courts,
  });
  r.sections.push({
    title: 'Sports',
    columns: [
      { key: 'name', label: 'Sport', width: 1.5 },
      { key: 'bookings', label: 'Bookings', align: 'right', kind: 'number' },
      { key: 'revenue', label: 'Revenue', align: 'right', kind: 'money' },
      { key: 'share', label: 'Share of bookings', align: 'right', kind: 'percent' },
    ],
    rows: a.sports,
  });
  r.sections.push({
    title: 'Peak days',
    columns: [
      { key: 'day', label: 'Day' },
      { key: 'bookings', label: 'Bookings', align: 'right', kind: 'number' },
    ],
    rows: a.peakDays,
  });
  r.sections.push({
    title: 'Peak hours (session start)',
    columns: [
      { key: 'label', label: 'Hour' },
      { key: 'bookings', label: 'Bookings', align: 'right', kind: 'number' },
    ],
    rows: a.peakHours,
  });
  r.sections.push({
    title: 'Top players',
    columns: [
      { key: 'name', label: 'Player', width: 2 },
      { key: 'bookings', label: 'Bookings', align: 'right', kind: 'number' },
      { key: 'spent', label: 'Paid', align: 'right', kind: 'money' },
    ],
    rows: a.customers.topPlayers,
  });
  if (a.userActivity) {
    const u = a.userActivity;
    r.summary.push({ label: 'New users', value: String(u.newUsers) }, { label: 'Users active', value: String(u.activeUsers) });
    r.sections.push({
      title: 'User activity by day',
      columns: [
        { key: 'date', label: 'Date' },
        { key: 'signups', label: 'Sign-ups', align: 'right', kind: 'number' },
        { key: 'signIns', label: 'Sign-ins', align: 'right', kind: 'number' },
      ],
      rows: u.trend,
    });
  }
  return r;
}

reportsRouter.get('/:type', async (req, res) => {
  const scope = scopeOf(req);
  const type = String(req.params.type) as ReportType;
  if (!REPORT_TYPES.includes(type)) throw badRequest('Choose a report from the list.');
  if (type === 'users' && !scope.isAdmin) throw forbidden('Only admins can download the user activity report.');
  const q = reportQuery.parse(req.query);
  if (daysBetween(q.from, q.to) + 1 > MAX_RANGE_DAYS) throw badRequest(`Choose a range of ${MAX_RANGE_DAYS} days or fewer.`);
  const format = formatQuery.parse(req.query).format ?? 'json';

  const report =
    type === 'bookings' ? await bookingsReport(scope, q)
    : type === 'revenue' ? await revenueReport(scope, q)
    : type === 'tournaments' ? await tournamentsReport(scope, q)
    : type === 'users' ? await usersReport(q)
    : await analyticsReport(scope, q);

  if (format === 'json') {
    report.sections = report.sections.map((s) =>
      s.rows.length > JSON_ROW_LIMIT ? { ...s, rows: s.rows.slice(0, JSON_ROW_LIMIT), note: `Showing ${JSON_ROW_LIMIT} of ${s.rows.length} rows. Download the file for all of them.` } : s,
    );
  }
  sendReport(res, report, format, `matchify-${type}-${q.from}-to-${q.to}`);
});
