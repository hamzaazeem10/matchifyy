-- 008: matches, teams, tournaments and leagues, player sports.
--
-- matches            one live match per booking; when it was cancelled and why.
-- penalty_log        can point at a match (match no-shows count against reliability like booking no-shows).
-- team_requests      a player asks to join a team; the captain answers.
-- team_invitations   a captain invites a player; the player answers.
-- tournament_matches round and position of each game, and byes (a team with no opponent goes straight through).
-- tournaments        the champion, once decided.
-- validate_tournament_match  now accepts byes (no scores) and league draws (no winner).
-- player_sports      the sports a player plays and their level in each (for profiles and match-making).
-- settle_due_matches() completes matches whose session has ended and cancels those whose booking was cancelled,
--                      telling the players.
--
-- Nothing is removed. Safe to run more than once.

BEGIN;

-- ---------------------------------------------------------------- matches
ALTER TABLE public.matches
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancel_reason varchar(20);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.matches WHERE match_status <> 'Cancelled' AND booking_id IS NOT NULL
                 GROUP BY booking_id HAVING count(*) > 1) THEN
    CREATE UNIQUE INDEX IF NOT EXISTS uq_live_match_per_booking ON public.matches (booking_id) WHERE match_status <> 'Cancelled';
  ELSE
    RAISE NOTICE 'Some bookings have two live matches; uq_live_match_per_booking was not created.';
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS idx_matches_status ON public.matches (match_status);
CREATE INDEX IF NOT EXISTS idx_match_players_user ON public.match_players (user_id);
CREATE INDEX IF NOT EXISTS idx_join_requests_user ON public.join_requests (user_id);

ALTER TABLE public.penalty_log ADD COLUMN IF NOT EXISTS match_id bigint REFERENCES public.matches(match_id) ON DELETE SET NULL;

