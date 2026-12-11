-- 016: authentication hardening (Module 6.1). Additive only: no data is changed or removed.
--
-- 1. Refresh-token reuse detection: each session remembers the token it replaced and when, so a token presented again
--    after rotation can be recognised (a stolen copy) instead of looking like an unknown token.
-- 2. Email addresses are unique regardless of case. The app already stores them in lower case; the index enforces it
--    and makes sign-in lookups (lower(email) = lower($1)) use an index instead of scanning users.
--    If an existing database already holds two addresses that differ only in case, the unique index is NOT created
--    (that would fail the migration) and a plain index is created instead, with a notice to resolve them by hand.
-- 3. Reset and verification links are looked up by their hash: partial indexes keep those lookups fast.
BEGIN;

ALTER TABLE public.user_sessions ADD COLUMN IF NOT EXISTS previous_refresh_token_hash text;
ALTER TABLE public.user_sessions ADD COLUMN IF NOT EXISTS rotated_at timestamptz;
CREATE INDEX IF NOT EXISTS idx_user_sessions_previous_token ON public.user_sessions (previous_refresh_token_hash)
  WHERE previous_refresh_token_hash IS NOT NULL;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.users GROUP BY lower(email) HAVING count(*) > 1) THEN
    RAISE NOTICE '016: some emails differ only by case; created a non-unique index. Merge those accounts, then create uq_users_email_lower.';
    CREATE INDEX IF NOT EXISTS idx_users_email_lower ON public.users (lower(email));
  ELSE
    CREATE UNIQUE INDEX IF NOT EXISTS uq_users_email_lower ON public.users (lower(email));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_users_reset_token ON public.users (password_reset_token_hash) WHERE password_reset_token_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_users_verify_token ON public.users (email_verify_token_hash) WHERE email_verify_token_hash IS NOT NULL;

COMMIT;
