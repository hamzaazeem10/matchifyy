-- 003: Login sessions and reference data.
--
-- user_sessions: one row per signed-in device. users.refresh_token_hash can hold only one
-- token, which would sign a user out everywhere whenever they log in on another device,
-- and the Settings page lists and revokes sessions individually. The old column is left
-- in place (unused) so nothing that reads it breaks.
--
-- Roles and sports: the four roles and six sports are inserted only if a row with the same
-- name (ignoring case, spaces and underscores) does not already exist.

BEGIN;

CREATE TABLE IF NOT EXISTS public.user_sessions (
  session_id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id            bigint NOT NULL REFERENCES public.users(user_id) ON DELETE CASCADE,
  refresh_token_hash text NOT NULL,
  user_agent         text,
  ip_address         text,
  created_at         timestamptz NOT NULL DEFAULT now(),
  last_used_at       timestamptz NOT NULL DEFAULT now(),
  expires_at         timestamptz NOT NULL,
  revoked_at         timestamptz
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_user_sessions_token ON public.user_sessions (refresh_token_hash);
CREATE INDEX IF NOT EXISTS idx_user_sessions_user_active ON public.user_sessions (user_id) WHERE revoked_at IS NULL;

ALTER TABLE public.user_sessions ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON public.user_sessions FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON public.user_sessions FROM authenticated;
  END IF;
END $$;

-- Roles and sports. Works whether role_id / sport_id generate their own values or must be supplied.
DO $$
DECLARE
  r record;
  v_auto boolean;
BEGIN
  SELECT (is_identity = 'YES' OR column_default IS NOT NULL) INTO v_auto
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'roles' AND column_name = 'role_id';

  FOR r IN SELECT * FROM (VALUES
      ('Player',       'Books courts, joins matches and teams'),
      ('Team Captain', 'Manages a team, its members and tournament entries'),
      ('Ground Owner', 'Manages facilities, courts, slots and bookings'),
      ('Admin',        'Platform administration')) AS v(name, description)
  LOOP
    CONTINUE WHEN EXISTS (
      SELECT 1 FROM public.roles x
      WHERE lower(regexp_replace(x.role_name, '[\s_]+', '', 'g')) = lower(regexp_replace(r.name, '[\s_]+', '', 'g')));
    IF v_auto THEN
      INSERT INTO public.roles (role_name, description) VALUES (r.name, r.description);
    ELSE
      INSERT INTO public.roles (role_id, role_name, description)
      VALUES ((SELECT coalesce(max(role_id), 0) + 1 FROM public.roles), r.name, r.description);
    END IF;
  END LOOP;

  SELECT (is_identity = 'YES' OR column_default IS NOT NULL) INTO v_auto
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'sports' AND column_name = 'sport_id';

  FOR r IN SELECT * FROM (VALUES
      ('Futsal',       'Five-a-side indoor football'),
      ('Cricket',      'Indoor and box cricket'),
      ('Padel',        'Doubles racket sport on an enclosed court'),
      ('Basketball',   'Indoor basketball'),
      ('Badminton',    'Singles and doubles badminton'),
      ('Table Tennis', 'Table tennis')) AS v(name, description)
  LOOP
    CONTINUE WHEN EXISTS (
      SELECT 1 FROM public.sports x
      WHERE lower(regexp_replace(x.sport_name, '[\s_]+', '', 'g')) = lower(regexp_replace(r.name, '[\s_]+', '', 'g')));
    IF v_auto THEN
      INSERT INTO public.sports (sport_name, description) VALUES (r.name, r.description);
    ELSE
      INSERT INTO public.sports (sport_id, sport_name, description)
      VALUES ((SELECT coalesce(max(sport_id), 0) + 1 FROM public.sports), r.name, r.description);
    END IF;
  END LOOP;
END $$;

COMMIT;
