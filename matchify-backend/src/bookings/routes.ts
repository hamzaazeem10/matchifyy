import { onBookingCreated } from '../ai/jobs.js';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { authOf, requireAuth, requireRole, requireVerifiedEmail } from '../auth/middleware.js';
import { pool, withTransaction, type Queryable } from '../db.js';
import { conflict, forbidden, HttpError, notFound } from '../errors.js';
import { listSports } from '../sports.js';
import { managesGround, parseId } from '../venues/access.js';
import { cancelBooking, describe, lockBooking, notify, notifyFacility, pkr } from './actions.js';
import { WITHIN_WINDOW_SQL } from './eligibility.js';
import { rateLimit } from 'express-rate-limit';
import { config } from '../config.js';
import { limiterStore } from '../rateLimitStore.js';
import { ownerSettings } from './settings.js';
import { checkBooking, clashFor, clashMessage } from './precheck.js';
import { checkInBooking } from './checkIn.js';
import { CHECK_IN_HINT } from './lifecycle.js';
import { openTransfer } from '../payments/manual.js';
import { applyPenalties, assertCanBook, cancellationFacts, recordLateCancellation, snapshotPolicy } from '../attendance/penalties.js';
import { ATTENDANCE_WINDOW_DAYS, cancellationRefusal, computeCancellation } from '../attendance/rules.js';
import { LOW_RELIABILITY, refreshReliability, reliabilityOf } from '../people/reliability.js';
import {
  BOOKING_COLUMNS,
  BOOKING_FROM,
  bookingIdFromReference,
  bookingStatusToDb,
  loadBooking,
  methodToDb,
  paymentStatusToDb,
  reference,
  settleDueBookings,
  toBooking,
  type BookingRow,
  type WebBookingStatus,
  type WebPaymentStatus,
} from './view.js';

export const bookingsRouter = Router();
bookingsRouter.use(requireAuth);

type Outcome = 'confirmed' | 'awaiting_owner' | 'awaiting_payment';

function outcomeOf(r: BookingRow): Outcome {
  if (r.booking_status === 'Confirmed' || r.booking_status === 'Completed') return 'confirmed';
  if (r.payment_method === 'Bank Transfer' && r.payment_status === 'Pending') return 'awaiting_payment';
  return 'awaiting_owner';
}

/** Who may see a booking: its player, the facility's owner, or an admin. Anyone else gets "not found". */
async function visibleBooking(req: Request, id: string, db: Queryable = pool): Promise<BookingRow> {
  const auth = authOf(req);
  const row = await loadBooking(id, db);
  if (auth.role === 'admin' || row.user_id === auth.userId || row.owner_id === auth.userId) return row;
  if (auth.role === 'facility_staff' && (await managesGround(db, row.ground_id, auth.userId))) return row;
  throw notFound('Booking not found. It may have been removed.');
}

// ------------------------------------------------------------------ create (players)
const createBody = z
  .object({
    slot_id: z.union([z.string(), z.number()]).transform(String),
    payment_method: z.enum(['wallet', 'bank_transfer', 'cash', 'card'], { error: 'Choose how you’d like to pay.' }),
    idempotency_key: z.string().uuid('Please refresh the page and try again.'),
    /** The price the player was shown. If the venue changed it since, nothing is booked or charged. */
    expected_amount: z.number().min(0).max(1_000_000).optional(),
  })
  .strict();

/** The body's idempotency_key, or the standard Idempotency-Key header when the body has none. */
function withIdempotencyKey(req: Request): unknown {
  const body = (req.body ?? {}) as Record<string, unknown>;
  const header = req.get('idempotency-key');
  return body.idempotency_key === undefined && header ? { ...body, idempotency_key: header } : body;
}

/** Per player: at most 20 booking attempts in 10 minutes (retries of the same booking are cheap replays). */
const bookingLimiter = rateLimit({
  store: limiterStore('booking'),
  windowMs: 10 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skip: () => !config.RATE_LIMIT,
  keyGenerator: (req) => `user:${req.auth?.userId ?? 'anonymous'}`,
  handler: (_req, res) => {
    res.status(429).json({ message: 'Too many booking attempts. Please wait a few minutes and try again.' });
  },
});

