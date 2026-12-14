-- 022: facility details as proper fields (proposal 6.2: lighting, parking, equipment).
--
--   grounds.lighting            none, partial (some courts) or full
--   grounds.parking_available   and parking_spaces, how many cars fit (empty = not stated)
--   facility_equipment          what the venue lends or rents out, one row per item with how many there are
--
-- grounds.amenities stays: players filter on it. The API keeps "Floodlights", "Parking" and "Equipment rental" in it in
-- step with these fields (matchify-backend/src/venues/details.ts).
--
-- Additive only, and safe to run more than once: existing venues get their fields from the amenities they already list.

BEGIN;

-- The backfill runs only the first time, so running this file again never overrules what an owner chose since.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'grounds' AND column_name = 'lighting') THEN
    ALTER TABLE public.grounds ADD COLUMN lighting varchar(10) NOT NULL DEFAULT 'none';
    ALTER TABLE public.grounds ADD COLUMN parking_available boolean NOT NULL DEFAULT false;
    ALTER TABLE public.grounds ADD COLUMN parking_spaces integer;
    UPDATE public.grounds SET lighting = 'full' WHERE 'Floodlights' = ANY (amenities);
    UPDATE public.grounds SET parking_available = true WHERE 'Parking' = ANY (amenities);
  END IF;
END $$;

ALTER TABLE public.grounds DROP CONSTRAINT IF EXISTS chk_grounds_lighting;
ALTER TABLE public.grounds ADD CONSTRAINT chk_grounds_lighting CHECK (lighting IN ('none', 'partial', 'full'));
ALTER TABLE public.grounds DROP CONSTRAINT IF EXISTS chk_grounds_parking_spaces;
ALTER TABLE public.grounds ADD CONSTRAINT chk_grounds_parking_spaces CHECK (parking_spaces IS NULL OR (parking_available AND parking_spaces BETWEEN 1 AND 5000));

CREATE TABLE IF NOT EXISTS public.facility_equipment (
  equipment_id bigserial PRIMARY KEY,
  ground_id    bigint NOT NULL REFERENCES public.grounds(ground_id) ON DELETE CASCADE,
  name         varchar(60) NOT NULL CHECK (length(trim(name)) > 0),
  quantity     integer NOT NULL CHECK (quantity BETWEEN 1 AND 1000)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_facility_equipment_name ON public.facility_equipment (ground_id, lower(name));

-- The API is the only client: row security on, nothing granted to Supabase's roles.
ALTER TABLE public.facility_equipment ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON public.facility_equipment FROM anon; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON public.facility_equipment FROM authenticated; END IF;
END $$;

COMMIT;
