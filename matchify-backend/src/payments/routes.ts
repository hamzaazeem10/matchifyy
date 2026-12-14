import { Router, type Request } from 'express';
import { z } from 'zod';
import { authOf, requireAuth, requireRole } from '../auth/middleware.js';
import { pool, withTransaction } from '../db.js';
import { conflict, notFound } from '../errors.js';
import { parseId } from '../venues/access.js';
import { describe, notify, pkr } from '../bookings/actions.js';
import { receivedSql } from './received.js';
import {
  BOOKING_COLUMNS,
  BOOKING_FROM,
  bookingIdFromReference,
  loadBooking,
  methodToDb,
  paymentStatusToDb,
  reference,
  settleDueBookings,
  toBooking,
  type BookingRow,
  type WebPaymentMethod,
  type WebPaymentStatus,
} from '../bookings/view.js';

/**
 * Payments as owners see them: one per booking (its newest live payment), with the booking's context.
 * Revenue is attributed to the session date, so a session paid today for next week counts next week.
 */
export const paymentsRouter = Router();
paymentsRouter.use(requireAuth, requireRole('ground_owner', 'admin'));

const PAYMENT_EVENTS = new Set(['paid', 'failed', 'refunded']);

function toPayment(r: BookingRow) {
  const b = toBooking(r);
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
    ...(b.payment.transactionRef ? { transactionRef: b.payment.transactionRef } : {}),
    createdAt: b.payment.createdAt,
    events: b.history.filter((e) => PAYMENT_EVENTS.has(e.id)),
  };
}

/** Effective payment status in database words, also for older bookings that have no payments row. */
const STATUS_SQL = `coalesce(p.payment_status, CASE b.payment_status WHEN 'Paid' THEN 'Paid' WHEN 'Refunded' THEN 'Refunded' ELSE 'Pending' END)`;
const AMOUNT_SQL = 'coalesce(p.amount, b.amount)';
/** What the venue keeps: a paid payment in full, and the part of a refunded one that wasn't given back (late cancellations). */
const KEPT_SQL = `payment_kept(${STATUS_SQL}, coalesce(${receivedSql()}, b.amount), p.refunded_amount)`;
/** What went back to the player from a refunded payment. */
const REFUNDED_SQL = `coalesce(p.refunded_amount, ${AMOUNT_SQL})`;
/** Payment date in Pakistan local time (timestamps are stored in UTC). */
const PAID_ON_SQL = `((coalesce(p.created_at, b.booked_at) AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Karachi')::date`;

function scope(req: Request, params: unknown[]): string[] {
  const auth = authOf(req);
  if (auth.role === 'admin') return [];
  params.push(auth.userId);
  return [`g.owner_id = $${params.length}`];
}

const listQuery = z.object({
  search: z.string().max(100).optional(),
  status: z.enum(['pending', 'paid', 'failed', 'refunded', 'void', 'all']).optional(),
  method: z.enum(['card', 'bank_transfer', 'wallet', 'cash', 'all']).optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  sort: z.enum(['date_desc', 'date_asc', 'amount_desc', 'amount_asc']).optional(),
  page: z.coerce.number().int().min(1).optional(),
  page_size: z.coerce.number().int().min(1).transform((n) => Math.min(n, 500)).optional(), // larger asks are capped, not refused
});

const SORTS = {
  date_desc: 'coalesce(p.created_at, b.booked_at) DESC, b.booking_id DESC',
  date_asc: 'coalesce(p.created_at, b.booked_at) ASC, b.booking_id ASC',
  amount_desc: `${AMOUNT_SQL} DESC, coalesce(p.created_at, b.booked_at) DESC`,
  amount_asc: `${AMOUNT_SQL} ASC, coalesce(p.created_at, b.booked_at) DESC`,
} as const;