-- ---------------------------------------------------------------- teams
CREATE TABLE IF NOT EXISTS public.team_requests (
  request_id   bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  team_id      bigint NOT NULL REFERENCES public.teams(team_id) ON DELETE CASCADE,
  user_id      bigint NOT NULL REFERENCES public.users(user_id) ON DELETE CASCADE,
  status       varchar(10) NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Accepted', 'Rejected', 'Cancelled')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  responded_at timestamptz,
  UNIQUE (team_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_team_requests_user ON public.team_requests (user_id);

CREATE TABLE IF NOT EXISTS public.team_invitations (
  invitation_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  team_id       bigint NOT NULL REFERENCES public.teams(team_id) ON DELETE CASCADE,
  user_id       bigint NOT NULL REFERENCES public.users(user_id) ON DELETE CASCADE,
  invited_by    bigint NOT NULL REFERENCES public.users(user_id) ON DELETE CASCADE,
  status        varchar(10) NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Accepted', 'Declined', 'Cancelled')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  responded_at  timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_open_team_invitation ON public.team_invitations (team_id, user_id) WHERE status = 'Pending';
CREATE INDEX IF NOT EXISTS idx_team_invitations_user ON public.team_invitations (user_id);
CREATE INDEX IF NOT EXISTS idx_team_members_user ON public.team_members (user_id);

ALTER TABLE public.team_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.team_invitations ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------- tournaments
ALTER TABLE public.tournament_matches
  ADD COLUMN IF NOT EXISTS round_no integer,
  ADD COLUMN IF NOT EXISTS slot_no integer,
  ADD COLUMN IF NOT EXISTS is_bye boolean NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS idx_tournament_matches_tournament ON public.tournament_matches (tournament_id, round_no, slot_no);
ALTER TABLE public.tournaments ADD COLUMN IF NOT EXISTS champion_team_id bigint REFERENCES public.teams(team_id) ON DELETE SET NULL;

CREATE OR REPLACE FUNCTION public.validate_tournament_match() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.team1_score IS NOT NULL AND NEW.team1_score < 0 OR NEW.team2_score IS NOT NULL AND NEW.team2_score < 0 THEN
    RAISE EXCEPTION 'Scores cannot be negative.';
  END IF;
  IF NEW.winner_team_id IS NOT NULL AND NEW.winner_team_id IS DISTINCT FROM NEW.team1_id AND NEW.winner_team_id IS DISTINCT FROM NEW.team2_id THEN
    RAISE EXCEPTION 'Winner team must be either team 1 or team 2.';
  END IF;
  IF NEW.winner_team_id IS NOT NULL AND NEW.match_status <> 'Completed' THEN
    RAISE EXCEPTION 'Winner can only be assigned when match status is Completed.';
  END IF;
  -- A bye has one team and no game: it is completed without scores, and that team goes through.
  IF NEW.is_bye THEN
    RETURN NEW;
  END IF;
  IF NEW.match_status = 'Completed' AND (NEW.team1_score IS NULL OR NEW.team2_score IS NULL) THEN
    RAISE EXCEPTION 'Completed tournament matches must have scores for both teams.';
  END IF;
  IF NEW.match_status = 'Completed' AND NEW.winner_team_id IS NOT NULL THEN
    IF NEW.team1_score > NEW.team2_score AND NEW.winner_team_id <> NEW.team1_id THEN
      RAISE EXCEPTION 'Winner must be team 1 because team 1 has the higher score.';
    ELSIF NEW.team2_score > NEW.team1_score AND NEW.winner_team_id <> NEW.team2_id THEN
      RAISE EXCEPTION 'Winner must be team 2 because team 2 has the higher score.';
    ELSIF NEW.team1_score = NEW.team2_score THEN
      RAISE EXCEPTION 'A tied match cannot have a winner without a tie-break rule.';
    END IF;
  END IF;
  -- A drawn league game is completed with equal scores and no winner.
  RETURN NEW;
END $$;

-- ---------------------------------------------------------------- player sports
CREATE TABLE IF NOT EXISTS public.player_sports (
  user_id     bigint NOT NULL REFERENCES public.users(user_id) ON DELETE CASCADE,
  sport_id    smallint NOT NULL REFERENCES public.sports(sport_id) ON DELETE CASCADE,
  skill_level varchar(20) NOT NULL CHECK (skill_level IN ('Beginner', 'Intermediate', 'Advanced', 'Expert')),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, sport_id)
);
ALTER TABLE public.player_sports ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------- settlement
CREATE OR REPLACE FUNCTION public.settle_due_matches() RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE
  v_count integer := 0;
  r record;
  p record;
BEGIN
  -- The court booking behind a match was cancelled, declined or expired: the match is off.
  FOR r IN
    UPDATE matches m
       SET match_status = 'Cancelled', cancelled_at = now(), cancel_reason = 'booking', updated_at = CURRENT_TIMESTAMP
      FROM bookings b
     WHERE b.booking_id = m.booking_id
       AND b.booking_status IN ('Cancelled', 'Rejected')
       AND m.match_status IN ('Open', 'Full', 'Started')
    RETURNING m.match_id, m.title, m.creator_id
  LOOP
    v_count := v_count + 1;
    FOR p IN SELECT user_id FROM match_players WHERE match_id = r.match_id AND player_status = 'Active' AND user_id <> r.creator_id LOOP
      PERFORM create_notification(p.user_id, 'match', 'Match cancelled',
        r.title || ' was cancelled because its court booking was cancelled.', NULL, r.match_id);
    END LOOP;
    UPDATE join_requests SET request_status = 'Cancelled', responded_at = CURRENT_TIMESTAMP
     WHERE match_id = r.match_id AND request_status = 'Pending';
  END LOOP;

  -- The session is over: the match has been played. Unanswered requests lapse.
  FOR r IN
    UPDATE matches m
       SET match_status = 'Completed', updated_at = CURRENT_TIMESTAMP
      FROM bookings b JOIN slots s ON s.slot_id = b.slot_id
     WHERE b.booking_id = m.booking_id
       AND b.booking_status IN ('Confirmed', 'Completed')
       AND m.match_status IN ('Open', 'Full', 'Started')
       AND (s.slot_date + s.end_time) <= app_now()
    RETURNING m.match_id
  LOOP
    v_count := v_count + 1;
    UPDATE join_requests SET request_status = 'Cancelled', responded_at = CURRENT_TIMESTAMP
     WHERE match_id = r.match_id AND request_status = 'Pending';
  END LOOP;
  RETURN v_count;
END $$;

-- Keep the public API roles locked out of everything created above.
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = t) THEN
      EXECUTE format('REVOKE ALL ON public.team_requests, public.team_invitations, public.player_sports FROM %I', t);
      EXECUTE format('REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM %I', t);
    END IF;
  END LOOP;
END $$;

COMMIT;
