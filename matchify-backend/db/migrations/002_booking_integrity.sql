-- 002: Booking and payment integrity fixes.
--
-- Function signatures and return columns are unchanged, so existing callers keep working.
--   * app_now(): "now" in Matchify's local time. Slot dates/times are stored as local
--     wall-clock values (no timezone) while the Supabase server runs on UTC.
--   * No overlapping slots on the same court (10:00-11:00 and 10:30-11:30 is rejected;
--     back-to-back 10:00-11:00 and 11:00-12:00 is allowed).
--   * create_booking rejects slots that have already started and inactive courts/grounds.
--   * bookings.payment_status now follows the payments table (it previously stayed 'Unpaid').
--   * process_payment refuses method 'Wallet': it never deducted the balance. Wallet payments
--     get their own function in a later migration.
--   * cancel_booking refuses bookings that hold a paid payment (use cancel_paid_booking,
--     which refunds), so a cancellation can no longer silently keep the player's money.
--   * Removes the duplicate one-argument get_user_notifications, which made every
--     one-argument call fail with "function is not unique".
--
-- If the overlap check finds existing overlapping slots, this migration stops and lists
-- them; nothing is changed. Fix or delete those slots, then run it again.

BEGIN;

CREATE OR REPLACE FUNCTION public.app_now()
RETURNS timestamp without time zone
LANGUAGE sql STABLE
AS $$ SELECT (now() AT TIME ZONE 'Asia/Karachi')::timestamp $$;

-- ---------------------------------------------------------------- overlapping slots
DO $$
DECLARE
  v_count int;
  v_examples text;
BEGIN
  SELECT count(*), string_agg(format('court %s on %s: slot %s (%s-%s) overlaps slot %s (%s-%s)',
           a.court_id, a.slot_date, a.slot_id, a.start_time, a.end_time,
           b.slot_id, b.start_time, b.end_time), E'\n')
    INTO v_count, v_examples
  FROM slots a
  JOIN slots b ON b.court_id = a.court_id AND b.slot_date = a.slot_date
              AND b.slot_id > a.slot_id
              AND a.start_time < b.end_time AND b.start_time < a.end_time;
  IF v_count > 0 THEN
    RAISE EXCEPTION 'Found % pair(s) of overlapping slots. Resolve them, then re-run this migration:%', v_count, E'\n' || v_examples;
  END IF;
END $$;

CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;

ALTER TABLE public.slots DROP CONSTRAINT IF EXISTS slots_no_overlap;
ALTER TABLE public.slots
  ADD CONSTRAINT slots_no_overlap
  EXCLUDE USING gist (
    court_id WITH =,
    tsrange(slot_date + start_time, slot_date + end_time, '[)') WITH &&
  );

-- ---------------------------------------------------------------- create_booking
CREATE OR REPLACE FUNCTION public.create_booking(p_user_id bigint, p_slot_id bigint)
 RETURNS TABLE(booking_id bigint, slot_id bigint, user_id bigint, amount numeric, booking_status character varying, booked_at timestamp without time zone)
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_booking_id BIGINT;
    v_amount NUMERIC(10,2);
    v_starts TIMESTAMP;
    v_court_active BOOLEAN;
    v_ground_active BOOLEAN;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM users u WHERE u.user_id = p_user_id AND u.is_active = TRUE) THEN
        RAISE EXCEPTION 'User does not exist or is inactive';
    END IF;

    -- Lock the slot row so two simultaneous requests cannot both pass the checks.
    SELECT s.price, s.slot_date + s.start_time, c.is_active, g.is_active
      INTO v_amount, v_starts, v_court_active, v_ground_active
    FROM slots s
    JOIN courts c ON c.court_id = s.court_id
    JOIN grounds g ON g.ground_id = c.ground_id
    WHERE s.slot_id = p_slot_id
      AND s.status = 'Available'
    FOR UPDATE OF s;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Slot does not exist or is not available';
    END IF;
    IF v_starts <= app_now() THEN
        RAISE EXCEPTION 'This slot has already started and can no longer be booked';
    END IF;
    IF NOT v_court_active THEN
        RAISE EXCEPTION 'This court is not currently accepting bookings';
    END IF;
    IF NOT v_ground_active THEN
        RAISE EXCEPTION 'This ground is not currently accepting bookings';
    END IF;

    IF EXISTS (
        SELECT 1 FROM bookings b
        WHERE b.slot_id = p_slot_id AND b.booking_status IN ('Pending', 'Confirmed')
    ) THEN
        RAISE EXCEPTION 'Slot is already booked';
    END IF;

    INSERT INTO bookings (user_id, slot_id, booking_status, amount)
    VALUES (p_user_id, p_slot_id, 'Pending', v_amount)
    RETURNING bookings.booking_id INTO v_booking_id;

    RETURN QUERY
    SELECT b.booking_id, b.slot_id, b.user_id, b.amount, b.booking_status, b.booked_at
    FROM bookings b
    WHERE b.booking_id = v_booking_id;
