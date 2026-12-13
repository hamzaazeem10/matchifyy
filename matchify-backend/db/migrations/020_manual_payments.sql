-- 020: manual owner-to-player payments (bank transfer or QR), replacing card payments.
--
-- Players pay the venue owner directly from their own banking app; Matchify never moves the money. The flow:
--   1. Booking by bank transfer: booking Pending, payment Pending, held until hold_expires_at (the earlier of the hold
--      window and the session start). The payee's details are copied into payee_snapshot at that moment.
--   2. The player submits the amount sent, a transaction reference and, optionally, a receipt image: payment Submitted.
--   3. The owner (or their staff) checks their own bank account and approves (payment Paid, booking Confirmed) or
--      rejects with a reason (payment back to Pending, with a new hold, so the player can correct and resubmit).
--   4. A hold that runs out with nothing submitted cancels the booking (expire_payment_holds). A submission the owner
--      never answered before the session started is closed: the booking was already rejected by settle_due_bookings,
--      and the player is told to settle any refund with the venue directly.
-- Every step is written to payment_events (who, when, what, how much). Nothing here is confirmed by an upload alone.
--
-- Safe to run more than once. Adds tables and nullable columns only; no existing data is changed.

-- ---------------------------------------------------------------- the owner's bank details
CREATE TABLE IF NOT EXISTS public.owner_payment_accounts (
  owner_id bigint PRIMARY KEY REFERENCES public.users(user_id) ON DELETE CASCADE,
  account_title varchar(100) NOT NULL,
  bank_name varchar(100) NOT NULL,
  account_number varchar(34) NOT NULL, -- an account number or an IBAN (at most 34 characters)
  instructions varchar(500) NOT NULL DEFAULT '',
  qr_image bytea,
  qr_mime varchar(20),
  advance_percent smallint NOT NULL DEFAULT 100,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_opa_qr_pair CHECK ((qr_image IS NULL) = (qr_mime IS NULL)),
  CONSTRAINT chk_opa_qr_mime CHECK (qr_mime IS NULL OR qr_mime IN ('image/png', 'image/jpeg', 'image/webp')),
  CONSTRAINT chk_opa_qr_size CHECK (qr_image IS NULL OR octet_length(qr_image) <= 524288),
  CONSTRAINT chk_opa_advance CHECK (advance_percent BETWEEN 10 AND 100)
);

-- ---------------------------------------------------------------- payments: submission, review, hold
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS advance_amount numeric(10,2);
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS hold_expires_at timestamptz;
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS payee_snapshot jsonb;
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS submitted_amount numeric(10,2);
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS submitted_reference varchar(100);
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS submitted_at timestamptz;
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS receipt_image bytea;
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS receipt_mime varchar(20);
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS reviewed_by bigint REFERENCES public.users(user_id);
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS reviewed_at timestamptz;
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS review_note varchar(500);
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS approved_amount numeric(10,2);
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS balance_received_at timestamptz;

ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS chk_payment_status;
ALTER TABLE public.payments ADD CONSTRAINT chk_payment_status
  CHECK (payment_status IN ('Pending', 'Submitted', 'Paid', 'Failed', 'Refunded', 'Cancelled'));
ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS chk_payments_receipt;
ALTER TABLE public.payments ADD CONSTRAINT chk_payments_receipt CHECK (
  (receipt_image IS NULL) = (receipt_mime IS NULL)
  AND (receipt_mime IS NULL OR receipt_mime IN ('image/png', 'image/jpeg', 'image/webp'))
  AND (receipt_image IS NULL OR octet_length(receipt_image) <= 1048576)
);
ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS chk_payments_manual_amounts;
ALTER TABLE public.payments ADD CONSTRAINT chk_payments_manual_amounts CHECK (
  (advance_amount IS NULL OR (advance_amount > 0 AND advance_amount <= amount))
  AND (submitted_amount IS NULL OR (submitted_amount > 0 AND submitted_amount <= amount))
  AND (approved_amount IS NULL OR (approved_amount > 0 AND approved_amount <= amount))
);

-- One live payment per booking now counts a submitted one too. Built only if existing data allows it (as in 006).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.payments WHERE payment_status IN ('Pending', 'Submitted', 'Paid')
     GROUP BY booking_id HAVING count(*) > 1
  ) THEN
    DROP INDEX IF EXISTS public.uq_payments_live_per_booking;
    CREATE UNIQUE INDEX uq_payments_live_per_booking
      ON public.payments (booking_id) WHERE payment_status IN ('Pending', 'Submitted', 'Paid');
  ELSE
    RAISE NOTICE 'Some bookings have more than one live payment; uq_payments_live_per_booking was left as it was.';
  END IF;
END $$;

-- Holds to expire, and submissions waiting for an owner.
CREATE INDEX IF NOT EXISTS ix_payments_open_holds ON public.payments (hold_expires_at)
  WHERE payment_status = 'Pending' AND hold_expires_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_payments_submitted ON public.payments (booking_id) WHERE payment_status = 'Submitted';
