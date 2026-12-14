import { Router, type Request, type Response } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { authOf, requireAuth, requireRole } from '../auth/middleware.js';
import { pool, withTransaction, type Queryable } from '../db.js';
import { config } from '../config.js';
import { limiterStore } from '../rateLimitStore.js';
import { badRequest, conflict, HttpError, notFound } from '../errors.js';
import { managesGround, parseId } from '../venues/access.js';
import { describe, lockBooking, notify, notifyFacility, pkr } from '../bookings/actions.js';
import { CHECK_IN_HINT } from '../bookings/lifecycle.js';
import { loadBooking, reference, toBooking, type BookingRow } from '../bookings/view.js';
import type { PoolClient } from 'pg';

/*
 * Manual owner-to-player payments (migration 020). Players pay the venue owner from their own banking app, then tell
 * Matchify what they sent; the owner checks their account and approves or rejects. Matchify never moves the money and
 * never confirms anything because a receipt was uploaded. Every step is recorded in payment_events.
 *
 * Payment states (payments.payment_status) for a bank transfer:
 *   Pending   waiting for the player to submit (hold_expires_at applies)      → Submitted, Cancelled (hold ran out)
 *   Submitted waiting for the owner                                           → Paid (approved), Pending (rejected)
 *   Paid      approved; the booking is Confirmed                               → Refunded (cancellation, outside Matchify)
 * Booking states stay as they were: Pending until the transfer is approved, then Confirmed.
 */

/** How long a bank-transfer booking holds the slot with nothing submitted (never past the session start). */
export const PAYMENT_HOLD_MINUTES = 60;
const QR_MAX_BYTES = 512 * 1024;
const RECEIPT_MAX_BYTES = 1024 * 1024;
/** JSON bodies that carry an image (base64 is a third larger than the file). Mounted before the global 100 kB parser. */
export const IMAGE_BODY_LIMIT = '1600kb';
export const IMAGE_BODY_PATHS = ['/api/owners/me/payment-account', '/api/bookings/:id/payment/submission'];

type Mime = 'image/png' | 'image/jpeg' | 'image/webp';

/** A data URL's image, checked by its first bytes as well as its declared type. */
export function decodeImage(dataUrl: string, maxBytes: number, what: string): { bytes: Buffer; mime: Mime } {
  const m = /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=\s]+)$/.exec(dataUrl);
  if (!m) throw badRequest(`${what} must be a PNG, JPEG or WebP image.`);
  const bytes = Buffer.from(m[2]!.replace(/\s/g, ''), 'base64');
  if (!bytes.length) throw badRequest(`${what} is empty.`);
  if (bytes.length > maxBytes) throw badRequest(`${what} must be at most ${Math.round(maxBytes / 1024)} KB.`);
  const png = bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const webp = bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP';
  const mime: Mime | null = png ? 'image/png' : jpeg ? 'image/jpeg' : webp ? 'image/webp' : null;
  if (!mime) throw badRequest(`${what} isn’t a valid PNG, JPEG or WebP image.`);
  return { bytes, mime };
}

function sendImage(res: Response, bytes: Buffer, mime: string) {
  res.setHeader('Content-Type', mime);
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'");
  res.send(bytes);
}

// ------------------------------------------------------------------ the owner's account
interface AccountRow {
  owner_id: string;
  account_title: string;
  bank_name: string;
  account_number: string;
  instructions: string;
  has_qr: boolean;
  advance_percent: number;
  updated_at: Date;
}
const ACCOUNT_SELECT = `SELECT owner_id, account_title, bank_name, account_number, instructions, qr_image IS NOT NULL AS has_qr,
                               advance_percent, updated_at FROM owner_payment_accounts`;

export async function paymentAccount(ownerId: string, db: Queryable = pool): Promise<AccountRow | null> {
  const { rows } = await db.query<AccountRow>(`${ACCOUNT_SELECT} WHERE owner_id = $1`, [ownerId]);
  return rows[0] ?? null;
}

const toAccount = (a: AccountRow) => ({
  accountTitle: a.account_title,
  bankName: a.bank_name,
  accountNumber: a.account_number,
  instructions: a.instructions,
  hasQr: a.has_qr,
  advancePercent: a.advance_percent,
  updatedAt: a.updated_at.toISOString(),
});

