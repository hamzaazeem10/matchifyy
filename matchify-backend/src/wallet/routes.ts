import { Router } from 'express';
import { z } from 'zod';
import { authOf, requireAuth, requireRole, requireVerifiedEmail } from '../auth/middleware.js';
import { pool, withTransaction, type Queryable } from '../db.js';
import { config } from '../config.js';
import { conflict, HttpError } from '../errors.js';
import { pkr } from '../bookings/actions.js';
import { reference } from '../bookings/view.js';
import { rateLimit } from 'express-rate-limit';
import { limiterStore } from '../rateLimitStore.js';
import { log } from '../logger.js';
import { parseId } from '../venues/access.js';
import { isSameRequest } from './money.js';
import { cardPaymentsEnabled } from '../payments/stripe.js';

/**
 * The Matchify wallet. Every change goes through the database's wallet_post(), which locks the user,
 * keeps the balance and the ledger in step, refuses to go below zero, and ignores a repeated idempotency key.
 * Top-ups and payouts are simulated for the project: no real money moves.
 */
export const walletRouter = Router();
walletRouter.use(requireAuth);

interface TxRow {
  wallet_tx_id: string;
  amount: number;
  type: string;
  balance_after: number;
  related_booking_id: string | null;
  notes: string | null;
  created_at: Date;
}

const toTx = (r: TxRow) => ({
  id: r.wallet_tx_id,
  amount: Number(r.amount),
  type: r.type,
  balanceAfter: Number(r.balance_after),
  ...(r.related_booking_id ? { bookingId: r.related_booking_id, bookingReference: reference(r.related_booking_id) } : {}),
  description: r.notes ?? '',
  createdAt: r.created_at.toISOString(),
});

async function balanceOf(userId: string, db: Queryable = pool): Promise<number> {
  const { rows } = await db.query<{ wallet_balance: number }>('SELECT wallet_balance FROM users WHERE user_id = $1', [userId]);
  return Number(rows[0]?.wallet_balance ?? 0);
}

walletRouter.get('/', async (req, res) => {
  const userId = authOf(req).userId;
  const { rows } = await pool.query<TxRow>(
    'SELECT * FROM wallet_transactions WHERE user_id = $1 ORDER BY created_at DESC, wallet_tx_id DESC LIMIT 10',
    [userId],
  );
  res.json({ balance: await balanceOf(userId), recent: rows.map(toTx), demoMoney: config.walletDemoMoney, cardPayments: cardPaymentsEnabled() });
});

const TX_TYPES = ['topup', 'booking_payment', 'refund', 'payout', 'adjustment', 'earning', 'earning_reversal'] as const;
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.');
const txQuery = z
  .object({
    page: z.coerce.number().int().min(1).optional(),
    page_size: z.coerce.number().int().min(1).transform((n) => Math.min(n, 100)).optional(),
    type: z.enum(TX_TYPES).optional(),
    from: day.optional(),
    to: day.optional(),
  })
  .strict()
  .refine((q) => !q.from || !q.to || q.from <= q.to, { message: '"from" must be on or before "to".', path: ['from'] });

/** Own transactions only, newest first; filter by type and by Pakistan calendar day. */
walletRouter.get('/transactions', async (req, res) => {
  const userId = authOf(req).userId;
  const q = txQuery.parse(req.query);
  const pageSize = q.page_size ?? 20;
  const filter = `user_id = $1 AND ($2::text IS NULL OR type = $2)
    AND ($3::date IS NULL OR (created_at AT TIME ZONE 'Asia/Karachi')::date >= $3::date)
    AND ($4::date IS NULL OR (created_at AT TIME ZONE 'Asia/Karachi')::date <= $4::date)`;
  const args = [userId, q.type ?? null, q.from ?? null, q.to ?? null];
  const { rows: count } = await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM wallet_transactions WHERE ${filter}`, args);
  const total = count[0]!.n;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(q.page ?? 1, totalPages);
  const { rows } = await pool.query<TxRow>(
    `SELECT * FROM wallet_transactions WHERE ${filter} ORDER BY created_at DESC, wallet_tx_id DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
    args,
  );
  res.json({ data: rows.map(toTx), page, pageSize, total, totalPages });
});

const MIN = 100;
const MAX = 50_000;
const moveBody = z.object({
  amount: z
    .number({ error: 'Enter an amount.' })
    .int('Use whole rupees.')
    .min(MIN, `The smallest amount is ${pkr(MIN)}.`)
    .max(MAX, `The largest amount at once is ${pkr(MAX)}.`),
  idempotency_key: z.string().uuid('Please refresh the page and try again.'),
}).strict();

/** The key may come in the body or as an Idempotency-Key header (the body wins when both are sent). */
const withKey = (req: { body: unknown; get(name: string): string | undefined }) => {
  const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
  const header = req.get('Idempotency-Key');
  return body.idempotency_key === undefined && header ? { ...body, idempotency_key: header } : body;
};

const moneyLimiter = rateLimit({
  windowMs: 10 * 60_000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: limiterStore('wallet'),
  keyGenerator: (req) => `wallet:${authOf(req).userId}`,
  skip: () => !config.RATE_LIMIT,
  handler: (_req, res) => void res.status(429).json({ message: 'Too many wallet requests. Please wait a few minutes and try again.' }),
});

