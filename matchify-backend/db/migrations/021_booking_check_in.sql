-- 021: booking check-in tokens (the "Token Verified / Checked In" stage of a booking).
--
-- Every booking gets a one-time check-in code the moment it is created. The player shows it at the venue; the owner
-- (or their staff) types it into the booking, and the API checks it belongs to that booking, that the booking is
-- confirmed and inside its check-in window, then records the check-in. A used code can never be used again.
--
--   booking_check_ins      one row per booking: the code, when and by whom it was verified, and wrong-code tries
--                          (after too many the booking is locked for a few minutes, so a code can't be guessed)
--   new_check_in_token()   8 characters from a 32-letter alphabet without look-alikes (no I, L, O, U), from
--                          gen_random_uuid()'s random bytes (PostgreSQL's cryptographic random source)
--   trg_booking_check_in   creates the code for every new booking, whichever code path inserted it
--   trg_booking_completed  tells a checked-in player when their session is complete
--
-- Booking statuses are unchanged (Pending, Confirmed, Completed, Cancelled, Rejected): the tracking stages shown to
-- players and owners are derived from them plus this table (see matchify-backend/src/bookings/lifecycle.ts), so
-- statistics, reports and the AI modules that read booking_status keep working as before.
--
-- Safe to run more than once. Adds a table, functions and triggers; existing rows are only given codes.

CREATE TABLE IF NOT EXISTS public.booking_check_ins (
  booking_id bigint PRIMARY KEY REFERENCES public.bookings(booking_id) ON DELETE CASCADE,
  token varchar(8) NOT NULL,
  issued_at timestamptz NOT NULL DEFAULT now(),
  verified_at timestamptz,
  verified_by bigint REFERENCES public.users(user_id) ON DELETE SET NULL,
  failed_attempts smallint NOT NULL DEFAULT 0,
  locked_until timestamptz,
  last_attempt_at timestamptz,
  CONSTRAINT chk_check_in_token CHECK (token ~ '^[0-9A-HJKMNP-TV-Z]{8}$'),
  CONSTRAINT chk_check_in_attempts CHECK (failed_attempts >= 0)
);
-- Codes are unique across all bookings, so one can never be mistaken for another booking's.
CREATE UNIQUE INDEX IF NOT EXISTS uq_booking_check_ins_token ON public.booking_check_ins (token);

CREATE OR REPLACE FUNCTION public.new_check_in_token() RETURNS varchar
LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  alphabet constant text := '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  raw bytea := uuid_send(gen_random_uuid());
  -- Bytes 6 and 8 of a version-4 UUID carry fixed version/variant bits; the other 14 are random.
  picks constant int[] := ARRAY[0, 1, 2, 3, 4, 5, 9, 10];
  out text := '';
  i int;
BEGIN
  FOREACH i IN ARRAY picks LOOP
    out := out || substr(alphabet, (get_byte(raw, i) % 32) + 1, 1); -- 256 is a multiple of 32: no bias
  END LOOP;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION public.issue_check_in_token(p_booking_id bigint) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  tries int := 0;
BEGIN
  LOOP
    BEGIN
      INSERT INTO booking_check_ins (booking_id, token) VALUES (p_booking_id, new_check_in_token())
      ON CONFLICT (booking_id) DO NOTHING;
      RETURN;
    EXCEPTION WHEN unique_violation THEN
      -- Another booking already has this code (about 1 in a trillion): draw again.
      tries := tries + 1;
      IF tries > 10 THEN RAISE; END IF;
    END;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.booking_check_in_on_insert() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM issue_check_in_token(NEW.booking_id);
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_booking_check_in ON public.bookings;
CREATE TRIGGER trg_booking_check_in AFTER INSERT ON public.bookings
  FOR EACH ROW EXECUTE FUNCTION public.booking_check_in_on_insert();

-- Live bookings made before this migration get their code now (finished ones don't need one).
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT b.booking_id FROM bookings b
     WHERE b.booking_status IN ('Pending', 'Confirmed')
       AND NOT EXISTS (SELECT 1 FROM booking_check_ins k WHERE k.booking_id = b.booking_id)
  LOOP
    PERFORM issue_check_in_token(r.booking_id);
  END LOOP;
END $$;

-- A checked-in session that ends (settle_due_bookings marks it Completed): the player is told, by app and email.
CREATE OR REPLACE FUNCTION public.booking_completed_notice() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_ground varchar;
BEGIN
  IF EXISTS (SELECT 1 FROM booking_check_ins k WHERE k.booking_id = NEW.booking_id AND k.verified_at IS NOT NULL) THEN
    SELECT g.ground_name INTO v_ground
      FROM slots s JOIN courts c ON c.court_id = s.court_id JOIN grounds g ON g.ground_id = c.ground_id
     WHERE s.slot_id = NEW.slot_id;
    PERFORM create_notification(NEW.user_id, 'booking', 'Booking completed',
      'BK-' || (10000 + NEW.booking_id) || ' at ' || coalesce(v_ground, 'the venue') || ' is complete. Thanks for playing!', NEW.booking_id);
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_booking_completed ON public.bookings;
CREATE TRIGGER trg_booking_completed AFTER UPDATE OF booking_status ON public.bookings
  FOR EACH ROW WHEN (OLD.booking_status = 'Confirmed' AND NEW.booking_status = 'Completed')
  EXECUTE FUNCTION public.booking_completed_notice();

-- ---------------------------------------------------------------- lock down (the API connects as the table owner)
ALTER TABLE public.booking_check_ins ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON FUNCTION public.new_check_in_token() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.issue_check_in_token(bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.booking_check_in_on_insert() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.booking_completed_notice() FROM PUBLIC;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON public.booking_check_ins FROM %I', r);
      EXECUTE format('REVOKE ALL ON FUNCTION public.new_check_in_token() FROM %I', r);
      EXECUTE format('REVOKE ALL ON FUNCTION public.issue_check_in_token(bigint) FROM %I', r);
    END IF;
  END LOOP;
END $$;