const accountBody = z
  .object({
    accountTitle: z.string().trim().min(2, 'Enter the account title.').max(100, 'At most 100 characters.'),
    bankName: z.string().trim().min(2, 'Enter the bank name.').max(100, 'At most 100 characters.'),
    accountNumber: z
      .string()
      .transform((s) => s.replace(/[\s-]/g, '').toUpperCase())
      .pipe(z.string().regex(/^(?:[0-9]{6,24}|PK[0-9]{2}[A-Z]{4}[0-9A-Z]{16}|[A-Z]{2}[0-9]{2}[0-9A-Z]{10,30})$/, 'Enter an account number (6 to 24 digits) or an IBAN.')),
    instructions: z.string().trim().max(500, 'At most 500 characters.').optional().default(''),
    advancePercent: z.number().int().min(10, 'Ask for 10% to 100% up front.').max(100, 'Ask for 10% to 100% up front.').optional().default(100),
    /** A data URL to set a new QR code, null to remove it, absent to keep the current one. */
    qrImage: z.string().max(800_000).nullable().optional(),
  })
  .strict();

/**
 * Per person: at most 30 payment changes (details saved, transfers sent, reviews, balances) in 10 minutes. These carry
 * images up to 1 MB, so a stuck client or a script can't fill the database.
 */
const paymentWriteLimiter = rateLimit({
  store: limiterStore('payment-writes'),
  windowMs: 10 * 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skip: (req) => !config.RATE_LIMIT || req.method === 'GET',
  keyGenerator: (req) => `user:${req.auth?.userId ?? 'anonymous'}`,
  handler: (_req, res) => {
    res.status(429).json({ message: 'Too many payment changes. Please wait a few minutes and try again.' });
  },
});

export const paymentAccountRouter = Router();
// Scoped to its own path: other routers share the /owners prefix.
paymentAccountRouter.use('/me/payment-account', requireAuth, requireRole('ground_owner'), paymentWriteLimiter);

paymentAccountRouter.get('/me/payment-account', async (req, res) => {
  const a = await paymentAccount(authOf(req).userId);
  res.json({ account: a ? toAccount(a) : null });
});

paymentAccountRouter.put('/me/payment-account', async (req, res) => {
  const me = authOf(req).userId;
  const b = accountBody.parse(req.body);
  const qr = typeof b.qrImage === 'string' ? decodeImage(b.qrImage, QR_MAX_BYTES, 'The QR code') : null;
  await pool.query(
    `INSERT INTO owner_payment_accounts (owner_id, account_title, bank_name, account_number, instructions, advance_percent, qr_image, qr_mime)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (owner_id) DO UPDATE SET account_title = $2, bank_name = $3, account_number = $4, instructions = $5, advance_percent = $6,
       qr_image = CASE WHEN $9 THEN $7 ELSE owner_payment_accounts.qr_image END,
       qr_mime = CASE WHEN $9 THEN $8 ELSE owner_payment_accounts.qr_mime END,
       updated_at = now()`,
    [me, b.accountTitle, b.bankName, b.accountNumber, b.instructions, b.advancePercent, qr?.bytes ?? null, qr?.mime ?? null, b.qrImage !== undefined],
  );
  res.json({ account: toAccount((await paymentAccount(me))!) });
});

/** Removing the details stops new bank-transfer bookings; bookings already made keep the details they were shown. */
paymentAccountRouter.delete('/me/payment-account', async (req, res) => {
  await pool.query('DELETE FROM owner_payment_accounts WHERE owner_id = $1', [authOf(req).userId]);
  res.json({ account: null });
});

paymentAccountRouter.get('/me/payment-account/qr', async (req, res) => {
  const { rows } = await pool.query<{ qr_image: Buffer; qr_mime: string }>('SELECT qr_image, qr_mime FROM owner_payment_accounts WHERE owner_id = $1 AND qr_image IS NOT NULL', [authOf(req).userId]);
  if (!rows[0]) throw notFound('You haven’t added a QR code.');
  sendImage(res, rows[0].qr_image, rows[0].qr_mime);
});