const SLOT_TAKEN = 'Sorry, that slot was just booked by someone else. Please choose another time.';

/** Would this slot book right now, for this player? Asked when they pick a time; see precheck.ts. */
bookingsRouter.get('/check', requireRole('player', 'team_captain'), async (req, res) => {
  res.json(await checkBooking(pool, authOf(req).userId, parseId(z.object({ slot_id: z.string() }).parse(req.query).slot_id, 'Slot')));
});

bookingsRouter.post('/', requireRole('player', 'team_captain'), requireVerifiedEmail, bookingLimiter, async (req, res) => {
  const auth = authOf(req);
  const body = createBody.parse(withIdempotencyKey(req));
  const slotId = parseId(body.slot_id, 'Slot');
  // Matchify takes no online payments and has no wallet: a player pays the venue owner from their own bank app and
  // sends the details, and the owner approves or rejects them (payments/manual.ts). The apps offer only that; older
  // versions may still send wallet or card, so say what to do instead. (Cash at the venue is offline and still accepted;
  // WALLET_PAYMENTS=on brings wallet payments back, for the tests.)
  if (body.payment_method === 'card' || (body.payment_method === 'wallet' && !config.WALLET_PAYMENTS)) {
    throw new HttpError(422, 'Pay the venue directly: book with bank transfer, send the money from your bank app, then send the payment details to the owner for approval.');
  }

  const existing = async () => {
    const { rows } = await pool.query<{ booking_id: string; user_id: string }>(
      'SELECT booking_id, user_id FROM bookings WHERE idempotency_key = $1',
      [body.idempotency_key],
    );
    return rows[0];
  };
  const replay = async () => {
    const found = await existing();
    if (!found) return null;
    if (found.user_id !== auth.userId) throw conflict('Please refresh the page and try again.');
    const row = await loadBooking(found.booking_id);
    return { booking: toBooking(row, 'player'), outcome: outcomeOf(row) };
  };

  // A retried request (double-click, flaky network) gets the booking it already made.
  const earlier = await replay();
  if (earlier) return res.json(earlier);

  try {
    const result = await withTransaction(async (db) => {
      // One booking at a time per player: their bookings made in parallel (several tabs, a double tap) queue here, so
      // the clash check below sees the earlier one and the wallet is charged in order. Taking this lock first also
      // avoids a deadlock between the booking row's reference to the user and the wallet's lock on the same row.
      await db.query('SELECT 1 FROM users WHERE user_id = $1 FOR UPDATE', [auth.userId]);
      await assertCanBook(auth.userId, db); // a player whose booking is paused for no-shows (403, with the end date)
      const { rows } = await db.query<{
        slot_date: string; start_time: string; end_time: string; status: string; owner_id: string; ground_name: string;
        approval_status: string; within_window: boolean; owner_active: boolean;
      }>(
        `SELECT s.slot_date, s.start_time, s.end_time, s.status, g.owner_id, g.ground_name, g.approval_status,
                (SELECT o.is_active FROM users o WHERE o.user_id = g.owner_id) AS owner_active,
                ${WITHIN_WINDOW_SQL} AS within_window
           FROM slots s JOIN courts c ON c.court_id = s.court_id JOIN grounds g ON g.ground_id = c.ground_id
           LEFT JOIN owner_booking_settings obs ON obs.owner_id = g.owner_id
          WHERE s.slot_id = $1`,
        [slotId],
      );
      const slot = rows[0];
      if (!slot || slot.approval_status !== 'approved' || !slot.owner_active) throw notFound('That slot is no longer available.');
      if (slot.owner_id === auth.userId) throw forbidden('You can’t book a court at your own facility.');

      const rules = await ownerSettings(slot.owner_id, db);
      if (!slot.within_window) {
        throw new HttpError(422, `${slot.ground_name} accepts bookings up to ${rules.advanceBookingDays} days ahead.`);
      }
      if (body.payment_method === 'cash' && rules.requireAdvancePayment) {
        throw new HttpError(422, 'This facility needs payment up front. Please pay from your wallet or by bank transfer.');
      }
      // Penalty for repeated no-shows: below the threshold a player must pay up front.
      if (body.payment_method === 'cash') {
        const mine = (await reliabilityOf([auth.userId], db))[auth.userId];
        if (mine && mine.score < LOW_RELIABILITY) {
          throw new HttpError(422, `Because of missed bookings your reliability score is ${mine.score}, so paying at the venue isn’t available. Please pay from your wallet or by bank transfer.`);
        }
      }

      const clash = await clashFor(db, auth.userId, slot);
      if (clash) throw new HttpError(422, clashMessage(clash));

      // The database function locks the slot and re-checks availability, start time and court/ground status.
      const { rows: created } = await db.query<{ booking_id: string }>('SELECT booking_id FROM create_booking($1, $2)', [auth.userId, slotId]);
      const bookingId = created[0]!.booking_id;
      await db.query('UPDATE bookings SET idempotency_key = $2 WHERE booking_id = $1', [bookingId, body.idempotency_key]);
      await db.query(`SELECT c.ground_id FROM slots s JOIN courts c ON c.court_id = s.court_id WHERE s.slot_id = $1`, [slotId]).then((g) => snapshotPolicy(bookingId, g.rows[0]!.ground_id, db));
      const amount = (await loadBooking(bookingId, db)).amount;
      // Thrown inside the transaction, so the booking just made is undone and the slot stays open.
      if (body.expected_amount !== undefined && Number(amount) !== body.expected_amount) {
        throw new HttpError(422, `The price of this slot changed from ${pkr(body.expected_amount)} to ${pkr(Number(amount))}. Please go back, pick the time again and check the new price.`, { reason: 'price_changed' });
      }

      if (body.payment_method === 'wallet') {
        const { rows: tx } = await db.query<{ wallet_tx_id: string }>(
          `SELECT wallet_tx_id FROM wallet_post($1, $2, 'booking_payment', $3, ledger_key($4), $5)`,
          [auth.userId, -amount, bookingId, `pay:${bookingId}`, `Payment for booking ${reference(bookingId)}`],
        );
        await db.query(
          `INSERT INTO payments (booking_id, user_id, amount, payment_method, payment_status, transaction_reference, paid_at)
           VALUES ($1, $2, $3, 'Wallet', 'Paid', $4, CURRENT_TIMESTAMP)`,
          [bookingId, auth.userId, amount, `WAL-${tx[0]!.wallet_tx_id}`],
        );
        await db.query(`UPDATE bookings SET payment_status = 'Paid' WHERE booking_id = $1`, [bookingId]);
      } else {
        const { rows: pay } = await db.query<{ payment_id: string }>(
          `INSERT INTO payments (booking_id, user_id, amount, payment_method, payment_status) VALUES ($1, $2, $3, $4, 'Pending') RETURNING payment_id`,
          [bookingId, auth.userId, amount, methodToDb[body.payment_method]],
        );
        // Bank transfer: the venue's details, the advance due and how long the slot is held (payments/manual.ts).
        if (body.payment_method === 'bank_transfer') await openTransfer(db, await loadBooking(bookingId, db), pay[0]!.payment_id, auth.userId);
      }

      // Bank transfers wait for the money to arrive; otherwise the owner's auto-confirm rule decides.
      if (body.payment_method !== 'bank_transfer' && rules.autoConfirm) {
        // confirmed_at equal to booked_at marks an automatic confirmation.
        await db.query(`UPDATE bookings SET booking_status = 'Confirmed', confirmed_at = booked_at AT TIME ZONE 'UTC' WHERE booking_id = $1`, [bookingId]);
      }

      const row = await loadBooking(bookingId, db);
      const outcome = outcomeOf(row);
      await notifyFacility(db, row, 'New booking received', `${row.first_name} booked ${describe(row)} (${reference(bookingId)}).`);
      await notify(
        db,
        auth.userId,
        outcome === 'confirmed' ? 'Booking confirmed' : 'Booking requested',
        `${row.ground_name}: ${describe(row)} ${outcome === 'confirmed' ? `is confirmed.${CHECK_IN_HINT}` : outcome === 'awaiting_payment' ? `is held for you. Send the payment to the venue’s bank account, then enter the amount and transaction reference in the booking.` : 'is awaiting confirmation.'}`,
        bookingId,
      );
      return { booking: toBooking(row, 'player'), outcome };
    });
    res.status(201).json(result);
    // AI checks run after the response: they never slow down or block a booking.
    void onBookingCreated(String(result.booking.id), auth.userId);
  } catch (error) {
    // Two identical requests racing: the second one finds the first one's booking.
    const again = await replay().catch(() => null);
    if (again) return res.json(again);
    if (error instanceof Error && 'code' in error) {
      const msg = error.message;
      if (/not available|already booked|uq_active_booking_per_slot/.test(msg)) throw conflict(SLOT_TAKEN);
      if (/already started/.test(msg)) throw conflict('That slot has already started. Please choose a later time.');
      if (/court is not currently|ground is not currently/.test(msg)) throw conflict('This court isn’t taking bookings right now.');
      // A short wallet is the player's to fix (top up or pay another way), not a lost slot: 402, not 409.
      if (/wallet balance/.test(msg)) throw new HttpError(402, msg);
    }
    throw error;
  }
});