paymentsRouter.get('/', async (req, res) => {
  const q = listQuery.parse(req.query);
  await settleDueBookings();
  const params: unknown[] = [];
  const where = scope(req, params);
  const add = (sql: (n: string) => string, value: unknown) => {
    params.push(value);
    where.push(sql(`$${params.length}`));
  };
  if (q.method && q.method !== 'all') {
    const db = methodToDb[q.method as WebPaymentMethod];
    // Older rows may say "Online" for card payments.
    add((n) => (q.method === 'card' ? `p.payment_method IN (${n}, 'Online')` : q.method === 'cash' ? `coalesce(p.payment_method, 'Cash') = ${n}` : `p.payment_method = ${n}`), db);
  }
  if (q.from) add((n) => `${PAID_ON_SQL} >= ${n}::date`, q.from);
  if (q.to) add((n) => `${PAID_ON_SQL} <= ${n}::date`, q.to);
  if (q.search?.trim()) {
    const text = q.search.trim();
    params.push(`%${text.replace(/[%_\\]/g, (c) => `\\${c}`)}%`);
    const like = `$${params.length}`;
    const parts = [`concat_ws(' ', p.transaction_reference, u.first_name, u.last_name, g.ground_name, c.court_name) ILIKE ${like}`];
    const id = bookingIdFromReference(text);
    if (id) {
      params.push(id);
      parts.push(`b.booking_id = $${params.length}`);
    }
    where.push(`(${parts.join(' OR ')})`);
  }

  const base = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const { rows: countRows } = await pool.query<{ status: string; n: number }>(
    `SELECT ${STATUS_SQL} AS status, count(*)::int AS n ${BOOKING_FROM} ${base} GROUP BY 1`,
    params,
  );
  const counts: Record<WebPaymentStatus | 'all', number> = { all: 0, pending: 0, paid: 0, failed: 0, refunded: 0, void: 0 };
  for (const r of countRows) {
    const key = (Object.keys(paymentStatusToDb) as WebPaymentStatus[]).find((k) => paymentStatusToDb[k] === r.status);
    if (key) counts[key] += r.n;
    counts.all += r.n;
  }

  if (q.status && q.status !== 'all') add((n) => `${STATUS_SQL} = ${n}`, paymentStatusToDb[q.status as WebPaymentStatus]);
  const filtered = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const total = q.status && q.status !== 'all' ? counts[q.status] : counts.all;
  const pageSize = q.page_size ?? 10;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(q.page ?? 1, totalPages);
  const { rows } = await pool.query<BookingRow>(
    `SELECT ${BOOKING_COLUMNS} ${BOOKING_FROM} ${filtered} ORDER BY ${SORTS[q.sort ?? 'date_desc']} LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
    params,
  );
  res.json({ data: rows.map(toPayment), page, pageSize, total, totalPages, counts });
});

paymentsRouter.get('/summary', async (req, res) => {
  await settleDueBookings();
  const params: unknown[] = [];
  const where = scope(req, params);
  const { rows } = await pool.query<Record<string, number>>(
    `WITH x AS (
       SELECT ${STATUS_SQL} AS status, ${AMOUNT_SQL} AS amount, ${KEPT_SQL} AS kept, ${REFUNDED_SQL} AS refunded,
              s.slot_date, b.booking_status, app_now()::date AS today
       ${BOOKING_FROM} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
     )
     SELECT
       coalesce(sum(kept) FILTER (WHERE slot_date = today), 0)::float AS "revenueToday",
       coalesce(sum(kept) FILTER (WHERE slot_date BETWEEN date_trunc('week', today)::date AND today), 0)::float AS "revenueWeek",
       coalesce(sum(kept) FILTER (WHERE slot_date BETWEEN date_trunc('month', today)::date AND today), 0)::float AS "revenueMonth",
       coalesce(sum(amount) FILTER (WHERE status = 'Pending' AND booking_status IN ('Pending', 'Confirmed')), 0)::float AS "pendingAmount",
       count(*) FILTER (WHERE status = 'Pending' AND booking_status IN ('Pending', 'Confirmed'))::int AS "pendingCount",
       coalesce(sum(refunded) FILTER (WHERE status = 'Refunded'), 0)::float AS "refundedAmount",
       count(*) FILTER (WHERE status = 'Refunded')::int AS "refundedCount"
     FROM x`,
    params,
  );
  res.json(rows[0]);
});

paymentsRouter.get('/revenue', async (req, res) => {
  const { range } = z.object({ range: z.enum(['past7', 'next7']).default('past7') }).parse(req.query);
  await settleDueBookings();
  const params: unknown[] = [];
  const where = scope(req, params);
  where.push(`${KEPT_SQL} > 0`);
  const { rows } = await pool.query<{ date: string; revenue: number; payments: number }>(
    `WITH days AS (
       SELECT d::date AS date FROM generate_series(
         app_now()::date + ${range === 'past7' ? -6 : 1}, app_now()::date + ${range === 'past7' ? 0 : 7}, interval '1 day') d
     ),
     paid AS (SELECT s.slot_date, ${KEPT_SQL} AS amount ${BOOKING_FROM} WHERE ${where.join(' AND ')})
     SELECT days.date::text AS date, coalesce(sum(paid.amount), 0)::float AS revenue, count(paid.amount)::int AS payments
       FROM days LEFT JOIN paid ON paid.slot_date = days.date
      GROUP BY days.date ORDER BY days.date`,
    params,
  );
  res.json(
    rows.map((r) => ({
      ...r,
      label: new Date(`${r.date}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', timeZone: 'UTC' }),
    })),
  );
});

