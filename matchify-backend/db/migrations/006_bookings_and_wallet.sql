-- 006: Bookings lifecycle and the wallet.
--
-- bookings        + confirmed_at, completed_at, cancelled_by, idempotency_key (one booking per payment attempt)
-- payments        + refunded_at
-- owner_booking_settings   each owner's booking rules (auto-confirm, advance payment, cancellation window, ...)
-- wallet_transactions      two new kinds: 'earning' (owner credited for a completed wallet-paid session) and
--                          'earning_reversal' (taken back when such a session is refunded later)
-- wallet_post()            the ONLY way money moves: locks the user's row, updates wallet_balance, writes the
--                          ledger row. Idempotent: the same key never moves money twice.
-- settle_due_bookings()    confirmed sessions that have ended become Completed (owner earns wallet payments);
--                          requests never confirmed before their start are Rejected and refunded.
--
-- Nothing is removed. Safe to run more than once.

BEGIN;

-- ---------------------------------------------------------------- bookings / payments
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS confirmed_at timestamptz;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS completed_at timestamptz;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS cancelled_by varchar(10);
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS idempotency_key uuid;
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS refunded_at timestamptz;

ALTER TABLE public.bookings DROP CONSTRAINT IF EXISTS chk_bookings_cancelled_by;
ALTER TABLE public.bookings ADD CONSTRAINT chk_bookings_cancelled_by
  CHECK (cancelled_by IS NULL OR cancelled_by IN ('player', 'owner', 'admin', 'system'));

CREATE UNIQUE INDEX IF NOT EXISTS uq_bookings_idempotency ON public.bookings (idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_bookings_status ON public.bookings (booking_status);

-- At most one live (pending or paid) payment per booking. Created only if existing data allows it.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.payments WHERE payment_status IN ('Pending', 'Paid')
    GROUP BY booking_id HAVING count(*) > 1
  ) THEN
    CREATE UNIQUE INDEX IF NOT EXISTS uq_payments_live_per_booking
      ON public.payments (booking_id) WHERE payment_status IN ('Pending', 'Paid');
  ELSE
    RAISE NOTICE 'Some bookings already have more than one live payment; uq_payments_live_per_booking was not created.';
  END IF;
END $$;