// ------------------------------------------------------------------ player's own
/** Optional filters for a player's history; the response stays an array (newest first), with X-Total-Count. */
const mineQuery = z
  .object({
    status: z.enum(['pending', 'confirmed', 'completed', 'cancelled', 'all']).optional(),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.').optional(),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.').optional(),
    limit: z.coerce.number().int().min(1).max(500, 'limit can be at most 500.').optional().default(500),
    offset: z.coerce.number().int().min(0).optional().default(0),
  })
  .strict()
  .refine((q) => !q.from || !q.to || q.from <= q.to, { path: ['to'], message: '“to” must be on or after “from”.' });
const MINE_STATUS: Record<string, string[]> = { pending: ['Pending'], confirmed: ['Confirmed'], completed: ['Completed'], cancelled: ['Cancelled', 'Rejected'] };

bookingsRouter.get('/mine', async (req, res) => {
  const q = mineQuery.parse(req.query);
  await settleDueBookings();
  const statuses = q.status && q.status !== 'all' ? MINE_STATUS[q.status]! : null;
  const { rows } = await pool.query<BookingRow & { total: number }>(
    `SELECT ${BOOKING_COLUMNS}, count(*) OVER ()::int AS total ${BOOKING_FROM}
      WHERE b.user_id = $1 AND ($2::text[] IS NULL OR b.booking_status = ANY($2::text[]))
        AND ($3::date IS NULL OR s.slot_date >= $3::date) AND ($4::date IS NULL OR s.slot_date <= $4::date)
      ORDER BY s.slot_date DESC, s.start_time DESC, b.booking_id DESC LIMIT $5 OFFSET $6`,
    [authOf(req).userId, statuses, q.from ?? null, q.to ?? null, q.limit, q.offset],
  );
  res.setHeader('X-Total-Count', String(rows[0]?.total ?? 0));
  res.json(rows.map((r) => toBooking(r, 'player')));
});