// ------------------------------------------------------------------ booking side
/** Called when a bank-transfer booking is created: hold, advance due and a copy of the payee's details. */
export async function openTransfer(db: PoolClient, booking: BookingRow, paymentId: string, playerId: string) {
  const account = await paymentAccount(booking.owner_id, db);
  if (!account) throw new HttpError(422, 'This venue hasn’t added its bank details yet, so bank transfer isn’t available. Please pay at the venue or from your wallet.');
  const amount = Number(booking.amount);
  const advance = Math.max(1, Math.min(amount, Math.ceil((amount * account.advance_percent) / 100)));
  await db.query(
    `UPDATE payments SET advance_amount = $2, payee_snapshot = $3,
            hold_expires_at = least(now() + make_interval(mins => $4), (($5::date + $6::time) AT TIME ZONE 'Asia/Karachi'))
      WHERE payment_id = $1`,
    [paymentId, advance, JSON.stringify({ accountTitle: account.account_title, bankName: account.bank_name, accountNumber: account.account_number, instructions: account.instructions, capturedAt: new Date().toISOString() }), PAYMENT_HOLD_MINUTES, booking.slot_date, booking.start_time],
  );
  await event(db, paymentId, booking.booking_id, playerId, 'player', 'created', advance, null);
}

async function event(db: Queryable, paymentId: string, bookingId: string, actorId: string | null, role: string, kind: string, amount: number | null, note: string | null) {
  await db.query(
    'INSERT INTO payment_events (payment_id, booking_id, actor_id, actor_role, event, amount, note) VALUES ($1, $2, $3, $4, $5, $6, $7)',
    [paymentId, bookingId, actorId, role, kind, amount, note],
  );
}

interface TransferRow {
  payment_id: string;
  payment_status: string;
  payment_method: string;
  amount: string;
  advance_amount: string | null;
  hold_expires_at: Date | null;
  payee_snapshot: { accountTitle: string; bankName: string; accountNumber: string; instructions: string; capturedAt: string } | null;
  submitted_amount: string | null;
  submitted_reference: string | null;
  submitted_at: Date | null;
  has_receipt: boolean;
  reviewed_at: Date | null;
  review_note: string | null;
  approved_amount: string | null;
  balance_received_at: Date | null;
}

const TRANSFER_SELECT = `SELECT payment_id, payment_status, payment_method, amount, advance_amount, hold_expires_at, payee_snapshot,
       submitted_amount, submitted_reference, submitted_at, receipt_image IS NOT NULL AS has_receipt, reviewed_at, review_note,
       approved_amount, balance_received_at
  FROM payments WHERE booking_id = $1 AND payment_method = 'Bank Transfer' ORDER BY payment_id DESC LIMIT 1`;

type Viewer = 'player' | 'owner' | 'staff' | 'admin';

/** The booking's player, its venue's owner or staff, or an admin; anyone else gets "not found". */
async function viewerOf(req: Request, row: BookingRow, db: Queryable): Promise<Viewer> {
  const auth = authOf(req);
  if (row.user_id === auth.userId) return 'player';
  if (row.owner_id === auth.userId) return 'owner';
  if (auth.role === 'admin') return 'admin';
  if (auth.role === 'facility_staff' && (await managesGround(db, row.ground_id, auth.userId))) return 'staff';
  throw notFound('Booking not found. It may have been removed.');
}

function verification(t: TransferRow, bookingStatus: string) {
  if (t.payment_status === 'Paid' || t.payment_status === 'Refunded') return 'approved';
  if (t.payment_status === 'Submitted') return 'awaiting_review';
  if (t.payment_status === 'Cancelled' || bookingStatus === 'Cancelled' || bookingStatus === 'Rejected') return 'closed';
  return t.review_note ? 'rejected' : 'awaiting_submission';
}

