import express, { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { authOf, requireAuth, requireRole, requireVerifiedEmail } from '../auth/middleware.js';
import { pkr } from '../bookings/actions.js';
import { config } from '../config.js';
import { pool, withTransaction } from '../db.js';
import { badRequest, HttpError, notFound } from '../errors.js';
import { log } from '../logger.js';
import { limiterStore } from '../rateLimitStore.js';
import {
  cardPaymentsEnabled,
  createCheckoutSession,
  retrieveCheckoutSession,
  toMinorUnits,
  verifyWebhookSignature,
  type CheckoutSession,
} from '../payments/stripe.js';

/**
 * Adding money to the wallet by card, through Stripe Checkout (6.7). The player is sent to Stripe's page, pays there,
 * and comes back; the wallet is credited once Stripe says the session is paid, either when the player returns
 * (POST /wallet/card-checkout/confirm) or when Stripe calls the webhook, whichever comes first. Both paths credit
 * through wallet_post with the same ledger key, so a payment can never be added twice.
 */
export const cardWalletRouter = Router();
cardWalletRouter.use(requireAuth);

/** Stripe's smallest charge is about USD 0.50; PKR 500 keeps clear of it and of fees on tiny amounts. */
export const CARD_MIN = 500;
export const CARD_MAX = 50_000;
const NOT_SET_UP = 'Card payments aren’t set up on this server yet. You can pay from your wallet, by bank transfer or at the venue.';

const limiter = rateLimit({
  windowMs: 10 * 60_000,
  limit: 10,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  store: limiterStore('card'),
  keyGenerator: (req) => `card:${authOf(req).userId}`,
  skip: () => !config.RATE_LIMIT,
  handler: (_req, res) => void res.status(429).json({ message: 'Too many card payment attempts. Please wait a few minutes and try again.' }),
});

/** Where Stripe sends the player back: a path inside the web app only, never another site. */
const returnPath = z
  .string()
  .max(300)
  .regex(/^\/(?!\/)[A-Za-z0-9/_\-?=&.%]*$/, 'Invalid return address.')
  .refine((p) => !p.includes('card_checkout='), 'Invalid return address.');

const startBody = z
  .object({
    amount: z
      .number({ error: 'Enter an amount.' })
      .int('Use whole rupees.')
      .min(CARD_MIN, `The smallest card payment is ${pkr(CARD_MIN)}.`)
      .max(CARD_MAX, `The largest card payment at once is ${pkr(CARD_MAX)}.`),
    return_path: returnPath.default('/wallet'),
    idempotency_key: z.string().uuid('Please refresh the page and try again.'),
  })
  .strict();

const withParam = (path: string, value: string) => `${config.APP_URL.replace(/\/$/, '')}${path}${path.includes('?') ? '&' : '?'}card_checkout=${value}`;

/** POST /wallet/card-checkout — starts a Stripe Checkout for `amount` and returns the page to send the player to. */
cardWalletRouter.post('/card-checkout', requireRole('player', 'team_captain', 'ground_owner'), requireVerifiedEmail, limiter, async (req, res) => {
  if (!cardPaymentsEnabled()) throw new HttpError(503, NOT_SET_UP);
  const auth = authOf(req);
  const body = startBody.parse(req.body);

  // Same daily cap as every other top-up, counted with card payments still in progress.
  const { rows: today } = await pool.query<{ total: string }>(
    `SELECT coalesce((SELECT sum(amount) FROM wallet_transactions
                       WHERE user_id = $1 AND type = 'topup' AND (created_at AT TIME ZONE 'Asia/Karachi')::date = app_now()::date), 0)
          + coalesce((SELECT sum(amount) FROM card_checkouts
                       WHERE user_id = $1 AND status = 'open' AND created_at > now() - interval '1 day'), 0) AS total`,
    [auth.userId],
  );
  const left = config.WALLET_DAILY_TOPUP_CAP - Number(today[0]!.total);
  if (body.amount > left) {
    throw new HttpError(422, `Daily top-up limit is ${pkr(config.WALLET_DAILY_TOPUP_CAP)}. You can add up to ${pkr(Math.max(0, left))} more today.`, { amount: 'Over the daily limit.' });
  }

  const { rows: u } = await pool.query<{ email: string }>('SELECT email FROM users WHERE user_id = $1', [auth.userId]);
  const session = await createCheckoutSession({
    amount: body.amount,
    userId: auth.userId,
    email: u[0]!.email,
    // Stripe fills in {CHECKOUT_SESSION_ID} itself, so it must stay un-encoded.
    successUrl: withParam(body.return_path, '{CHECKOUT_SESSION_ID}'),
    cancelUrl: withParam(body.return_path, 'cancelled'),
    idempotencyKey: `matchify-topup-${auth.userId}-${body.idempotency_key}`,
  });
  if (!session.url) throw new HttpError(502, 'The card payment couldn’t be started. Please try again, or pay another way.');
  await pool.query(
    `INSERT INTO card_checkouts (checkout_id, user_id, amount) VALUES ($1, $2, $3) ON CONFLICT (checkout_id) DO NOTHING`,
    [session.id, auth.userId, body.amount],
  );
  log.info('[card] checkout started', { userId: auth.userId, amount: body.amount, checkoutId: session.id });
  res.status(201).json({ checkoutId: session.id, url: session.url });
});

type CreditResult = { status: 'paid' | 'open' | 'expired' | 'failed'; amount: number; balance: number; credited: boolean };

/**
 * Credits a paid checkout to its owner's wallet once. `session` is what Stripe says about it now. Returns the state.
 * The amount, currency and account are checked against what we stored when the checkout started, never trusted from
 * the request.
 */
export async function settleCheckout(checkoutId: string, session: CheckoutSession, expectedUserId?: string): Promise<CreditResult> {
  return withTransaction(async (db) => {
    const { rows } = await db.query<{ user_id: string; amount: string; status: CreditResult['status'] }>(
      'SELECT user_id, amount, status FROM card_checkouts WHERE checkout_id = $1 FOR UPDATE',
      [checkoutId],
    );
    const row = rows[0];
    if (!row || (expectedUserId && row.user_id !== expectedUserId)) throw notFound('That card payment wasn’t found.');
    const amount = Number(row.amount);
    const balance = async () =>
      Number((await db.query<{ b: string }>('SELECT wallet_balance AS b FROM users WHERE user_id = $1', [row.user_id])).rows[0]!.b);

    if (row.status === 'paid') return { status: 'paid', amount, balance: await balance(), credited: false };

    const matches =
      session.id === checkoutId &&
      session.metadata?.user_id === row.user_id &&
      session.amount_total === toMinorUnits(amount) &&
      (session.currency ?? '').toLowerCase() === config.STRIPE_CURRENCY;
    if (!matches) {
      log.error('[card] checkout does not match what was started', { checkoutId, userId: row.user_id });
      await db.query(`UPDATE card_checkouts SET status = 'failed', completed_at = now() WHERE checkout_id = $1`, [checkoutId]);
      return { status: 'failed', amount, balance: await balance(), credited: false };
    }
    if (session.payment_status !== 'paid') {
      if (session.status === 'expired') {
        await db.query(`UPDATE card_checkouts SET status = 'expired', completed_at = now() WHERE checkout_id = $1`, [checkoutId]);
        return { status: 'expired', amount, balance: await balance(), credited: false };
      }
      return { status: 'open', amount, balance: await balance(), credited: false };
    }

    const { rows: tx } = await db.query<{ wallet_tx_id: string }>(
      `SELECT wallet_tx_id FROM wallet_post($1, $2, 'topup', NULL, ledger_key($3), $4)`,
      [row.user_id, amount, `card:${checkoutId}`, `Card top-up (Stripe ${checkoutId.slice(-8)})`],
    );
    await db.query(
      `UPDATE card_checkouts SET status = 'paid', wallet_tx_id = $2, completed_at = now() WHERE checkout_id = $1`,
      [checkoutId, tx[0]!.wallet_tx_id],
    );
    await db.query(
      `INSERT INTO notifications (user_id, notification_type, title, message, related_wallet_tx_id)
       VALUES ($1, 'payment', 'Wallet topped up', $2, $3)`,
      [row.user_id, `${pkr(amount)} was added to your wallet by card.`, tx[0]!.wallet_tx_id],
    );
    log.info('[card] wallet credited', { userId: row.user_id, amount, checkoutId });
    return { status: 'paid', amount, balance: await balance(), credited: true };
  });
}

const confirmBody = z.object({ checkout_id: z.string().regex(/^cs_[A-Za-z0-9_]{8,250}$/, 'That card payment wasn’t found.') }).strict();

/** POST /wallet/card-checkout/confirm — the player is back from Stripe: check with Stripe and credit the wallet. */
cardWalletRouter.post('/card-checkout/confirm', async (req, res) => {
  if (!cardPaymentsEnabled()) throw new HttpError(503, NOT_SET_UP);
  const auth = authOf(req);
  const { checkout_id } = confirmBody.parse(req.body);
  const { rows } = await pool.query('SELECT 1 FROM card_checkouts WHERE checkout_id = $1 AND user_id = $2', [checkout_id, auth.userId]);
  if (!rows[0]) throw notFound('That card payment wasn’t found.');
  const session = await retrieveCheckoutSession(checkout_id);
  res.json(await settleCheckout(checkout_id, session, auth.userId));
});

// ------------------------------------------------------------------ webhook
/**
 * POST /api/payments/stripe/webhook — Stripe tells us a checkout finished, even if the player closed the tab before
 * coming back. Mounted before express.json(): the signature is over the exact raw body.
 */
export const stripeWebhookRouter = Router();
stripeWebhookRouter.post('/', express.raw({ type: 'application/json', limit: '256kb' }), async (req, res) => {
  if (!config.STRIPE_WEBHOOK_SECRET) throw new HttpError(503, 'Webhook not configured.');
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
  if (!verifyWebhookSignature(raw, req.get('stripe-signature'), config.STRIPE_WEBHOOK_SECRET)) throw badRequest('Invalid signature.');
  let event: { type?: string; data?: { object?: CheckoutSession } };
  try {
    event = JSON.parse(raw.toString('utf8'));
  } catch {
    throw badRequest('Invalid payload.');
  }
  const session = event.data?.object;
  if (
    session?.id &&
    (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded' || event.type === 'checkout.session.expired')
  ) {
    const { rows } = await pool.query('SELECT 1 FROM card_checkouts WHERE checkout_id = $1', [session.id]);
    if (rows[0]) await settleCheckout(session.id, session);
  }
  res.json({ received: true });
});
