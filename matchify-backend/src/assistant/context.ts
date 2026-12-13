import type { Queryable } from '../db.js';
import { reliabilityOf } from '../people/reliability.js';
import { myBookings, myPayments } from './retrieval.js';
import { isNoShow } from '../ai/behaviour.js';
import { receivedSql } from '../payments/received.js';

/*
 * The signed-in user's own data, for scripted answers and as facts for the language model. Every query is keyed by
 * the user id from the session (never by an id typed in a message), and owners and staff only see facilities they
 * manage (manages_ground). The model gets these facts as text: it can't run queries itself.
 */

export type Role = 'player' | 'team_captain' | 'ground_owner' | 'facility_staff' | 'admin';
export const isOwnerSide = (r: Role | 'guest') => r === 'ground_owner' || r === 'facility_staff';

export interface UpcomingBooking {
  booking_id: string;
  ground_name: string;
  court_name: string;
  d: string;
  st: string;
  booking_status: string;
  payment_status: string | null;
  ground_id: string;
  free_hours: number;
}

export async function upcomingBookings(db: Queryable, userId: string, limit = 3): Promise<UpcomingBooking[]> {
  const { rows } = await db.query<UpcomingBooking>(
    `SELECT b.booking_id, g.ground_name, ct.court_name, to_char(s.slot_date, 'Dy DD Mon') AS d, to_char(s.start_time, 'HH12:MI AM') AS st, b.booking_status,
            (SELECT p.payment_status FROM payments p WHERE p.booking_id = b.booking_id ORDER BY p.payment_id DESC LIMIT 1) AS payment_status,
            g.ground_id, coalesce(obs.free_cancellation_hours, 24) AS free_hours
       FROM bookings b JOIN slots s ON s.slot_id = b.slot_id JOIN courts ct ON ct.court_id = s.court_id JOIN grounds g ON g.ground_id = ct.ground_id
       LEFT JOIN owner_booking_settings obs ON obs.owner_id = g.owner_id
      WHERE b.user_id = $1 AND b.booking_status IN ('Pending', 'Confirmed') AND (s.slot_date + s.start_time) > app_now()
      ORDER BY s.slot_date, s.start_time LIMIT $2`,
    [userId, limit],
  );
  return rows;
}

export interface EndedBooking {
  booking_id: string;
  ground_name: string;
  d: string;
  st: string;
  booking_status: string;
  cancelled_by: string | null;
  cancellation_reason: string | null;
  payment_status: string;
}

/** Bookings cancelled, declined or expired in the last 30 days, newest first (a specific one when an id is given). */
export async function endedBookings(db: Queryable, userId: string, bookingId?: string, limit = 3): Promise<EndedBooking[]> {
  const { rows } = await db.query<EndedBooking>(
    `SELECT b.booking_id, g.ground_name, to_char(s.slot_date, 'Dy DD Mon') AS d, to_char(s.start_time, 'HH12:MI AM') AS st,
            b.booking_status, b.cancelled_by, b.cancellation_reason, b.payment_status
       FROM bookings b JOIN slots s ON s.slot_id = b.slot_id JOIN courts ct ON ct.court_id = s.court_id JOIN grounds g ON g.ground_id = ct.ground_id
      WHERE b.user_id = $1 AND b.booking_status IN ('Cancelled', 'Rejected')
        AND ($2::bigint IS NULL OR b.booking_id = $2::bigint)
        AND ($2::bigint IS NOT NULL OR coalesce(b.cancelled_at, b.booked_at) > (now() AT TIME ZONE 'UTC') - interval '30 days')
      ORDER BY coalesce(b.cancelled_at, b.booked_at) DESC LIMIT $3`,
    [userId, bookingId ?? null, limit],
  );
  return rows;
}

export interface PaymentSummary {
  pending: number;
  pending_amount: number;
  refunded_30d: number;
  recent: { amount: number; method: string; status: string; d: string; ground_name: string }[];
}