async function transferView(row: BookingRow, t: TransferRow, viewer: Viewer, db: Queryable) {
  const { rows: events } = await db.query<{ event: string; actor_role: string; amount: string | null; note: string | null; created_at: Date }>(
    'SELECT event, actor_role, amount, note, created_at FROM payment_events WHERE payment_id = $1 ORDER BY created_at, event_id',
    [t.payment_id],
  );
  const current = await paymentAccount(row.owner_id, db);
  const amount = Number(t.amount);
  const approved = t.approved_amount === null ? null : Number(t.approved_amount);
  return {
    bookingId: row.booking_id,
    reference: reference(row.booking_id),
    status: verification(t, row.booking_status),
    amount,
    advanceDue: Number(t.advance_amount ?? t.amount),
    ...(t.hold_expires_at && t.payment_status === 'Pending' ? { holdExpiresAt: t.hold_expires_at.toISOString() } : {}),
    payee: t.payee_snapshot,
    // The owner changed their details after this booking was made: the player is told to check with the venue.
    payeeChanged: !!(t.payee_snapshot && current && current.updated_at.getTime() > Date.parse(t.payee_snapshot.capturedAt)),
    hasQr: !!current?.has_qr,
    ...(t.submitted_at
      ? { submission: { amount: Number(t.submitted_amount), reference: t.submitted_reference, at: t.submitted_at.toISOString(), hasReceipt: t.has_receipt } }
      : {}),
    ...(t.review_note ? { reviewNote: t.review_note } : {}),
    ...(approved !== null ? { approvedAmount: approved, balanceDue: t.balance_received_at ? 0 : Math.max(0, amount - approved) } : {}),
    ...(t.balance_received_at ? { balanceReceivedAt: t.balance_received_at.toISOString() } : {}),
    history: events.map((e) => ({ event: e.event, by: e.actor_role, ...(e.amount !== null ? { amount: Number(e.amount) } : {}), ...(e.note ? { note: e.note } : {}), at: e.created_at.toISOString() })),
    canSubmit: viewer === 'player' && t.payment_status === 'Pending' && row.booking_status === 'Pending' && (!t.hold_expires_at || t.hold_expires_at > new Date()),
    canReview: (viewer === 'owner' || viewer === 'staff') && t.payment_status === 'Submitted' && row.booking_status === 'Pending',
  };
}

async function loadTransfer(bookingId: string, db: Queryable, lock = false): Promise<TransferRow> {
  const { rows } = await db.query<TransferRow>(lock ? `${TRANSFER_SELECT} FOR UPDATE` : TRANSFER_SELECT, [bookingId]);
  if (!rows[0]) throw notFound('This booking isn’t paid by bank transfer.');
  return rows[0];
}

export const manualPaymentsRouter = Router();
// Scoped to /bookings/:id/payment: the bookings router shares the /bookings prefix and does its own checks.
manualPaymentsRouter.use('/:id/payment', requireAuth, paymentWriteLimiter);

manualPaymentsRouter.get('/:id/payment', async (req, res) => {
  const id = parseId(req.params.id, 'Booking');
  await pool.query('SELECT expire_payment_holds()');
  const row = await loadBooking(id);
  const viewer = await viewerOf(req, row, pool);
  res.json(await transferView(row, await loadTransfer(id, pool), viewer, pool));
});

/** The venue's QR code, for the booking's player (and the venue itself). */
manualPaymentsRouter.get('/:id/payment/qr', async (req, res) => {
  const id = parseId(req.params.id, 'Booking');
  const row = await loadBooking(id);
  await viewerOf(req, row, pool);
  await loadTransfer(id, pool);
  const { rows } = await pool.query<{ qr_image: Buffer; qr_mime: string }>('SELECT qr_image, qr_mime FROM owner_payment_accounts WHERE owner_id = $1 AND qr_image IS NOT NULL', [row.owner_id]);
  if (!rows[0]) throw notFound('This venue hasn’t added a QR code.');
  sendImage(res, rows[0].qr_image, rows[0].qr_mime);
});

manualPaymentsRouter.get('/:id/payment/receipt', async (req, res) => {
  const id = parseId(req.params.id, 'Booking');
  const row = await loadBooking(id);
  await viewerOf(req, row, pool);
  const { rows } = await pool.query<{ receipt_image: Buffer; receipt_mime: string }>(
    `SELECT receipt_image, receipt_mime FROM payments WHERE booking_id = $1 AND payment_method = 'Bank Transfer' AND receipt_image IS NOT NULL ORDER BY payment_id DESC LIMIT 1`,
    [id],
  );
  if (!rows[0]) throw notFound('No receipt was uploaded.');
  sendImage(res, rows[0].receipt_image, rows[0].receipt_mime);
});

const submissionBody = z
  .object({
    amount: z.number({ error: 'Enter the amount you sent.' }).positive('Enter the amount you sent.').max(10_000_000),
    reference: z.string().trim().min(4, 'Enter the transaction reference from your bank (at least 4 characters).').max(100, 'At most 100 characters.'),
    receiptImage: z.string().max(1_500_000).optional(),
  })
  .strict();

