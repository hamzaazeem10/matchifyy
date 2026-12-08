-- A database user for the AI service that can only read the tables it learns from.
-- Run once in the Supabase SQL editor (or psql) as the owner. Replace the password, then put it in AI_DATABASE_URL.
-- Safe to run again (e.g. after new tables): it creates the user only if it doesn't exist yet.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'matchify_ai') THEN
    CREATE ROLE matchify_ai LOGIN PASSWORD 'CHANGE_ME_TO_A_LONG_RANDOM_PASSWORD';
  END IF;
END $$;
ALTER ROLE matchify_ai SET default_transaction_read_only = on;
ALTER ROLE matchify_ai SET statement_timeout = '120s';
GRANT USAGE ON SCHEMA public TO matchify_ai;
GRANT SELECT ON
  public.bookings, public.slots, public.courts, public.grounds, public.sports, public.users, public.payments,
  public.booking_attendance, public.ground_reviews, public.player_sports, public.assistant_messages
TO matchify_ai;
GRANT EXECUTE ON FUNCTION public.app_now() TO matchify_ai;
-- Row level security is on for these tables, so give this user (and only it) a read-everything policy on each.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['bookings', 'slots', 'courts', 'grounds', 'sports', 'users', 'payments', 'booking_attendance',
                           'ground_reviews', 'player_sports', 'assistant_messages'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS ai_read ON public.%I', t);
    EXECUTE format('CREATE POLICY ai_read ON public.%I FOR SELECT TO matchify_ai USING (true)', t);
  END LOOP;
END $$;
