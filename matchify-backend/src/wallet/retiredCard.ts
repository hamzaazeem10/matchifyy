import { Router } from 'express';
import { HttpError } from '../errors.js';

/*
 * Card top-ups through Stripe were retired: Matchify takes no card payments. Players pay venues directly by bank
 * transfer or QR (payments/manual.ts), at the venue, or from an existing wallet balance. These addresses stay so that
 * older app versions get a clear answer instead of "not found". The card_checkouts table keeps its history.
 */
const RETIRED = 'Card payments are no longer available. Pay the venue by bank transfer, at the venue, or from your wallet balance.';

export const retiredCardRouter = Router();
retiredCardRouter.all(['/card-checkout', '/card-checkout/confirm'], () => {
  throw new HttpError(410, RETIRED);
});

export const retiredStripeWebhookRouter = Router();
retiredStripeWebhookRouter.all('/', () => {
  throw new HttpError(410, RETIRED);
});
