import { createHmac, timingSafeEqual } from 'node:crypto';
import { config } from '../config.js';
import { HttpError } from '../errors.js';
import { log } from '../logger.js';

/**
 * A small client for the two Stripe Checkout calls Matchify needs, plus webhook signature checking. Card details are
 * typed on Stripe's own page and never reach Matchify. With test keys (sk_test_...) no real money moves: pay with
 * Stripe's test card 4242 4242 4242 4242, any future expiry and any CVC.
 */
export interface CheckoutSession {
  id: string;
  url: string | null;
  status: 'open' | 'complete' | 'expired';
  payment_status: 'paid' | 'unpaid' | 'no_payment_required';
  amount_total: number | null;
  currency: string | null;
  client_reference_id: string | null;
  metadata: Record<string, string>;
}

export function cardPaymentsEnabled(): boolean {
  return config.STRIPE_SECRET_KEY.trim() !== '';
}

/** Stripe counts PKR in paisa (two decimals), like USD in cents. */
export const toMinorUnits = (rupees: number) => Math.round(rupees * 100);

function form(params: Record<string, string | number>): string {
  return Object.entries(params)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join('&');
}

async function stripe<T>(method: 'GET' | 'POST', path: string, body?: Record<string, string | number>, idempotencyKey?: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${config.STRIPE_API_URL.replace(/\/$/, '')}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${config.STRIPE_SECRET_KEY}`,
        ...(body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
        ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
      },
      body: body ? form(body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
  } catch (error) {
    log.error('[stripe] request failed', { path, error: (error as Error).message });
    throw new HttpError(502, 'The card payment service didn’t respond. Please try again in a moment.');
  }
  const data = (await res.json().catch(() => ({}))) as T & { error?: { message?: string; type?: string } };
  if (!res.ok) {
    // Stripe's message can mention our configuration; log it, show the player something plain.
    log.error('[stripe] error response', { path, status: res.status, type: data.error?.type, message: data.error?.message });
    throw new HttpError(502, 'The card payment couldn’t be started. Please try again, or pay another way.');
  }
  return data;
}

export function createCheckoutSession(input: {
  amount: number;
  userId: string;
  email: string;
  successUrl: string;
  cancelUrl: string;
  idempotencyKey: string;
}): Promise<CheckoutSession> {
  return stripe<CheckoutSession>(
    'POST',
    '/v1/checkout/sessions',
    {
      mode: 'payment',
      'payment_method_types[0]': 'card',
      'line_items[0][quantity]': 1,
      'line_items[0][price_data][currency]': config.STRIPE_CURRENCY,
      'line_items[0][price_data][unit_amount]': toMinorUnits(input.amount),
      'line_items[0][price_data][product_data][name]': 'Matchify wallet top-up',
      client_reference_id: input.userId,
      customer_email: input.email,
      'metadata[user_id]': input.userId,
      'metadata[purpose]': 'wallet_topup',
      'metadata[amount]': input.amount,
      success_url: input.successUrl,
      cancel_url: input.cancelUrl,
    },
    input.idempotencyKey,
  );
}

export function retrieveCheckoutSession(id: string): Promise<CheckoutSession> {
  return stripe<CheckoutSession>('GET', `/v1/checkout/sessions/${encodeURIComponent(id)}`);
}

/**
 * Checks the Stripe-Signature header (t=timestamp,v1=hmac) against the raw request body, as Stripe documents:
 * HMAC-SHA256 of "<t>.<body>" with the endpoint's signing secret, within a 5-minute window against replays.
 */
export function verifyWebhookSignature(rawBody: Buffer, header: string | undefined, secret: string, nowSeconds = Math.floor(Date.now() / 1000)): boolean {
  if (!header || !secret) return false;
  const parts = header.split(',').map((p) => p.split('=', 2) as [string, string]);
  const t = Number(parts.find(([k]) => k === 't')?.[1]);
  const signatures = parts.filter(([k]) => k === 'v1').map(([, v]) => v);
  if (!Number.isFinite(t) || signatures.length === 0 || Math.abs(nowSeconds - t) > 300) return false;
  const expected = Buffer.from(createHmac('sha256', secret).update(`${t}.`).update(rawBody).digest('hex'));
  return signatures.some((s) => {
    const given = Buffer.from(s);
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}