export async function paymentSummary(db: Queryable, userId: string): Promise<PaymentSummary> {
  const [{ rows: totals }, { rows: recent }] = await Promise.all([
    db.query<{ pending: number; pending_amount: number; refunded_30d: number }>(
      `SELECT count(*) FILTER (WHERE p.payment_status = 'Pending')::int AS pending,
              coalesce(sum(p.amount) FILTER (WHERE p.payment_status = 'Pending'), 0)::float AS pending_amount,
              count(*) FILTER (WHERE p.payment_status = 'Refunded' AND p.updated_at > (now() AT TIME ZONE 'UTC') - interval '30 days')::int AS refunded_30d
         FROM payments p WHERE p.user_id = $1`,
      [userId],
    ),
    db.query<{ amount: number; method: string; status: string; d: string; ground_name: string }>(
      `SELECT p.amount::float AS amount, p.payment_method AS method, p.payment_status AS status, to_char(p.created_at, 'DD Mon') AS d, g.ground_name
         FROM payments p JOIN bookings b ON b.booking_id = p.booking_id JOIN slots s ON s.slot_id = b.slot_id
         JOIN courts ct ON ct.court_id = s.court_id JOIN grounds g ON g.ground_id = ct.ground_id
        WHERE p.user_id = $1 ORDER BY p.payment_id DESC LIMIT 3`,
      [userId],
    ),
  ]);
  return { ...totals[0]!, recent };
}

export async function walletBalance(db: Queryable, userId: string): Promise<number> {
  const { rows } = await db.query<{ balance: number }>('SELECT coalesce(wallet_balance, 0)::float AS balance FROM users WHERE user_id = $1', [userId]);
  return rows[0]?.balance ?? 0;
}

export async function pendingInvitations(db: Queryable, userId: string): Promise<{ title: string; d: string; st: string; ground_name: string }[]> {
  const { rows } = await db.query<{ title: string; d: string; st: string; ground_name: string }>(
    `SELECT m.title, to_char(s.slot_date, 'Dy DD Mon') AS d, to_char(s.start_time, 'HH12:MI AM') AS st, g.ground_name
       FROM match_invitations mi JOIN matches m ON m.match_id = mi.match_id JOIN bookings b ON b.booking_id = m.booking_id
       JOIN slots s ON s.slot_id = b.slot_id JOIN courts ct ON ct.court_id = s.court_id JOIN grounds g ON g.ground_id = ct.ground_id
      WHERE mi.user_id = $1 AND mi.status = 'pending' AND (s.slot_date + s.start_time) > app_now()
      ORDER BY s.slot_date, s.start_time LIMIT 5`,
    [userId],
  );
  return rows;
}

export async function ownerToday(db: Queryable, userId: string): Promise<{ pending: number; today: number }> {
  const { rows } = await db.query<{ pending: number; today: number }>(
    `SELECT count(*) FILTER (WHERE b.booking_status = 'Pending' AND s.slot_date >= app_now()::date)::int AS pending,
            count(*) FILTER (WHERE b.booking_status IN ('Pending', 'Confirmed') AND s.slot_date = app_now()::date)::int AS today
       FROM bookings b JOIN slots s ON s.slot_id = b.slot_id JOIN courts ct ON ct.court_id = s.court_id
      WHERE manages_ground(ct.ground_id, $1)`,
    [userId],
  );
  return rows[0]!;
}

/** Last 30 days at the facilities this owner (or staff member) manages. */
export async function ownerMonth(db: Queryable, userId: string): Promise<{ bookings: number; completed: number; no_shows: number; cancelled: number; revenue: number }> {
  const { rows } = await db.query<{ bookings: number; completed: number; no_shows: number; cancelled: number; revenue: number }>(
    `WITH mine AS (
       SELECT b.booking_id, b.booking_status
         FROM bookings b JOIN slots s ON s.slot_id = b.slot_id JOIN courts ct ON ct.court_id = s.court_id
        WHERE manages_ground(ct.ground_id, $1) AND s.slot_date BETWEEN app_now()::date - 30 AND app_now()::date
     )
     SELECT count(*)::int AS bookings,
            count(*) FILTER (WHERE booking_status = 'Completed')::int AS completed,
            count(*) FILTER (WHERE ${isNoShow('mine')})::int AS no_shows, -- marked Absent by the venue
            count(*) FILTER (WHERE booking_status IN ('Cancelled', 'Rejected'))::int AS cancelled,
            coalesce((SELECT sum(payment_kept(p.payment_status, ${receivedSql()}, p.refunded_amount)) FROM payments p JOIN mine m ON m.booking_id = p.booking_id), 0)::float AS revenue
       FROM mine`,
    [userId],
  );
  return rows[0]!;
}

