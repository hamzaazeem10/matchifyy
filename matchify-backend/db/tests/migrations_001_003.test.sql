-- Behaviour tests for migrations 001-003. Run against a THROWAWAY copy of the schema:
--   psql -v ON_ERROR_STOP=1 -f db/tests/migrations_001_003.test.sql
-- Every block raises an exception on failure; the run ends with "ALL MIGRATION TESTS PASSED".
-- Wrapped in a transaction that is rolled back, so it leaves no data behind.

BEGIN;

CREATE TEMP TABLE ids (k text PRIMARY KEY, v bigint);

-- Fixture: one owner, one player, a ground with an active and an inactive court.
DO $$
DECLARE v_owner bigint; v_player bigint; v_ground bigint; v_sport smallint; v_court bigint; v_off bigint;
BEGIN
  INSERT INTO users (first_name, email, password_hash) VALUES ('Ahmed', 'owner@test.pk', 'x') RETURNING user_id INTO v_owner;
  INSERT INTO users (first_name, email, password_hash) VALUES ('Saad', 'player@test.pk', 'x') RETURNING user_id INTO v_player;
  SELECT sport_id INTO v_sport FROM sports WHERE sport_name = 'Futsal';
  INSERT INTO grounds (owner_id, ground_name, address, city, latitude, longitude)
    VALUES (v_owner, 'DHA Sports Complex', 'Phase 6', 'Karachi', 24.80, 67.06) RETURNING ground_id INTO v_ground;
  INSERT INTO courts (ground_id, sport_id, court_name, price_per_hour) VALUES (v_ground, v_sport, 'Court 1', 1500) RETURNING court_id INTO v_court;
  INSERT INTO courts (ground_id, sport_id, court_name, price_per_hour, is_active) VALUES (v_ground, v_sport, 'Court 2', 1500, false) RETURNING court_id INTO v_off;
  INSERT INTO ids VALUES ('owner', v_owner), ('player', v_player), ('ground', v_ground), ('court', v_court), ('court_off', v_off);
END $$;

-- 1. Overlapping slots are rejected; back-to-back slots are allowed.
DO $$
DECLARE c bigint := (SELECT v FROM ids WHERE k = 'court'); d date := (app_now() + interval '2 days')::date;
BEGIN
  INSERT INTO slots (court_id, slot_date, start_time, end_time, price) VALUES (c, d, '10:00', '11:00', 1500);
  INSERT INTO slots (court_id, slot_date, start_time, end_time, price) VALUES (c, d, '11:00', '12:00', 1500);
  BEGIN
    INSERT INTO slots (court_id, slot_date, start_time, end_time, price) VALUES (c, d, '10:30', '11:30', 1500);
    RAISE EXCEPTION 'FAIL 1: overlapping slot was accepted';
  EXCEPTION WHEN exclusion_violation THEN NULL;
  END;
  BEGIN
    INSERT INTO slots (court_id, slot_date, start_time, end_time, price) VALUES (c, d, '09:30', '10:30', 1500);
    RAISE EXCEPTION 'FAIL 1b: slot overlapping the start was accepted';
  EXCEPTION WHEN exclusion_violation THEN NULL;
  END;
  RAISE NOTICE 'ok 1  overlap rejected, back-to-back allowed';
END $$;

-- 2. create_booking: past slot, inactive court, happy path, double booking.
DO $$
DECLARE
  c bigint := (SELECT v FROM ids WHERE k = 'court');
  off bigint := (SELECT v FROM ids WHERE k = 'court_off');
  p bigint := (SELECT v FROM ids WHERE k = 'player');
  s_past bigint; s_off bigint; s_ok bigint; b bigint;
BEGIN
  INSERT INTO slots (court_id, slot_date, start_time, end_time, price)
    VALUES (c, (app_now() - interval '1 day')::date, '18:00', '19:00', 1500) RETURNING slot_id INTO s_past;
  INSERT INTO slots (court_id, slot_date, start_time, end_time, price)
    VALUES (off, (app_now() + interval '2 days')::date, '18:00', '19:00', 1500) RETURNING slot_id INTO s_off;
  SELECT slot_id INTO s_ok FROM slots WHERE court_id = c AND start_time = '10:00';

  BEGIN PERFORM create_booking(p, s_past); RAISE EXCEPTION 'FAIL 2a: past slot booked';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE '%already started%' THEN RAISE; END IF; END;

  BEGIN PERFORM create_booking(p, s_off); RAISE EXCEPTION 'FAIL 2b: inactive court booked';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE '%court is not currently%' THEN RAISE; END IF; END;

  SELECT booking_id INTO b FROM create_booking(p, s_ok);
  IF (SELECT status FROM slots WHERE slot_id = s_ok) <> 'Booked' THEN RAISE EXCEPTION 'FAIL 2c: slot not marked Booked'; END IF;
  INSERT INTO ids VALUES ('booking', b), ('slot', s_ok);

  BEGIN PERFORM create_booking(p, s_ok); RAISE EXCEPTION 'FAIL 2d: slot double-booked';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE '%not available%' THEN RAISE; END IF; END;
  RAISE NOTICE 'ok 2  create_booking rejects past/inactive/double and books a free slot';
