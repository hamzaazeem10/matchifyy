-- Features from the project proposal that had no storage yet. Additive only, and every statement can run again.
--
-- grounds.amenities   what a venue offers (proposal 6.2: lighting, parking, equipment and so on), from a fixed list
--                     so players can filter on it and recommendations can compare venues
-- rival_blocks        a captain's "don't challenge us" list (proposal 6.14, rival detection privacy): a blocked team
--                     can't send this team rematch challenges, and the pair is left out of each other's rivals
-- users.email_verify_* already exist (baseline); email verification now uses them.

BEGIN;

ALTER TABLE public.grounds ADD COLUMN IF NOT EXISTS amenities text[] NOT NULL DEFAULT '{}';

ALTER TABLE public.grounds DROP CONSTRAINT IF EXISTS chk_grounds_amenities;
ALTER TABLE public.grounds ADD CONSTRAINT chk_grounds_amenities CHECK (
  amenities <@ ARRAY[
    'Floodlights', 'Parking', 'Changing rooms', 'Showers', 'Washrooms', 'Drinking water', 'Cafeteria',
    'Equipment rental', 'Air conditioning', 'Spectator seating', 'First aid', 'Wi-Fi', 'Prayer area', 'Lockers'
  ]::text[]
  AND cardinality(amenities) <= 14
);

CREATE TABLE IF NOT EXISTS public.rival_blocks (
  team_id          bigint NOT NULL REFERENCES public.teams(team_id) ON DELETE CASCADE,
  blocked_team_id  bigint NOT NULL REFERENCES public.teams(team_id) ON DELETE CASCADE,
  blocked_by       bigint REFERENCES public.users(user_id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (team_id, blocked_team_id),
  CHECK (team_id <> blocked_team_id)
);
CREATE INDEX IF NOT EXISTS idx_rival_blocks_blocked ON public.rival_blocks (blocked_team_id);

-- The API is the only client (as in migrations 001 and 010): row security on, nothing granted to Supabase's roles.
ALTER TABLE public.rival_blocks ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON public.rival_blocks FROM anon; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON public.rival_blocks FROM authenticated; END IF;
END $$;

COMMIT;