/** The player says what they sent. The booking stays pending until the owner checks their account. */
manualPaymentsRouter.post('/:id/payment/submission', requireRole('player', 'team_captain'), async (req, res) => {
  const id = parseId(req.params.id, 'Booking');
  const me = authOf(req).userId;
  const body = submissionBody.parse(req.body);
  const receipt = body.receiptImage ? decodeImage(body.receiptImage, RECEIPT_MAX_BYTES, 'The receipt') : null;
  await pool.query('SELECT expire_payment_holds()');
  const out = await withTransaction(async (db) => {
    const row = await lockBooking(db, id);
    if (row.user_id !== me) throw notFound('Booking not found. It may have been removed.');
    const t = await loadTransfer(id, db, true);
    if (t.payment_status === 'Submitted') throw conflict('You’ve already sent your payment details. The venue is checking them.');
    if (t.payment_status === 'Paid') throw conflict('This payment is already approved.');
    if (t.payment_status !== 'Pending' || row.booking_status !== 'Pending') throw conflict('This booking is no longer waiting for payment.');
    if (t.hold_expires_at && t.hold_expires_at <= new Date()) throw conflict('The hold on this booking has run out. Please book again.');
    const advance = Number(t.advance_amount ?? t.amount);
    if (body.amount < advance) throw new HttpError(422, `The venue asks for at least ${pkr(advance)} up front.`);
    if (body.amount > Number(t.amount)) throw new HttpError(422, `That’s more than the booking costs (${pkr(Number(t.amount))}).`);
    // One bank transaction pays for one booking: the same reference at the same venue owner is refused.
    const { rows: reused } = await db.query(
      `SELECT 1 FROM payments p JOIN bookings b ON b.booking_id = p.booking_id JOIN slots s ON s.slot_id = b.slot_id
         JOIN courts c ON c.court_id = s.court_id JOIN grounds g ON g.ground_id = c.ground_id
        WHERE lower(p.submitted_reference) = lower($1) AND g.owner_id = $2 AND p.payment_id <> $3 AND p.payment_status IN ('Submitted', 'Paid')`,
      [body.reference, row.owner_id, t.payment_id],
    );
    if (reused.length) throw conflict('That transaction reference was already used for another booking.');
    await db.query(
      `UPDATE payments SET payment_status = 'Submitted', submitted_amount = $2, submitted_reference = $3, submitted_at = now(),
              receipt_image = $4, receipt_mime = $5, hold_expires_at = NULL, updated_at = CURRENT_TIMESTAMP
        WHERE payment_id = $1`,
      [t.payment_id, body.amount, body.reference, receipt?.bytes ?? null, receipt?.mime ?? null],
    );
    await event(db, t.payment_id, id, me, 'player', 'submitted', body.amount, `Reference ${body.reference}${receipt ? ', receipt attached' : ''}`);
    await notifyFacility(db, row, 'Transfer to verify', `${row.first_name} says they sent ${pkr(body.amount)} for ${describe(row)} (${reference(id)}, reference ${body.reference}). Check your account, then approve or reject.`);
    return transferView(await loadBooking(id, db), await loadTransfer(id, db), 'player', db);
  });
  res.json(out);
});

const reviewBody = z.discriminatedUnion('decision', [
  z.object({ decision: z.literal('approve'), note: z.string().trim().max(500).optional() }).strict(),
  z.object({ decision: z.literal('reject'), note: z.string().trim().min(5, 'Tell the player what’s wrong (at least 5 characters).').max(500) }).strict(),
], { error: 'Choose approve or reject.' });

