-- Phase 7, team balancing: saved teams for a match (approved). Additive only; safe to run more than once.
--
-- Why: an organizer can now generate balanced teams and adjust them (GET /api/matches/:id/teams/suggestion,
-- POST /api/matches/:id/teams/evaluate), but match_players has no column for which team a player is on, so the
-- confirmed teams can't be saved, shown to players, or used later to avoid putting the same people together again.
--
-- What: one nullable column and two audit columns, additive only; nothing existing changes meaning.
--   match_players.team_side   1 = Team A, 2 = Team B, NULL = not assigned (every current row stays NULL)
--   matches.teams_saved_at / teams_saved_by   when and by whom the organizer confirmed the teams
-- Saving runs in one transaction with the match row locked (FOR UPDATE) and re-check that the saved players are
-- exactly the active players at that moment, so a join or leave in between makes the save fail rather than drift.
-- The API is the only client (migration 001): these are columns on tables that are already locked down.

BEGIN;

ALTER TABLE public.match_players ADD COLUMN IF NOT EXISTS team_side smallint;
ALTER TABLE public.match_players DROP CONSTRAINT IF EXISTS chk_match_players_team_side;
ALTER TABLE public.match_players ADD CONSTRAINT chk_match_players_team_side CHECK (team_side IS NULL OR team_side IN (1, 2));

ALTER TABLE public.matches ADD COLUMN IF NOT EXISTS teams_saved_at timestamptz;
ALTER TABLE public.matches ADD COLUMN IF NOT EXISTS teams_saved_by bigint REFERENCES public.users(user_id) ON DELETE SET NULL;

COMMIT;