END;
$function$;

-- ---------------------------------------------------------------- process_payment
CREATE OR REPLACE FUNCTION public.process_payment(p_booking_id bigint, p_user_id bigint, p_amount numeric, p_payment_method character varying, p_transaction_reference character varying)
 RETURNS TABLE(payment_id bigint, booking_id bigint, user_id bigint, amount numeric, payment_method character varying, payment_status character varying, transaction_reference character varying, paid_at timestamp without time zone)
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_booking_amount NUMERIC(10,2);
    v_booking_user BIGINT;
    v_booking_status VARCHAR;
    v_payment_id BIGINT;
BEGIN
    IF p_payment_method = 'Wallet' THEN
        RAISE EXCEPTION 'Wallet payments must use the wallet payment function, which deducts the balance';
    END IF;

    SELECT b.amount, b.user_id, b.booking_status
      INTO v_booking_amount, v_booking_user, v_booking_status
    FROM bookings b
    WHERE b.booking_id = p_booking_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Booking does not exist';
    END IF;
    IF v_booking_user <> p_user_id THEN
        RAISE EXCEPTION 'Booking does not belong to this user';
    END IF;
    IF v_booking_status <> 'Pending' THEN
        RAISE EXCEPTION 'Payment can only be processed for a Pending booking';
    END IF;
    IF p_amount <> v_booking_amount THEN
        RAISE EXCEPTION 'Payment amount does not match booking amount';
    END IF;
    IF EXISTS (SELECT 1 FROM payments p WHERE p.transaction_reference = p_transaction_reference) THEN
        RAISE EXCEPTION 'Transaction reference already exists';
    END IF;

    INSERT INTO payments (booking_id, user_id, amount, payment_method, payment_status, transaction_reference, paid_at)
    VALUES (p_booking_id, p_user_id, p_amount, p_payment_method, 'Paid', p_transaction_reference, CURRENT_TIMESTAMP)
    RETURNING payments.payment_id INTO v_payment_id;

    UPDATE bookings b
    SET booking_status = 'Confirmed', payment_status = 'Paid'
    WHERE b.booking_id = p_booking_id;

    RETURN QUERY
    SELECT p.payment_id, p.booking_id, p.user_id, p.amount, p.payment_method,
           p.payment_status, p.transaction_reference, p.paid_at
    FROM payments p
    WHERE p.payment_id = v_payment_id;
END;
$function$;

-- ---------------------------------------------------------------- refund_payment
CREATE OR REPLACE FUNCTION public.refund_payment(p_booking_id bigint)
 RETURNS TABLE(payment_id bigint, booking_id bigint, amount numeric, payment_status character varying, transaction_reference character varying)
 LANGUAGE plpgsql
AS $function$
BEGIN
    -- Lock the booking first so two refunds cannot run side by side.
    PERFORM 1 FROM bookings b WHERE b.booking_id = p_booking_id FOR UPDATE;

    IF NOT EXISTS (
        SELECT 1 FROM payments p WHERE p.booking_id = p_booking_id AND p.payment_status = 'Paid'
    ) THEN
        IF EXISTS (
            SELECT 1 FROM payments p WHERE p.booking_id = p_booking_id AND p.payment_status = 'Refunded'
        ) THEN
            RAISE EXCEPTION 'Payment has already been refunded';
        END IF;
        RAISE EXCEPTION 'No paid payment exists for this booking';
    END IF;

    UPDATE payments p
    SET payment_status = 'Refunded', updated_at = CURRENT_TIMESTAMP
    WHERE p.booking_id = p_booking_id AND p.payment_status = 'Paid';

    UPDATE bookings b SET payment_status = 'Refunded' WHERE b.booking_id = p_booking_id;

    RETURN QUERY
    SELECT p.payment_id, p.booking_id, p.amount, p.payment_status, p.transaction_reference
    FROM payments p
    WHERE p.booking_id = p_booking_id;
END;
$function$;