// ------------------------------------------------------------------ owner list
const listQuery = z.object({
  search: z.string().max(100).optional(),
  status: z.enum(['pending', 'confirmed', 'completed', 'cancelled', 'all']).optional(),
  payment_status: z.enum(['pending', 'paid', 'failed', 'refunded', 'void', 'all']).optional(),
  ground_id: z.string().optional(),
  court_id: z.string().optional(),
  sport_id: z.string().optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  sort: z.enum(['date_desc', 'date_asc', 'amount_desc', 'amount_asc']).optional(),
  page: z.coerce.number().int().min(1).optional(),
  page_size: z.coerce.number().int().min(1).transform((n) => Math.min(n, 500)).optional(), // larger asks are capped, not refused
});

const SORTS = {
  date_desc: 's.slot_date DESC, s.start_time DESC, b.booking_id DESC',
  date_asc: 's.slot_date ASC, s.start_time ASC, b.booking_id ASC',
  amount_desc: 'b.amount DESC, s.slot_date DESC, s.start_time DESC',
  amount_asc: 'b.amount ASC, s.slot_date DESC, s.start_time DESC',
} as const;

bookingsRouter.get('/', requireRole('ground_owner', 'facility_staff', 'admin'), async (req, res) => {
  const auth = authOf(req);
  const q = listQuery.parse(req.query);
  await settleDueBookings();

  const where: string[] = [];
  const params: unknown[] = [];
  const add = (sql: (n: string) => string, value: unknown) => {
    params.push(value);
    where.push(sql(`$${params.length}`));
  };
  if (auth.role !== 'admin') add((n) => `manages_ground(g.ground_id, ${n})`, auth.userId);
  if (q.payment_status && q.payment_status !== 'all') {
    const status = paymentStatusToDb[q.payment_status as WebPaymentStatus];
    add((n) => `coalesce(p.payment_status, CASE b.payment_status WHEN 'Paid' THEN 'Paid' WHEN 'Refunded' THEN 'Refunded' ELSE 'Pending' END) = ${n}`, status);
  }
  if (q.ground_id && q.ground_id !== 'all') add((n) => `c.ground_id::text = ${n}`, q.ground_id);
  if (q.court_id && q.court_id !== 'all') add((n) => `s.court_id::text = ${n}`, q.court_id);
  if (q.sport_id && q.sport_id !== 'all') {
    const sport = (await listSports()).find((s) => s.id === q.sport_id);
    add((n) => `c.sport_id = ${n}`, sport?.dbId ?? -1);
  }
  if (q.from) add((n) => `s.slot_date >= ${n}::date`, q.from);
  if (q.to) add((n) => `s.slot_date <= ${n}::date`, q.to);
  if (q.search?.trim()) {
    const text = q.search.trim();
    const id = bookingIdFromReference(text);
    const digits = text.replace(/\D/g, '');
    params.push(`%${text.replace(/[%_\\]/g, (c) => `\\${c}`)}%`);
    const like = `$${params.length}`;
    const parts = [`concat_ws(' ', u.first_name, u.last_name, g.ground_name, c.court_name, sp.sport_name) ILIKE ${like}`];
    if (id) {
      params.push(id);
      parts.push(`b.booking_id = $${params.length}`);
    }
    if (digits.length >= 3) {
      params.push(`%${digits}%`);
      parts.push(`regexp_replace(coalesce(u.phone, ''), '\\D', '', 'g') LIKE $${params.length}`);
    }
    where.push(`(${parts.join(' OR ')})`);
  }

  const baseWhere = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const { rows: countRows } = await pool.query<{ booking_status: string; n: number }>(
    `SELECT b.booking_status, count(*)::int AS n ${BOOKING_FROM} ${baseWhere} GROUP BY b.booking_status`,
    params,
  );
  const counts: Record<WebBookingStatus | 'all', number> = { all: 0, pending: 0, confirmed: 0, completed: 0, cancelled: 0 };
  for (const r of countRows) {
    const key = (Object.keys(bookingStatusToDb) as WebBookingStatus[]).find((k) => bookingStatusToDb[k].includes(r.booking_status));
    if (key) counts[key] += r.n;
    counts.all += r.n;
  }

  const statusWhere = [...where];
  const statusParams = [...params];
  if (q.status && q.status !== 'all') {
    statusParams.push(bookingStatusToDb[q.status]);
    statusWhere.push(`b.booking_status = ANY($${statusParams.length}::text[])`);
  }
  const fullWhere = statusWhere.length ? `WHERE ${statusWhere.join(' AND ')}` : '';
  const total = q.status && q.status !== 'all' ? counts[q.status] : counts.all;
  const pageSize = q.page_size ?? 10;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(q.page ?? 1, totalPages);

  const { rows } = await pool.query<BookingRow>(
    `SELECT ${BOOKING_COLUMNS} ${BOOKING_FROM} ${fullWhere} ORDER BY ${SORTS[q.sort ?? 'date_desc']}
     LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
    statusParams,
  );
  res.json({ data: rows.map((r) => toBooking(r, 'venue')), page, pageSize, total, totalPages, counts });
});

bookingsRouter.get('/by-slot', requireRole('ground_owner', 'facility_staff', 'admin'), async (req, res) => {
  const auth = authOf(req);
  const slotId = parseId(String(req.query.slot_id ?? ''), 'Slot');
  const { rows } = await pool.query<BookingRow>(
    `SELECT ${BOOKING_COLUMNS} ${BOOKING_FROM}
      WHERE b.slot_id = $1 AND ($2::boolean OR manages_ground(g.ground_id, $3))
      ORDER BY (b.booking_status IN ('Pending', 'Confirmed')) DESC, (b.booking_status = 'Completed') DESC, b.booking_id DESC
      LIMIT 1`,
    [slotId, auth.role === 'admin', auth.userId],
  );
  if (!rows[0]) throw notFound('No booking was found for this slot.');
  res.json(toBooking(rows[0], 'venue'));
});

bookingsRouter.get('/:id', async (req, res) => {
  const id = parseId(req.params.id, 'Booking');
  await settleDueBookings(); // so the tracker never shows a session that has ended as still to come
  const row = await visibleBooking(req, id);
  res.json(toBooking(row, row.user_id === authOf(req).userId ? 'player' : 'venue'));
});

// ------------------------------------------------------------------ owner actions
async function ownedForUpdate(req: Request, db: Parameters<typeof lockBooking>[0], id: string) {
  const row = await lockBooking(db, id);
  const me = authOf(req).userId;
  if (row.owner_id !== me && !(await managesGround(db, row.ground_id, me))) throw notFound('Booking not found. It may have been removed.');
  return row;
}

bookingsRouter.patch('/:id/confirm', requireRole('ground_owner', 'facility_staff'), async (req, res) => {
  const id = parseId(req.params.id, 'Booking');
  const row = await withTransaction(async (db) => {
    const b = await ownedForUpdate(req, db, id);
    if (b.booking_status !== 'Pending') throw conflict('Only pending requests can be confirmed.');
    if (b.payment_status === 'Failed') throw conflict('The payment for this booking failed, so it can’t be confirmed. Reject it, or ask the player to pay again.');
    if (b.payment_method === 'Bank Transfer' && b.payment_status !== 'Paid') {
      throw conflict('This booking is paid by bank transfer. It is confirmed when you approve the player’s transfer under Payment.');
    }
    const { rows } = await db.query<{ started: boolean }>('SELECT ($1::date + $2::time) <= app_now() AS started', [b.slot_date, b.start_time]);
    if (rows[0]!.started) throw conflict('This slot has already started, so the request can no longer be confirmed.');
    await db.query(`UPDATE bookings SET booking_status = 'Confirmed', confirmed_at = now() WHERE booking_id = $1`, [id]);
    await notify(db, b.user_id, 'Booking confirmed', `${b.ground_name} confirmed ${describe(b)}.${CHECK_IN_HINT}`, id);
    return loadBooking(id, db);
  });
  res.json(toBooking(row, 'venue'));
});

const cancelBody = z.object({ reason: z.string().trim().max(500).optional() }).optional();

/** The player cancels their own booking (inside the free-cancellation window); the owner cancels or rejects any of theirs. */
bookingsRouter.patch('/:id/cancel', async (req, res) => {
  const auth = authOf(req);
  const id = parseId(req.params.id, 'Booking');
  const reason = cancelBody.parse(req.body ?? {})?.reason || null;

  const row = await withTransaction(async (db) => {
    const b = await lockBooking(db, id);
    if (b.user_id === auth.userId) {
      if (b.booking_status !== 'Pending' && b.booking_status !== 'Confirmed') {
        throw conflict(`This booking is ${b.booking_status === 'Rejected' ? 'cancelled' : b.booking_status.toLowerCase()}, so it can’t be cancelled.`);
      }
      if (b.checked_in_at) throw conflict('You’re already checked in for this booking, so it can’t be cancelled. Please speak to the venue.', { reason: 'checked_in' });
      // The policy in force when the booking was made (or the facility's, for older bookings); see attendance/rules.ts.
      const facts = await cancellationFacts(id, db);
      const outcome = computeCancellation(facts, facts.now);
      if (!outcome.allowed) throw conflict(cancellationRefusal(outcome, facts.policy), { reason: outcome.reason });
      await cancelBooking(db, b, 'player', reason, outcome.refundAmount, authOf(req).userId);
      if (outcome.reason === 'partial') await recordLateCancellation(b.user_id, id, db);
    } else if (b.owner_id === auth.userId || (auth.role === 'facility_staff' && (await managesGround(db, b.ground_id, auth.userId)))) {
      await cancelBooking(db, b, 'owner', reason, undefined, authOf(req).userId);
    } else {
      throw notFound('Booking not found. It may have been removed.');
    }
    return loadBooking(id, db);
  });
  res.json(toBooking(row, row.user_id === auth.userId ? 'player' : 'venue'));
});

/** The venue verifies the player's check-in code (bookings/checkIn.ts). */
bookingsRouter.post('/:id/check-in', async (req, res) => {
  res.json(await checkInBooking(req));
});

const markPaidBody = z.object({ reference: z.string().trim().max(100).optional() }).optional();

/** The owner records a cash or bank-transfer payment as received. */
bookingsRouter.post('/:id/mark-paid', requireRole('ground_owner', 'facility_staff'), async (req, res) => {
  const id = parseId(req.params.id, 'Booking');
  const ref = markPaidBody.parse(req.body ?? {})?.reference || null;
  const row = await withTransaction(async (db) => {
    const b = await ownedForUpdate(req, db, id);
    if (b.booking_status === 'Cancelled' || b.booking_status === 'Rejected') throw conflict('This booking was cancelled, so there is no payment to collect.');
    if (!b.payment_id || b.payment_status !== 'Pending') throw conflict('This booking has no payment waiting to be collected.');
    if (b.payment_method === 'Bank Transfer') throw conflict('Bank transfers are checked under Payment: approve or reject what the player submitted.');
    if (b.payment_method !== 'Cash') throw conflict('Only cash payments are marked as received by the facility.');
    await db.query(
      `UPDATE payments SET payment_status = 'Paid', paid_at = CURRENT_TIMESTAMP, transaction_reference = coalesce($2, transaction_reference),
              updated_at = CURRENT_TIMESTAMP WHERE payment_id = $1`,
      [b.payment_id, ref],
    );
    await db.query(`UPDATE bookings SET payment_status = 'Paid' WHERE booking_id = $1`, [id]);
    // Payment history: who recorded the cash as received, when, and how much (a record, not a verified transaction).
    const auth = authOf(req);
    await db.query(
      `INSERT INTO payment_events (payment_id, booking_id, actor_id, actor_role, event, amount, note) VALUES ($1, $2, $3, $4, 'received', $5, $6)`,
      [b.payment_id, id, auth.userId, auth.role === 'facility_staff' ? 'staff' : 'owner', b.payment_amount ?? b.amount, ref ? `Cash recorded as received (reference ${ref}).` : 'Cash recorded as received.'],
    );
    await notify(db, b.user_id, 'Payment received', `${b.ground_name} received your ${pkr(b.payment_amount ?? b.amount)} for ${describe(b)}.`, id);
    return loadBooking(id, db);
  });
  res.json(toBooking(row, 'venue'));
});


// ------------------------------------------------------------------ attendance (owner)
const attendanceBody = z.object({ status: z.enum(['present', 'absent'], { error: 'Choose present or no-show.' }) }).strict();

/**
 * The owner records whether the player turned up. A no-show lowers the player's reliability score
 * (logged in penalty_log); correcting it restores the score. Allowed from the session's start until
 * 7 days after it ended, for confirmed or completed bookings.
 */
bookingsRouter.put('/:id/attendance', requireRole('ground_owner', 'facility_staff', 'admin'), async (req, res) => {
  const id = parseId(req.params.id, 'Booking');
  const { status } = attendanceBody.parse(req.body);
  const dbStatus = status === 'present' ? 'Present' : 'Absent';
  const isAdmin = authOf(req).role === 'admin';
  const row = await withTransaction(async (db) => {
    const b = isAdmin ? await lockBooking(db, id) : await ownedForUpdate(req, db, id);
    if (b.booking_status !== 'Confirmed' && b.booking_status !== 'Completed') {
      throw conflict('Attendance is recorded for confirmed bookings only.');
    }
    if (dbStatus === 'Absent' && b.checked_in_at && !isAdmin) {
      throw conflict('This player checked in with their code, so they can’t be marked as a no-show. Ask an administrator if this is wrong.');
    }
    const { rows: timing } = await db.query<{ started: boolean; too_late: boolean }>(
      `SELECT ($1::date + $2::time) <= app_now() AS started,
              ($1::date + $3::time) + make_interval(days => $4) < app_now() AS too_late`,
      [b.slot_date, b.start_time, b.end_time, ATTENDANCE_WINDOW_DAYS],
    );
    if (!timing[0]!.started) throw conflict('You can record attendance once the session has started.');
    if (timing[0]!.too_late && !isAdmin) throw conflict(`Attendance can only be recorded up to ${ATTENDANCE_WINDOW_DAYS} days after the session. After that, only an administrator can change it.`);
    if (b.attendance_status === dbStatus) return loadBooking(id, db); // same value again: nothing to do
    if (isAdmin) {
      // Admin corrections are audited: who, when, old and new value (penalty_log + the attendance note).
      const me = authOf(req).userId;
      await db.query(
        `INSERT INTO penalty_log (user_id, booking_id, reason, score_before, score_after, delta, source)
         SELECT $1::bigint, $2::bigint, $3::text, coalesce(reliability_score, 80), coalesce(reliability_score, 80), 0, $4::text FROM users WHERE user_id = $1::bigint`,
        [b.user_id, id, `attendance_audit:${b.attendance_status ?? 'none'}->${dbStatus}`, `admin:${me}`.slice(0, 20)],
      );
      await db.query(
        `UPDATE booking_attendance SET notes = concat_ws(E'\n', notes, $2::text) WHERE booking_id = $1`,
        [id, `${new Date().toISOString()} admin ${me}: ${b.attendance_status ?? 'none'} -> ${dbStatus}`],
      );
    }

    const { rows: before } = await db.query<{ score: number }>('SELECT coalesce(reliability_score, 100) AS score FROM users WHERE user_id = $1', [b.user_id]);
    await db.query(
      `INSERT INTO booking_attendance (booking_id, status, marked_at, marked_by, no_show_processed)
       VALUES ($1, $2, now(), $3, $4)
       ON CONFLICT (booking_id) DO UPDATE SET status = $2, marked_at = now(), marked_by = $3, no_show_processed = $4, updated_at = now()`,
      [id, dbStatus, authOf(req).userId, dbStatus === 'Absent'],
    );
    const after = await refreshReliability(b.user_id, db);
    const scoreBefore = Number(before[0]!.score);

    if (dbStatus === 'Absent' || b.attendance_status === 'Absent') {
      const reason = dbStatus === 'Absent' ? 'no_show' : 'no_show_reversed';
      await db.query(
        `INSERT INTO penalty_log (user_id, booking_id, reason, score_before, score_after, delta, source)
         VALUES ($1, $2, $3, $4, $5, $6, 'owner')`,
        [b.user_id, id, reason, scoreBefore, after, after - scoreBefore],
      );
      // Warning / booking pause (attendance/rules.ts), told before the no-show notice so that one reads last.
      if (dbStatus === 'Absent') await applyPenalties(b.user_id, db);
      if (dbStatus === 'Absent') {
        await notify(
          db,
          b.user_id,
          'Marked as a no-show',
          `${b.ground_name} recorded that you didn’t turn up for ${describe(b)}. Your reliability score is now ${after}.${after < LOW_RELIABILITY ? ' Until it improves, bookings must be paid up front.' : ''}`,
          id,
        );
      } else {
        await notify(db, b.user_id, 'No-show removed', `${b.ground_name} corrected your attendance for ${describe(b)}. Your reliability score is now ${after}.`, id);
      }
    }
    return loadBooking(id, db);
  });
  res.json(toBooking(row, 'venue'));
});