END $$;

-- 3. process_payment: Wallet refused; card payment confirms booking and syncs payment_status.
DO $$
DECLARE b bigint := (SELECT v FROM ids WHERE k = 'booking'); p bigint := (SELECT v FROM ids WHERE k = 'player');
BEGIN
  BEGIN PERFORM process_payment(b, p, 1500, 'Wallet', 'TX-W'); RAISE EXCEPTION 'FAIL 3a: wallet payment accepted';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE '%wallet payment function%' THEN RAISE; END IF; END;

  PERFORM process_payment(b, p, 1500, 'Card', 'TX-1');
  IF (SELECT booking_status || '/' || payment_status FROM bookings WHERE booking_id = b) <> 'Confirmed/Paid' THEN
    RAISE EXCEPTION 'FAIL 3b: booking is % after payment', (SELECT booking_status || '/' || payment_status FROM bookings WHERE booking_id = b);
  END IF;
  RAISE NOTICE 'ok 3  payment confirms booking, booking.payment_status = Paid, wallet method refused';
END $$;

-- 4. Cancelling a paid booking must refund it.
DO $$
DECLARE b bigint := (SELECT v FROM ids WHERE k = 'booking'); p bigint := (SELECT v FROM ids WHERE k = 'player'); s bigint := (SELECT v FROM ids WHERE k = 'slot');
BEGIN
  BEGIN PERFORM cancel_booking(b, p, 'changed plans'); RAISE EXCEPTION 'FAIL 4a: paid booking cancelled without refund';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE '%has been paid for%' THEN RAISE; END IF; END;

  PERFORM cancel_paid_booking(b, p, 'changed plans');
  IF (SELECT booking_status || '/' || payment_status FROM bookings WHERE booking_id = b) <> 'Cancelled/Refunded' THEN RAISE EXCEPTION 'FAIL 4b: booking not Cancelled/Refunded'; END IF;
  IF (SELECT payment_status FROM payments WHERE booking_id = b) <> 'Refunded' THEN RAISE EXCEPTION 'FAIL 4c: payment not Refunded'; END IF;
  IF (SELECT status FROM slots WHERE slot_id = s) <> 'Available' THEN RAISE EXCEPTION 'FAIL 4d: slot not released'; END IF;

  BEGIN PERFORM refund_payment(b); RAISE EXCEPTION 'FAIL 4e: refunded twice';
  EXCEPTION WHEN raise_exception THEN IF SQLERRM NOT LIKE '%already been refunded%' THEN RAISE; END IF; END;
  RAISE NOTICE 'ok 4  paid cancellation refunds, releases the slot, cannot refund twice';
END $$;

-- 5. The notification function can be called with one argument again.
DO $$
BEGIN
  PERFORM * FROM get_user_notifications((SELECT v FROM ids WHERE k = 'player'));
  RAISE NOTICE 'ok 5  get_user_notifications(user) is no longer ambiguous';
END $$;

-- 6. The public API roles can no longer read tables or call functions.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    IF has_table_privilege('anon', 'public.bookings', 'SELECT') THEN RAISE EXCEPTION 'FAIL 6a: anon can read bookings'; END IF;
    IF has_table_privilege('anon', 'public.wallet_transactions', 'INSERT') THEN RAISE EXCEPTION 'FAIL 6b: anon can write wallet'; END IF;
    IF has_function_privilege('anon', 'public.create_booking(bigint,bigint)', 'EXECUTE') THEN RAISE EXCEPTION 'FAIL 6c: anon can call create_booking'; END IF;
    IF has_table_privilege('authenticated', 'public.user_sessions', 'SELECT') THEN RAISE EXCEPTION 'FAIL 6d: sessions readable'; END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_tables t JOIN pg_class c ON c.relname = t.tablename AND c.relnamespace = 'public'::regnamespace
             WHERE t.schemaname = 'public' AND NOT c.relrowsecurity) THEN
    RAISE EXCEPTION 'FAIL 6e: a public table still has RLS off';
  END IF;
  RAISE NOTICE 'ok 6  public API roles locked out, RLS on for every table';
END $$;

DO $$ BEGIN RAISE NOTICE 'ALL MIGRATION TESTS PASSED'; END $$;

ROLLBACK;