-- ---------------------------------------------------------------- cancel_booking
CREATE OR REPLACE FUNCTION public.cancel_booking(p_booking_id bigint, p_user_id bigint, p_reason text)
 RETURNS TABLE(booking_id bigint, slot_id bigint, booking_status character varying, cancelled_at timestamp without time zone, cancellation_reason text)
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_user BIGINT;
    v_status VARCHAR;
BEGIN
    SELECT b.user_id, b.booking_status INTO v_user, v_status
    FROM bookings b WHERE b.booking_id = p_booking_id FOR UPDATE;

    IF NOT FOUND OR v_user <> p_user_id THEN
        RAISE EXCEPTION 'Booking does not exist or does not belong to this user';
    END IF;
    IF v_status NOT IN ('Pending', 'Confirmed') THEN
        RAISE EXCEPTION 'Booking cannot be cancelled in its current status';
    END IF;
    IF EXISTS (SELECT 1 FROM payments p WHERE p.booking_id = p_booking_id AND p.payment_status = 'Paid') THEN
        RAISE EXCEPTION 'This booking has been paid for; cancel it with cancel_paid_booking so the payment is refunded';
    END IF;

    UPDATE bookings b
    SET booking_status = 'Cancelled', cancelled_at = CURRENT_TIMESTAMP, cancellation_reason = p_reason
    WHERE b.booking_id = p_booking_id;

    RETURN QUERY
    SELECT b.booking_id, b.slot_id, b.booking_status, b.cancelled_at, b.cancellation_reason
    FROM bookings b WHERE b.booking_id = p_booking_id;
END;
$function$;

-- ---------------------------------------------------------------- cancel_paid_booking
CREATE OR REPLACE FUNCTION public.cancel_paid_booking(p_booking_id bigint, p_user_id bigint, p_reason text)
 RETURNS TABLE(booking_id bigint, booking_status character varying, payment_id bigint, payment_status character varying, slot_id bigint)
 LANGUAGE plpgsql
AS $function$
DECLARE
    v_booking_status VARCHAR;
    v_booking_user BIGINT;
    v_payment_id BIGINT;
BEGIN
    SELECT b.booking_status, b.user_id INTO v_booking_status, v_booking_user
    FROM bookings b WHERE b.booking_id = p_booking_id FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Booking does not exist';
    END IF;
    IF v_booking_user <> p_user_id THEN
        RAISE EXCEPTION 'Booking does not belong to this user';
    END IF;
    IF v_booking_status <> 'Confirmed' THEN
        RAISE EXCEPTION 'Only Confirmed bookings can be cancelled using this function';
    END IF;

    SELECT p.payment_id INTO v_payment_id
    FROM payments p
    WHERE p.booking_id = p_booking_id AND p.payment_status = 'Paid'
    FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'No Paid payment exists for this booking';
    END IF;

    UPDATE bookings b
    SET booking_status = 'Cancelled', cancelled_at = CURRENT_TIMESTAMP,
        cancellation_reason = p_reason, payment_status = 'Refunded'
    WHERE b.booking_id = p_booking_id;

    UPDATE payments p
    SET payment_status = 'Refunded', updated_at = CURRENT_TIMESTAMP
    WHERE p.payment_id = v_payment_id;

    RETURN QUERY
    SELECT b.booking_id, b.booking_status, p.payment_id, p.payment_status, b.slot_id
    FROM bookings b
    JOIN payments p ON p.booking_id = b.booking_id
    WHERE b.booking_id = p_booking_id AND p.payment_id = v_payment_id;
END;
$function$;

-- ---------------------------------------------------------------- backfill payment_status
UPDATE bookings b SET payment_status = 'Paid'
WHERE b.payment_status <> 'Paid'
  AND EXISTS (SELECT 1 FROM payments p WHERE p.booking_id = b.booking_id AND p.payment_status = 'Paid');

UPDATE bookings b SET payment_status = 'Refunded'
WHERE b.payment_status NOT IN ('Refunded', 'PartialRefund')
  AND EXISTS (SELECT 1 FROM payments p WHERE p.booking_id = b.booking_id AND p.payment_status = 'Refunded')
  AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.booking_id = b.booking_id AND p.payment_status = 'Paid');

-- ---------------------------------------------------------------- duplicate function
DROP FUNCTION IF EXISTS public.get_user_notifications(bigint);

-- Keep the API roles locked out of everything created or replaced above.
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM authenticated;
  END IF;
END $$;

COMMIT;