-- The same transfer reference can't pay for two bookings.
CREATE INDEX IF NOT EXISTS ix_payments_submitted_reference ON public.payments (lower(submitted_reference))
  WHERE submitted_reference IS NOT NULL;

-- ---------------------------------------------------------------- audit trail
CREATE TABLE IF NOT EXISTS public.payment_events (
  event_id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  payment_id bigint NOT NULL REFERENCES public.payments(payment_id) ON DELETE CASCADE,
  booking_id bigint NOT NULL,
  actor_id bigint REFERENCES public.users(user_id),
  actor_role varchar(20) NOT NULL,
  event varchar(30) NOT NULL,
  amount numeric(10,2),
  note varchar(500),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_payment_event CHECK (event IN ('created', 'submitted', 'approved', 'rejected', 'expired', 'closed', 'cancelled', 'balance_received')),
  CONSTRAINT chk_payment_event_actor CHECK (actor_role IN ('player', 'owner', 'staff', 'admin', 'system'))
);
CREATE INDEX IF NOT EXISTS ix_payment_events_payment ON public.payment_events (payment_id, created_at);

-- ---------------------------------------------------------------- expiry
-- Run by the API alongside settle_due_bookings(). Returns how many payments it closed.
CREATE OR REPLACE FUNCTION public.expire_payment_holds() RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE
  r record;
  v_count integer := 0;
BEGIN
  -- Holds that ran out with nothing submitted: the booking is cancelled and the slot is free again.
  FOR r IN
    SELECT p.payment_id, b.booking_id, b.user_id
      FROM payments p JOIN bookings b ON b.booking_id = p.booking_id
     WHERE p.payment_status = 'Pending' AND p.hold_expires_at IS NOT NULL AND p.hold_expires_at <= now()
       AND b.booking_status = 'Pending'
     FOR UPDATE OF p, b SKIP LOCKED
  LOOP
    UPDATE payments SET payment_status = 'Cancelled', updated_at = CURRENT_TIMESTAMP WHERE payment_id = r.payment_id;
    UPDATE bookings SET booking_status = 'Cancelled', cancelled_at = CURRENT_TIMESTAMP, cancelled_by = 'system',
           cancellation_reason = 'No payment was submitted before the hold ran out.'
     WHERE booking_id = r.booking_id;
    INSERT INTO payment_events (payment_id, booking_id, actor_role, event, note)
    VALUES (r.payment_id, r.booking_id, 'system', 'expired', 'No payment was submitted before the hold ran out.');
    PERFORM create_notification(r.user_id, 'booking', 'Booking hold expired',
      'BK-' || (10000 + r.booking_id) || ' was released because no payment was submitted in time.');
    v_count := v_count + 1;
  END LOOP;

  -- Submissions on bookings that ended without a decision (expired, rejected or cancelled): closed, and both sides told.
  FOR r IN
    SELECT p.payment_id, b.booking_id, b.user_id, g.owner_id, p.submitted_amount
      FROM payments p JOIN bookings b ON b.booking_id = p.booking_id
      JOIN slots s ON s.slot_id = b.slot_id JOIN courts c ON c.court_id = s.court_id JOIN grounds g ON g.ground_id = c.ground_id
     WHERE p.payment_status = 'Submitted' AND b.booking_status IN ('Cancelled', 'Rejected')
     FOR UPDATE OF p SKIP LOCKED
  LOOP
    UPDATE payments SET payment_status = 'Cancelled', updated_at = CURRENT_TIMESTAMP WHERE payment_id = r.payment_id;
    INSERT INTO payment_events (payment_id, booking_id, actor_role, event, amount, note)
    VALUES (r.payment_id, r.booking_id, 'system', 'closed', r.submitted_amount,
            'The booking ended before the venue verified the transfer. Any refund is settled with the venue directly.');
    PERFORM create_notification(r.user_id, 'booking', 'Payment not verified',
      'BK-' || (10000 + r.booking_id) || ' ended before the venue verified your transfer. If you sent money, ask the venue to return it.');
    PERFORM create_notification(r.owner_id, 'booking', 'Unverified transfer closed',
      'BK-' || (10000 + r.booking_id) || ' ended before you verified the player''s transfer. If you received it, please return it to the player.');
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END $$;

-- ---------------------------------------------------------------- lock down (the API connects as the table owner)
ALTER TABLE public.owner_payment_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON FUNCTION public.expire_payment_holds() FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON public.owner_payment_accounts, public.payment_events FROM anon;
    REVOKE ALL ON FUNCTION public.expire_payment_holds() FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON public.owner_payment_accounts, public.payment_events FROM authenticated;
    REVOKE ALL ON FUNCTION public.expire_payment_holds() FROM authenticated;
  END IF;
END $$;