-- ---------------------------------------------------------------- owner booking rules
CREATE TABLE IF NOT EXISTS public.owner_booking_settings (
  owner_id                bigint PRIMARY KEY REFERENCES public.users(user_id) ON DELETE CASCADE,
  auto_confirm            boolean NOT NULL DEFAULT false,
  require_advance_payment boolean NOT NULL DEFAULT false,
  free_cancellation_hours integer NOT NULL DEFAULT 24 CHECK (free_cancellation_hours BETWEEN 0 AND 168),
  advance_booking_days    integer NOT NULL DEFAULT 30 CHECK (advance_booking_days BETWEEN 1 AND 365),
  default_slot_minutes    integer NOT NULL DEFAULT 60 CHECK (default_slot_minutes BETWEEN 15 AND 480),
  updated_at              timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.owner_booking_settings ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------- wallet ledger kinds
ALTER TABLE public.wallet_transactions DROP CONSTRAINT IF EXISTS chk_wallet_tx_type;
ALTER TABLE public.wallet_transactions ADD CONSTRAINT chk_wallet_tx_type
  CHECK (type IN ('topup', 'booking_payment', 'refund', 'payout', 'adjustment', 'earning', 'earning_reversal'));
ALTER TABLE public.wallet_transactions DROP CONSTRAINT IF EXISTS chk_wallet_tx_amount_sign;
ALTER TABLE public.wallet_transactions ADD CONSTRAINT chk_wallet_tx_amount_sign
  CHECK ((type IN ('topup', 'refund', 'earning') AND amount > 0)
      OR (type IN ('booking_payment', 'payout', 'earning_reversal') AND amount < 0)
      OR (type = 'adjustment' AND amount <> 0));

-- ---------------------------------------------------------------- wallet_post
CREATE OR REPLACE FUNCTION public.wallet_post(
  p_user_id bigint, p_amount numeric, p_type varchar, p_booking_id bigint, p_key uuid, p_notes text
) RETURNS public.wallet_transactions
LANGUAGE plpgsql AS $$
DECLARE
  v_existing public.wallet_transactions;
  v_balance numeric(12,2);
  v_row public.wallet_transactions;
BEGIN
  SELECT * INTO v_existing FROM wallet_transactions WHERE idempotency_key = p_key;
  IF FOUND THEN
    IF v_existing.user_id <> p_user_id THEN
      RAISE EXCEPTION 'This transaction reference belongs to another account';
    END IF;
    RETURN v_existing;  -- a retried request: the money already moved once
  END IF;

  SELECT wallet_balance INTO v_balance FROM users WHERE user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Account not found';
  END IF;
  IF v_balance + p_amount < 0 THEN
    IF p_type = 'booking_payment' THEN
      RAISE EXCEPTION 'Your wallet balance (PKR %) is not enough for this booking. Top up PKR % or choose another payment method.',
        to_char(v_balance, 'FM999,999,990'), to_char(-(v_balance + p_amount), 'FM999,999,990');
    END IF;
    RAISE EXCEPTION 'Not enough wallet balance (PKR %).', to_char(v_balance, 'FM999,999,990');
  END IF;

  UPDATE users SET wallet_balance = v_balance + p_amount WHERE user_id = p_user_id;
  INSERT INTO wallet_transactions (user_id, amount, type, balance_after, related_booking_id, idempotency_key, notes)
  VALUES (p_user_id, p_amount, p_type, v_balance + p_amount, p_booking_id, p_key, p_notes)
  RETURNING * INTO v_row;
  RETURN v_row;
END $$;

-- A stable key derived from text, so system postings (earnings, automatic refunds) happen once.
CREATE OR REPLACE FUNCTION public.ledger_key(p_text text) RETURNS uuid
LANGUAGE sql IMMUTABLE AS $$ SELECT md5('matchify:' || p_text)::uuid $$;

-- ---------------------------------------------------------------- settle_due_bookings
CREATE OR REPLACE FUNCTION public.settle_due_bookings() RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE
  r record;
  v_count integer := 0;
BEGIN
  -- Sessions that have ended: Completed, and the owner earns what was paid through the wallet.
  FOR r IN
    SELECT b.booking_id, g.owner_id, p.payment_id, p.amount, p.payment_method, p.payment_status
      FROM bookings b
      JOIN slots s ON s.slot_id = b.slot_id
      JOIN courts c ON c.court_id = s.court_id
      JOIN grounds g ON g.ground_id = c.ground_id
      LEFT JOIN payments p ON p.booking_id = b.booking_id AND p.payment_status = 'Paid'
     WHERE b.booking_status = 'Confirmed' AND s.slot_date + s.end_time <= app_now()
     FOR UPDATE OF b SKIP LOCKED
  LOOP
    UPDATE bookings SET booking_status = 'Completed', completed_at = now() WHERE booking_id = r.booking_id;
    IF r.payment_method = 'Wallet' THEN
      PERFORM wallet_post(r.owner_id, r.amount, 'earning', r.booking_id, ledger_key('earning:' || r.payment_id),
                          'Earnings from booking BK-' || (10000 + r.booking_id));
    END IF;
    v_count := v_count + 1;
  END LOOP;

  -- Requests the owner never confirmed before the session started: rejected, money returned.
  FOR r IN
    SELECT b.booking_id, b.user_id, p.payment_id, p.amount, p.payment_method, p.payment_status
      FROM bookings b
      JOIN slots s ON s.slot_id = b.slot_id
      LEFT JOIN payments p ON p.booking_id = b.booking_id AND p.payment_status IN ('Pending', 'Paid')
     WHERE b.booking_status = 'Pending' AND s.slot_date + s.start_time <= app_now()
     FOR UPDATE OF b SKIP LOCKED
  LOOP
    UPDATE bookings
       SET booking_status = 'Rejected', cancelled_at = CURRENT_TIMESTAMP, cancelled_by = 'system',
           cancellation_reason = 'The facility did not confirm the request before the session started.',
           payment_status = CASE WHEN r.payment_status = 'Paid' THEN 'Refunded' ELSE payment_status END
     WHERE booking_id = r.booking_id;
    IF r.payment_status = 'Paid' THEN
      UPDATE payments SET payment_status = 'Refunded', refunded_at = now(), updated_at = CURRENT_TIMESTAMP WHERE payment_id = r.payment_id;
      IF r.payment_method = 'Wallet' THEN
        PERFORM wallet_post(r.user_id, r.amount, 'refund', r.booking_id, ledger_key('refund:' || r.payment_id),
                            'Refund for booking BK-' || (10000 + r.booking_id));
      END IF;
    ELSIF r.payment_status = 'Pending' THEN
      UPDATE payments SET payment_status = 'Cancelled', updated_at = CURRENT_TIMESTAMP WHERE payment_id = r.payment_id;
    END IF;
    PERFORM create_notification(r.user_id, 'booking', 'Booking request expired',
      'BK-' || (10000 + r.booking_id) || ' was not confirmed before it started.'
      || CASE WHEN r.payment_status = 'Paid' AND r.payment_method = 'Wallet' THEN ' Your payment was returned to your wallet.' ELSE '' END);
    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END $$;

-- Keep the public API roles locked out of everything created above.
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON public.owner_booking_settings FROM anon;
    REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON public.owner_booking_settings FROM authenticated;
    REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM authenticated;
  END IF;
END $$;

COMMIT;