/** The owner or their staff, after checking their own bank account. Approving confirms the booking. */
manualPaymentsRouter.post('/:id/payment/review', requireRole('ground_owner', 'facility_staff'), async (req, res) => {
  const id = parseId(req.params.id, 'Booking');
  const me = authOf(req);
  const body = reviewBody.parse(req.body);
  await pool.query('SELECT settle_due_bookings()');
  await pool.query('SELECT expire_payment_holds()');
  const out = await withTransaction(async (db) => {
    const row = await lockBooking(db, id);
    const viewer = await viewerOf(req, row, db);
    if (viewer !== 'owner' && viewer !== 'staff') throw notFound('Booking not found. It may have been removed.');
    const t = await loadTransfer(id, db, true);
    if (t.payment_status === 'Paid') throw conflict('This payment is already approved.');
    if (t.payment_status !== 'Submitted') throw conflict('There’s no submitted payment to review.');
    if (row.booking_status !== 'Pending') {
      throw conflict('This booking has already ended, so the transfer can’t be approved. If you received money, return it to the player.');
    }
    const role = viewer;
    if (body.decision === 'approve') {
      const { rows } = await db.query<{ started: boolean }>(`SELECT ($1::date + $2::time) <= app_now() AS started`, [row.slot_date, row.start_time]);
      if (rows[0]!.started) throw conflict('This session has already started, so the booking can’t be confirmed. If you received money, return it to the player.');
      const received = Number(t.submitted_amount);
      const full = received >= Number(t.amount);
      await db.query(
        `UPDATE payments SET payment_status = 'Paid', paid_at = CURRENT_TIMESTAMP, approved_amount = $2, reviewed_by = $3, reviewed_at = now(),
                review_note = $4, transaction_reference = submitted_reference, balance_received_at = CASE WHEN $5 THEN now() END,
                updated_at = CURRENT_TIMESTAMP
          WHERE payment_id = $1`,
        [t.payment_id, received, me.userId, body.note || null, full],
      );
      await db.query(`UPDATE bookings SET booking_status = 'Confirmed', confirmed_at = now(), payment_status = CASE WHEN $2 THEN 'Paid' ELSE payment_status END WHERE booking_id = $1`, [id, full]);
      await event(db, t.payment_id, id, me.userId, role, 'approved', received, body.note || null);
      const balance = Number(t.amount) - received;
      await notify(db, row.user_id, 'Payment approved', `${row.ground_name} received your ${pkr(received)}. ${describe(row)} is confirmed.${balance > 0 ? ` Pay the remaining ${pkr(balance)} at the venue.` : ''}${CHECK_IN_HINT}`, id);
      await notifyFacility(db, row, 'Booking confirmed', `${reference(id)} is confirmed after the transfer was approved.`);
    } else {
      // Back to waiting for the player, with a fresh hold, so they can correct the details and send them again.
      await db.query(
        `UPDATE payments SET payment_status = 'Pending', reviewed_by = $2, reviewed_at = now(), review_note = $3, receipt_image = NULL, receipt_mime = NULL,
                hold_expires_at = least(now() + make_interval(mins => $4), (($5::date + $6::time) AT TIME ZONE 'Asia/Karachi')), updated_at = CURRENT_TIMESTAMP
          WHERE payment_id = $1`,
        [t.payment_id, me.userId, body.note, PAYMENT_HOLD_MINUTES, row.slot_date, row.start_time],
      );
      await event(db, t.payment_id, id, me.userId, role, 'rejected', Number(t.submitted_amount), body.note);
      await notify(db, row.user_id, 'Payment not verified', `${row.ground_name} couldn’t verify your transfer for ${describe(row)}: ${body.note} Send the correct details within ${PAYMENT_HOLD_MINUTES} minutes to keep the booking.`, id);
    }
    return transferView(await loadBooking(id, db), await loadTransfer(id, db), viewer, db);
  });
  res.json(out);
});

/** The rest of a part-paid booking, collected at the venue. */
manualPaymentsRouter.post('/:id/payment/balance', requireRole('ground_owner', 'facility_staff'), async (req, res) => {
  const id = parseId(req.params.id, 'Booking');
  const me = authOf(req);
  z.object({}).strict().parse(req.body ?? {});
  const row = await withTransaction(async (db) => {
    const b = await lockBooking(db, id);
    const viewer = await viewerOf(req, b, db);
    if (viewer !== 'owner' && viewer !== 'staff') throw notFound('Booking not found. It may have been removed.');
    const t = await loadTransfer(id, db, true);
    if (t.payment_status !== 'Paid') throw conflict('Approve the advance payment first.');
    if (t.balance_received_at) throw conflict('The balance is already recorded as received.');
    if (b.booking_status !== 'Confirmed' && b.booking_status !== 'Completed') throw conflict('This booking was cancelled, so there is no balance to collect.');
    await db.query(`UPDATE payments SET balance_received_at = now(), updated_at = CURRENT_TIMESTAMP WHERE payment_id = $1`, [t.payment_id]);
    await db.query(`UPDATE bookings SET payment_status = 'Paid' WHERE booking_id = $1`, [id]);
    await event(db, t.payment_id, id, me.userId, viewer, 'balance_received', Number(t.amount) - Number(t.approved_amount ?? 0), null);
    return loadBooking(id, db);
  });
  res.json(toBooking(row, 'venue'));
});
