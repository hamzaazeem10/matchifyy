-- 019: how much of a refunded payment actually went back to the player.
-- Additive only and safe to run more than once.
--
-- A player's late cancellation refunds only part of the payment (the venue's cancellation policy); the venue keeps
-- the rest. Until now a refunded payment counted as fully refunded everywhere, so revenue, reports and dashboards
-- left out the money the venue kept.
--
--   payments.refunded_amount   what went back to the player (NULL on older rows = the whole amount)
--   payment_kept()             what the venue keeps from a payment: all of it when Paid, amount - refund when Refunded
BEGIN;

ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS refunded_amount numeric(10,2);
ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS chk_payments_refunded_amount;
ALTER TABLE public.payments ADD CONSTRAINT chk_payments_refunded_amount
  CHECK (refunded_amount IS NULL OR (refunded_amount >= 0 AND refunded_amount <= amount));

-- Older wallet refunds: the ledger holds the amount that went back (one posting per payment, keyed refund:<id>).
UPDATE public.payments p
   SET refunded_amount = least(p.amount, w.amount)
  FROM public.wallet_transactions w
 WHERE p.payment_status = 'Refunded' AND p.refunded_amount IS NULL
   AND w.idempotency_key = public.ledger_key('refund:' || p.payment_id) AND w.type = 'refund';

CREATE OR REPLACE FUNCTION public.payment_kept(p_status text, p_amount numeric, p_refunded numeric)
RETURNS numeric LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p_status
           WHEN 'Paid' THEN coalesce(p_amount, 0)
           WHEN 'Refunded' THEN greatest(0, coalesce(p_amount, 0) - coalesce(p_refunded, p_amount, 0))
           ELSE 0
         END
$$;
REVOKE ALL ON FUNCTION public.payment_kept(text, numeric, numeric) FROM PUBLIC, anon, authenticated;

COMMIT;
