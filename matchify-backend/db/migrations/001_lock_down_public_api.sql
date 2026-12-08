-- 001: Lock down Supabase's public Data API.
--
-- Why: Supabase publishes every table in `public` through its REST API, reachable with the
-- project's public "anon" key. 21 of 26 tables had row-level security (RLS) switched off,
-- so bookings, payments and wallet transactions could be read or changed by anyone holding
-- that key. Matchify's backend is the only thing that should touch the database.
--
-- Safe for the backend: it connects as the `postgres` owner role, and table owners are not
-- subject to RLS. No data is changed. Re-running this file is harmless.

BEGIN;

-- 1. Turn RLS on for every table in public. With no policy for anon/authenticated, they see nothing.
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.tablename);
  END LOOP;
END $$;

-- 2. Remove direct table, sequence and function access for the API roles.
--    (Functions such as create_booking take a user id as a plain argument, so calling them
--    straight from the browser would let anyone act as any user.)
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM %I', r);
      EXECUTE format('REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM %I', r);
      -- Objects created later by the owner must not be exposed automatically either.
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM %I', r);
    END IF;
  END LOOP;
END $$;

REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;

COMMIT;
