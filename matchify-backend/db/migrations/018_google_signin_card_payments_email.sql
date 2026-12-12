-- 018: Google sign-in, card top-ups through Stripe, notification emails, and the 6.8 cancellation-policy columns.
-- Additive only and safe to run more than once: nothing is removed or rewritten.
--
--   users.google_sub              the Google account (OpenID "sub") linked to a Matchify account, for "Sign in with Google"
--   card_checkouts                one row per Stripe Checkout session; credited to the wallet exactly once
--   notifications.emailed_at      when a notification was also sent by email (NULL = not yet / not wanted)
--   grounds/bookings.cancellation_policy
--                                 per-venue cancellation policy and the copy taken onto each booking; this used to be
--                                 the hand-run docs/attendance_schema_change.sql, so `npm run migrate` now applies it.
BEGIN;

-- ------------------------------------------------------------------ Google sign-in
ALTER TABLE public.users ADD COLUMN IF NOT EXISTS google_sub varchar(64);
CREATE UNIQUE INDEX IF NOT EXISTS uq_users_google_sub ON public.users (google_sub) WHERE google_sub IS NOT NULL;

-- ------------------------------------------------------------------ card top-ups (Stripe Checkout)
CREATE TABLE IF NOT EXISTS public.card_checkouts (
  checkout_id   varchar(255) PRIMARY KEY,              -- Stripe's Checkout Session id (cs_test_... / cs_live_...)
  user_id       bigint NOT NULL REFERENCES public.users (user_id) ON DELETE CASCADE,
  amount        numeric(12,2) NOT NULL CHECK (amount > 0),
  status        varchar(20) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'paid', 'expired', 'failed')),
  wallet_tx_id  bigint,
  created_at    timestamptz NOT NULL DEFAULT now(),
  completed_at  timestamptz
);
CREATE INDEX IF NOT EXISTS idx_card_checkouts_user ON public.card_checkouts (user_id, created_at DESC);

-- ------------------------------------------------------------------ notification emails
ALTER TABLE public.notifications ADD COLUMN IF NOT EXISTS emailed_at timestamptz;
-- Everything that exists before this migration counts as handled, so turning emails on never sends a backlog.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.job_runs WHERE job = 'migration' AND run_key = '018_notification_backlog') THEN
    UPDATE public.notifications SET emailed_at = now() WHERE emailed_at IS NULL;
    INSERT INTO public.job_runs (job, run_key) VALUES ('migration', '018_notification_backlog');
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS idx_notifications_email_queue ON public.notifications (created_at) WHERE emailed_at IS NULL;

-- ------------------------------------------------------------------ 6.8 cancellation policies
ALTER TABLE public.grounds  ADD COLUMN IF NOT EXISTS cancellation_policy jsonb;
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS cancellation_policy jsonb;

-- ------------------------------------------------------------------ lock down the new table like every other one
ALTER TABLE public.card_checkouts ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON public.card_checkouts FROM anon; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON public.card_checkouts FROM authenticated; END IF;
END $$;

COMMIT;