async function ownedPaymentBooking(req: Request, paymentId: string, db: Pick<typeof pool, 'query'> = pool): Promise<BookingRow> {
  const auth = authOf(req);
  const { rows } = await db.query<{ booking_id: string }>('SELECT booking_id FROM payments WHERE payment_id = $1', [paymentId]);
  if (!rows[0]) throw notFound('Payment not found. It may have been removed.');
  const b = await loadBooking(rows[0].booking_id, db);
  if (auth.role !== 'admin' && b.owner_id !== auth.userId) throw notFound('Payment not found. It may have been removed.');
  if (b.payment_id !== paymentId) {
    // An older, superseded payment of the booking: show it with its own figures.
    const { rows: own } = await db.query<Pick<BookingRow, 'payment_method' | 'payment_status' | 'payment_amount' | 'transaction_reference' | 'paid_at' | 'payment_created_at' | 'refunded_at'>>(
      `SELECT payment_method, payment_status, amount AS payment_amount, transaction_reference, paid_at, created_at AS payment_created_at, refunded_at
         FROM payments WHERE payment_id = $1`,
      [paymentId],
    );
    return { ...b, ...own[0]!, payment_id: paymentId };
  }
  return b;
}

paymentsRouter.get('/:id', async (req, res) => {
  const id = parseId(req.params.id, 'Payment');
  res.json(toPayment(await ownedPaymentBooking(req, id)));
});

/**
 * Refunds a paid payment whose booking is no longer active (cancelled, or completed).
 * Wallet payments go back to the player's wallet; for a completed booking the owner's earning is reversed first.
 * Cash and transfer payments are marked refunded: the facility returns that money itself.
 */
paymentsRouter.post('/:id/refund', requireRole('ground_owner'), async (req, res) => {
  const id = parseId(req.params.id, 'Payment');
  const row = await withTransaction(async (db) => {
    const { rows } = await db.query<{ booking_id: string }>('SELECT booking_id FROM payments WHERE payment_id = $1', [id]);
    if (!rows[0]) throw notFound('Payment not found. It may have been removed.');
    await db.query('SELECT 1 FROM bookings WHERE booking_id = $1 FOR UPDATE', [rows[0].booking_id]);
    await db.query('SELECT 1 FROM payments WHERE payment_id = $1 FOR UPDATE', [id]);
    const b = await ownedPaymentBooking(req, id, db);

    if (b.payment_status === 'Refunded') throw conflict('This payment has already been refunded.');
    if (b.payment_status !== 'Paid') throw conflict('Only paid payments can be refunded.');
    if (b.booking_status === 'Pending' || b.booking_status === 'Confirmed') {
      throw conflict('Cancel the booking first. Cancelling refunds the payment automatically.');
    }
    const amount = Number(b.payment_amount ?? b.amount);

    if (b.payment_method === 'Wallet') {
      const { rows: earned } = await db.query('SELECT 1 FROM wallet_transactions WHERE idempotency_key = ledger_key($1)', [`earning:${id}`]);
      if (earned.length) {
        const { rows: owner } = await db.query<{ wallet_balance: number }>('SELECT wallet_balance FROM users WHERE user_id = $1', [b.owner_id]);
        if (Number(owner[0]!.wallet_balance) < amount) {
          throw conflict(`Your wallet has ${pkr(owner[0]!.wallet_balance)}, but this refund takes back the ${pkr(amount)} you earned. Top up your wallet first.`);
        }
        await db.query(`SELECT 1 FROM wallet_post($1, $2, 'earning_reversal', $3, ledger_key($4), $5)`, [
          b.owner_id, -amount, b.booking_id, `earning_reversal:${id}`, `Refund of booking ${reference(b.booking_id)}`,
        ]);
      }
      await db.query(`SELECT 1 FROM wallet_post($1, $2, 'refund', $3, ledger_key($4), $5)`, [
        b.user_id, amount, b.booking_id, `refund:${id}`, `Refund for booking ${reference(b.booking_id)}`,
      ]);
    }
    await db.query(`UPDATE payments SET payment_status = 'Refunded', refunded_amount = amount, refunded_at = now(), updated_at = CURRENT_TIMESTAMP WHERE payment_id = $1`, [id]);
    await db.query(`UPDATE bookings SET payment_status = 'Refunded' WHERE booking_id = $1`, [b.booking_id]);
    await db.query(
      `INSERT INTO payment_events (payment_id, booking_id, actor_id, actor_role, event, amount, note) VALUES ($1, $2, $3, 'owner', 'refunded', $4, $5)`,
      [id, b.booking_id, authOf(req).userId, amount, b.payment_method === 'Wallet' ? 'Refunded to the player’s wallet.' : 'Refund recorded by the venue; the money is returned outside Matchify.'],
    );
    await notify(
      db,
      b.user_id,
      'Payment refunded',
      `${b.ground_name} refunded ${pkr(amount)} for ${describe(b)}.${b.payment_method === 'Wallet' ? ' It’s back in your wallet.' : ''}`,
      b.booking_id,
    );
    return ownedPaymentBooking(req, id, db);
  });
  res.json(toPayment(row));
});