export async function openTickets(db: Queryable, userId: string): Promise<{ ticket_id: string; status: string; subject: string }[]> {
  const { rows } = await db.query<{ ticket_id: string; status: string; subject: string }>(
    `SELECT ticket_id, status, subject FROM support_tickets WHERE user_id = $1 AND status IN ('open', 'in_progress') ORDER BY ticket_id DESC LIMIT 3`,
    [userId],
  );
  return rows;
}

const pkr = (n: number) => `PKR ${Math.round(n).toLocaleString('en-US')}`;

/** Facts the language model may use: only this user's own data, as plain sentences. */
export async function userFacts(db: Queryable, userId: string, role: Role): Promise<string[]> {
  const safe = <T>(p: Promise<T>, fallback: T) => p.catch(() => fallback);
  const facts: string[] = [`Role: ${role.replace('_', ' ')}.`];
  const tickets = await safe(openTickets(db, userId), []);
  if (tickets.length) facts.push(`Open support tickets: ${tickets.map((t) => `#${t.ticket_id} (${t.status.replace('_', ' ')}): ${t.subject}`).join('; ')}.`);

  if (isOwnerSide(role)) {
    const [today, month] = await Promise.all([safe(ownerToday(db, userId), null), role === 'ground_owner' ? safe(ownerMonth(db, userId), null) : null]);
    if (today) facts.push(`At their facilities: ${today.today} bookings today, ${today.pending} waiting for confirmation.`);
    if (month) facts.push(`Last 30 days at their facilities: ${month.bookings} bookings, ${month.completed} completed, ${month.no_shows} no-shows, ${month.cancelled} cancelled or declined, ${pkr(month.revenue)} paid.`);
    return facts;
  }
  if (role === 'admin') return facts;

  // Bookings and payments through the same lookups as the live answers (settled first, the user's own only).
  const [upcoming, ended, payments, balance, invites, rel] = await Promise.all([
    safe(myBookings(db, userId, { scope: 'upcoming', limit: 5 }), null),
    safe(endedBookings(db, userId), []),
    safe(myPayments(db, userId, { limit: 25 }), null),
    safe(walletBalance(db, userId), null),
    safe(pendingInvitations(db, userId), []),
    safe(reliabilityOf([userId], db), {} as Awaited<ReturnType<typeof reliabilityOf>>),
  ]);
  if (upcoming) {
    facts.push(upcoming.bookings.length ? `Upcoming bookings: ${upcoming.bookings.map((b) => `${b.reference} ${b.ground}, ${b.court} (${b.sport}) ${b.date} ${b.startTime} (${b.status}, ${pkr(b.amount)}, payment ${b.payment.status} by ${b.payment.method})`).join('; ')}.` : 'No upcoming bookings.');
  }
  if (ended.length) facts.push(`Recently cancelled or declined: ${ended.map((b) => `#${b.booking_id} ${b.ground_name} ${b.d} — ${b.booking_status} by ${b.cancelled_by ?? 'unknown'}${b.cancellation_reason ? `: "${b.cancellation_reason}"` : ''}`).join('; ')}.`);
  if (payments) {
    const pending = payments.payments.filter((p) => p.status === 'pending');
    facts.push(`Payments: ${pending.length} pending (${pkr(pending.reduce((s, p) => s + p.amount, 0))}).${payments.payments.length ? ` Latest: ${payments.payments.slice(0, 3).map((p) => `${p.bookingReference} ${pkr(p.amount)} ${p.method} ${p.status}`).join('; ')}.` : ''}`);
  }
  if (balance !== null) facts.push(`Wallet balance: ${pkr(balance)} (simulated money: this version of Matchify moves no real money).`);
  facts.push(invites.length ? `Pending match invitations: ${invites.map((i) => `${i.title} at ${i.ground_name}, ${i.d} ${i.st}`).join('; ')}.` : 'No pending match invitations.');
  const r = rel[userId];
  if (r) facts.push(`Reliability score ${r.score}/100 (attended ${r.attended}, no-shows ${r.noShows}).`);
  return facts;
}
