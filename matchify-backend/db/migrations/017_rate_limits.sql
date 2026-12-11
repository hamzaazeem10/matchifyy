-- 017: shared rate-limit counters (additive). With more than one API instance, counting sign-in attempts in each
-- process's memory would let an attacker spread guesses across instances; counting here makes the limits global.
-- Rows are tiny and short-lived (one per client key per window); old ones are deleted by the API as it goes.
-- job_runs: scheduled jobs that must happen once across all instances (e.g. the weekly retrain) record each run.
BEGIN;

CREATE TABLE IF NOT EXISTS public.rate_limit_hits (
  key       text PRIMARY KEY,
  hits      integer NOT NULL,
  reset_at  timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rate_limit_hits_reset ON public.rate_limit_hits (reset_at);

CREATE TABLE IF NOT EXISTS public.job_runs (
  job      text NOT NULL,
  run_key  text NOT NULL,
  ran_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (job, run_key)
);

ALTER TABLE public.rate_limit_hits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.job_runs ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON public.rate_limit_hits, public.job_runs FROM anon; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON public.rate_limit_hits, public.job_runs FROM authenticated; END IF;
END $$;

COMMIT;
