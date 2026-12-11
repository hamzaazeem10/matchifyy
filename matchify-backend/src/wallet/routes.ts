import { Router } from 'express';
import { z } from 'zod';
import { authOf, requireAuth, requireRole, requireVerifiedEmail } from '../auth/middleware.js';
import { pool, withTransaction, type Queryable } from '../db.js';
import { config } from '../config.js';
import { conflict, HttpError } from '../errors.js';
import { pkr } from '../bookings/actions.js';
import { reference } from '../bookings/view.js';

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
  res.json({ balance: await balanceOf(userId), recent: rows.map(toTx), demoMoney: config.walletDemoMoney });
});

walletRouter.get('/transactions', async (req, res) => {
  const userId = authOf(req).userId;
  const q = z
    .object({ page: z.coerce.number().int().min(1).optional(), page_size: z.coerce.number().int().min(1).transform((n) => Math.min(n, 100)).optional() })
    .parse(req.query);
  const pageSize = q.page_size ?? 20;
  const { rows: count } = await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM wallet_transactions WHERE user_id = $1', [userId]);
  const total = count[0]!.n;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(q.page ?? 1, totalPages);
  const { rows } = await pool.query<TxRow>(
    `SELECT * FROM wallet_transactions WHERE user_id = $1 ORDER BY created_at DESC, wallet_tx_id DESC LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
    [userId],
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
});

/** Runs one wallet change; a repeated key returns the first result instead of moving money twice. */
async function move(userId: string, amount: number, type: 'topup' | 'payout', key: string, notes: string) {
  return withTransaction(async (db) => {
    const { rows: prior } = await db.query<{ user_id: string }>('SELECT user_id FROM wallet_transactions WHERE idempotency_key = $1', [key]);
    if (prior[0] && prior[0].user_id !== userId) throw conflict('Please refresh the page and try again.');
    const { rows } = await db.query<TxRow>('SELECT * FROM wallet_post($1, $2, $3, NULL, $4, $5)', [userId, amount, type, key, notes]);
    return { balance: await balanceOf(userId, db), transaction: toTx(rows[0]!) };
  });
}

/** No payment provider is connected: money can only be "moved" in demo mode (WALLET_DEMO_MONEY). */
const NO_REAL_PAYMENTS = 'Adding or withdrawing money isn’t available yet: no payment provider is connected. You can still pay at the venue or by bank transfer.';
function requireDemoMoney(): void {
  if (!config.walletDemoMoney) throw new HttpError(503, NO_REAL_PAYMENTS);
}

walletRouter.post('/topup', requireRole('player', 'team_captain', 'ground_owner'), requireVerifiedEmail, async (req, res) => {
  requireDemoMoney();
  const body = moveBody.parse(req.body);
  res.status(201).json(await move(authOf(req).userId, body.amount, 'topup', body.idempotency_key, 'Wallet top-up (demo)'));
});

walletRouter.post('/payout', requireRole('ground_owner'), requireVerifiedEmail, async (req, res) => {
  requireDemoMoney();
  const body = moveBody.parse(req.body);
  res.status(201).json(await move(authOf(req).userId, -body.amount, 'payout', body.idempotency_key, 'Payout to bank account (demo)'));
});