/** Runs one wallet change; a repeated key returns the first result instead of moving money twice. */
async function move(userId: string, amount: number, type: 'topup' | 'payout', key: string, notes: string) {
  return withTransaction(async (db) => {
    const { rows: prior } = await db.query<{ user_id: string; amount: string; type: string }>(
      'SELECT user_id, amount, type FROM wallet_transactions WHERE idempotency_key = $1',
      [key],
    );
    if (prior[0] && prior[0].user_id !== userId) throw conflict('Please refresh the page and try again.');
    // Same key, different request: refuse instead of silently returning the other result.
    if (prior[0] && !isSameRequest({ type: prior[0].type, amount: Number(prior[0].amount) }, type, amount)) {
      throw new HttpError(422, 'This request reuses a reference from a different payment. Please refresh the page and try again.');
    }
    if (!prior[0] && type === 'topup') {
      await db.query('SELECT 1 FROM users WHERE user_id = $1 FOR UPDATE', [userId]); // one cap check at a time per user
      const { rows: today } = await db.query<{ total: string }>(
        `SELECT coalesce(sum(amount), 0) AS total FROM wallet_transactions
          WHERE user_id = $1 AND type = 'topup' AND (created_at AT TIME ZONE 'Asia/Karachi')::date = app_now()::date`,
        [userId],
      );
      const left = config.WALLET_DAILY_TOPUP_CAP - Number(today[0]!.total);
      if (amount > left) {
        throw new HttpError(422, `Daily top-up limit is ${pkr(config.WALLET_DAILY_TOPUP_CAP)}. You can add up to ${pkr(Math.max(0, left))} more today.`, { amount: 'Over the daily limit.' });
      }
    }
    const { rows } = await db.query<TxRow>('SELECT * FROM wallet_post($1, $2, $3, NULL, $4, $5)', [userId, amount, type, key, notes]);
    log.info('[wallet] simulated money movement', { userId, type, amount }); // no card or bank data exists to log
    return { balance: await balanceOf(userId, db), transaction: toTx(rows[0]!), simulated: true };
  });
}

/** No payment provider is connected: money can only be "moved" in demo mode (WALLET_DEMO_MONEY). */
const NO_REAL_PAYMENTS = 'Adding or withdrawing money isn’t available yet: no payment provider is connected. You can still pay at the venue or by bank transfer.';
function requireDemoMoney(): void {
  if (!config.walletDemoMoney) throw new HttpError(503, NO_REAL_PAYMENTS);
}

walletRouter.post('/topup', requireRole('player', 'team_captain', 'ground_owner'), requireVerifiedEmail, moneyLimiter, async (req, res) => {
  requireDemoMoney();
  const body = moveBody.parse(withKey(req));
  res.status(201).json(await move(authOf(req).userId, body.amount, 'topup', body.idempotency_key, 'Wallet top-up (demo)'));
});

walletRouter.post('/payout', requireRole('ground_owner'), requireVerifiedEmail, moneyLimiter, async (req, res) => {
  requireDemoMoney();
  const body = moveBody.parse(withKey(req));
  res.status(201).json(await move(authOf(req).userId, -body.amount, 'payout', body.idempotency_key, 'Payout to bank account (demo)'));
});

// ------------------------------------------------------------------ admin
/**
 * Reconciliation: every wallet's balance must equal the sum of its ledger, and its newest ledger row must show that
 * balance. Mismatches are reported, never fixed automatically.
 */
walletRouter.get('/admin/reconciliation', requireRole('admin'), async (req, res) => {
  const { rows } = await pool.query<{ user_id: string; balance: string; ledger_sum: string; last_balance_after: string | null }>(
    `SELECT u.user_id, u.wallet_balance AS balance, coalesce(t.total, 0) AS ledger_sum, l.balance_after AS last_balance_after
       FROM users u
       LEFT JOIN (SELECT user_id, sum(amount) AS total FROM wallet_transactions GROUP BY user_id) t ON t.user_id = u.user_id
       LEFT JOIN LATERAL (SELECT balance_after FROM wallet_transactions w WHERE w.user_id = u.user_id
                           ORDER BY created_at DESC, wallet_tx_id DESC LIMIT 1) l ON true
      WHERE u.wallet_balance <> coalesce(t.total, 0) OR (l.balance_after IS NOT NULL AND l.balance_after <> u.wallet_balance)`,
  );
  const { rows: n } = await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM users');
  log.info('[wallet] reconciliation run', { adminId: authOf(req).userId, mismatches: rows.length });
  res.json({
    checked: n[0]!.n,
    ok: rows.length === 0,
    mismatches: rows.map((r) => ({
      userId: r.user_id,
      balance: Number(r.balance),
      ledgerSum: Number(r.ledger_sum),
      lastBalanceAfter: r.last_balance_after === null ? null : Number(r.last_balance_after),
    })),
  });
});

/** An admin looks at one user's wallet (logged: who looked at whose). */
walletRouter.get('/admin/users/:id', requireRole('admin'), async (req, res) => {
  const id = parseId(req.params.id, 'User');
  const { rows: u } = await pool.query('SELECT 1 FROM users WHERE user_id = $1', [id]);
  if (!u[0]) throw new HttpError(404, 'User not found.');
  const { rows } = await pool.query<TxRow>(
    'SELECT * FROM wallet_transactions WHERE user_id = $1 ORDER BY created_at DESC, wallet_tx_id DESC LIMIT 50',
    [id],
  );
  log.info('[wallet] admin viewed a wallet', { adminId: authOf(req).userId, userId: id });
  res.json({ balance: await balanceOf(id), recent: rows.map(toTx) });
});
