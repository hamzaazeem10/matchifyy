-- 026: scorers. The player who booked a court can ask someone on Matchify to keep the score of that game; the scorer
-- accepts or declines, and after the game records the result. The venue's owner and staff can also record it.
--
--   booking_scorecards  one row per booking that has a scorer or a recorded score
--
-- Safe to run more than once. Adds one table; nothing existing changes.

BEGIN;

CREATE TABLE IF NOT EXISTS public.booking_scorecards (
  booking_id     bigint PRIMARY KEY REFERENCES public.bookings(booking_id) ON DELETE CASCADE,
  scorer_id      bigint REFERENCES public.users(user_id) ON DELETE SET NULL,
  scorer_status  text NOT NULL DEFAULT 'requested' CHECK (scorer_status IN ('requested', 'accepted', 'declined')),
  team_a         text CHECK (char_length(team_a) BETWEEN 1 AND 60),
  team_b         text CHECK (char_length(team_b) BETWEEN 1 AND 60),
  score_a        integer CHECK (score_a BETWEEN 0 AND 9999),
  score_b        integer CHECK (score_b BETWEEN 0 AND 9999),
  notes          text CHECK (char_length(notes) <= 500),
  recorded_by    bigint REFERENCES public.users(user_id) ON DELETE SET NULL,
  recorded_at    timestamptz,
  requested_at   timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_scorecard_complete CHECK (
    (recorded_at IS NULL) OR (team_a IS NOT NULL AND team_b IS NOT NULL AND score_a IS NOT NULL AND score_b IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_booking_scorecards_scorer ON public.booking_scorecards (scorer_id) WHERE scorer_id IS NOT NULL;

ALTER TABLE public.booking_scorecards ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON public.booking_scorecards FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON public.booking_scorecards FROM authenticated;
  END IF;
END $$;

COMMIT;
