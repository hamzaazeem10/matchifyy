/**
 * Money rules shared by the wallet and refunds. Amounts are whole Pakistani rupees (PKR, the only currency; the
 * database stores numeric(12,2)), so no fractional floating-point arithmetic is ever done on them.
 */
export const CURRENCY = 'PKR';

/** Splits a paid amount into what goes back to the player and what the facility keeps (never more than was paid). */
export function refundSplit(paid: number, requested?: number): { refund: number; retained: number } {
  if (!Number.isSafeInteger(paid) || paid < 0) throw new RangeError('paid must be a whole, non-negative amount');
  const refund = Math.max(0, Math.min(paid, Math.round(requested ?? paid)));
  return { refund, retained: paid - refund };
}

/** A retried request must be the same request: same kind of movement, same amount. */
export const isSameRequest = (prior: { type: string; amount: number }, type: string, amount: number) =>
  prior.type === type && prior.amount === amount;
