-- PROPOSAL ONLY (not applied, not in db/migrations). Facility Management (6.2) hardening.
-- Today amenities are grounds.amenities: a validated list of names (Floodlights, Parking, Equipment rental, ...,
-- see matchify-backend/src/venues/amenities.ts). Structured lighting / parking capacity / equipment inventory need the
-- additive columns and table below. Review, then copy into db/migrations/0NN_facility_amenities.sql to adopt.
-- Everything is additive and safe to re-run; no existing data changes.
BEGIN;

-- 1. Structured amenities on the facility.
ALTER TABLE public.grounds ADD COLUMN IF NOT EXISTS lighting varchar(10) NOT NULL DEFAULT 'none';
ALTER TABLE public.grounds DROP CONSTRAINT IF EXISTS chk_grounds_lighting;
ALTER TABLE public.grounds ADD CONSTRAINT chk_grounds_lighting CHECK (lighting IN ('none', 'partial', 'full'));
ALTER TABLE public.grounds ADD COLUMN IF NOT EXISTS parking_available boolean NOT NULL DEFAULT false;
ALTER TABLE public.grounds ADD COLUMN IF NOT EXISTS parking_slots integer;
ALTER TABLE public.grounds DROP CONSTRAINT IF EXISTS chk_grounds_parking_slots;
ALTER TABLE public.grounds ADD CONSTRAINT chk_grounds_parking_slots CHECK (parking_slots IS NULL OR parking_slots >= 0);

-- Carry the existing name list over once (Floodlights -> full lighting, Parking -> parking available).
UPDATE public.grounds SET lighting = 'full' WHERE lighting = 'none' AND 'Floodlights' = ANY (amenities);
UPDATE public.grounds SET parking_available = true WHERE NOT parking_available AND 'Parking' = ANY (amenities);

-- 2. Equipment inventory: one row per item and facility, no duplicates (case-insensitive), quantity >= 0.
CREATE TABLE IF NOT EXISTS public.facility_equipment (
  equipment_id bigserial PRIMARY KEY,
  ground_id    bigint NOT NULL REFERENCES public.grounds(ground_id) ON DELETE CASCADE,
  name         varchar(60) NOT NULL CHECK (length(trim(name)) > 0),
  quantity     integer NOT NULL CHECK (quantity >= 0),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_facility_equipment_name ON public.facility_equipment (ground_id, lower(name));
ALTER TABLE public.facility_equipment ENABLE ROW LEVEL SECURITY;

-- 3. Uniqueness backed by the database (the API already checks both under a row lock; these make it absolute).
--    Create only after confirming no existing duplicates:
--      SELECT ground_id, lower(court_name), count(*) FROM courts GROUP BY 1, 2 HAVING count(*) > 1;
--      SELECT owner_id, lower(trim(ground_name)), lower(trim(address)), count(*) FROM grounds WHERE is_active GROUP BY 1, 2, 3 HAVING count(*) > 1;
CREATE UNIQUE INDEX IF NOT EXISTS uq_courts_ground_name ON public.courts (ground_id, lower(court_name));
CREATE UNIQUE INDEX IF NOT EXISTS uq_grounds_owner_name_address ON public.grounds (owner_id, lower(trim(ground_name)), lower(trim(address))) WHERE is_active;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON public.facility_equipment FROM anon; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON public.facility_equipment FROM authenticated; END IF;
END $$;

COMMIT;
