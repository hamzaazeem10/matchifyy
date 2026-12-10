-- PROPOSAL, NOT A MIGRATION: needs the project owner's approval before it goes into db/migrations/ (where deploys
-- would apply it). Tests apply it to the local test database only (tests/facilities.import.test.ts).
--
-- Real sports facilities found on the map (OpenStreetMap, Wikidata) in Islamabad and Rawalpindi, kept apart from
-- Matchify's venues. A row here is a place that exists, nothing more:
--   1. discovered            a row in this table
--   2. identity confirmed    verification = 'verified' (a second source agrees on the name and place)
--   3. registered by owner   ground_id points at a grounds row (an owner listed it on Matchify)
--   4. approved              that grounds row is approved by an admin (grounds.approval_status)
--   5. bookable              that venue has active courts and open slots
-- Only an owner's own listing (grounds) can ever be booked. This table has no owner, prices, ratings or slots, and
-- imports never set ground_id: linking a registered venue to its discovered place is a separate, deliberate step.
--
-- Additive only, and safe to run again.

BEGIN;

CREATE TABLE IF NOT EXISTS public.discovered_facilities (
  facility_key       text PRIMARY KEY CHECK (facility_key ~ '^(osm:(node|way|relation)/[0-9]+|wikidata:Q[0-9]+)$'),
  name               varchar(200) NOT NULL CHECK (btrim(name) <> ''),
  name_ur            varchar(200),
  city               varchar(20) NOT NULL CHECK (city IN ('Islamabad', 'Rawalpindi')),
  area               varchar(120),
  area_source        varchar(20) CHECK (area_source IN ('osm-address', 'nearest-osm-place')),
  address            text,
  latitude           numeric(9,6) NOT NULL,
  longitude          numeric(9,6) NOT NULL,
  sports             text[] NOT NULL DEFAULT '{}',
  matchify_sports    text[] NOT NULL DEFAULT '{}',
  facility_type      varchar(60) NOT NULL,
  indoor             boolean,
  surface            varchar(60),
  amenities          text[] NOT NULL DEFAULT '{}',
  courts             jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(courts) = 'array'),
  phone              varchar(60),
  website            text,
  access             varchar(40),
  parent_key         text REFERENCES public.discovered_facilities(facility_key) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED,
  verification       varchar(20) NOT NULL CHECK (verification IN ('verified', 'partially_verified', 'unverified')),
  verification_notes text[] NOT NULL DEFAULT '{}',
  merged_keys        text[] NOT NULL DEFAULT '{}',
  sources            jsonb NOT NULL CHECK (jsonb_typeof(sources) = 'array' AND jsonb_array_length(sources) > 0),
  discovered_on      date NOT NULL,
  ground_id          bigint REFERENCES public.grounds(ground_id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now(),
  -- The point must be in the city it is filed under (the same boxes as src/facilities/discovery.ts CITY_BOUNDS).
  CONSTRAINT chk_discovered_city_bounds CHECK (
    (city = 'Islamabad' AND latitude BETWEEN 33.45 AND 33.95 AND longitude BETWEEN 72.75 AND 73.45)
    OR (city = 'Rawalpindi' AND latitude BETWEEN 33.3 AND 33.8 AND longitude BETWEEN 72.75 AND 73.35)
  ),
  -- The same fixed list as grounds.amenities (migration 013).
  CONSTRAINT chk_discovered_amenities CHECK (
    amenities <@ ARRAY[
      'Floodlights', 'Parking', 'Changing rooms', 'Showers', 'Washrooms', 'Drinking water', 'Cafeteria',
      'Equipment rental', 'Air conditioning', 'Spectator seating', 'First aid', 'Wi-Fi', 'Prayer area', 'Lockers'
    ]::text[]
  ),
  CONSTRAINT chk_discovered_matchify_sports CHECK (
    matchify_sports <@ ARRAY['sport_futsal', 'sport_cricket', 'sport_padel', 'sport_basketball', 'sport_badminton', 'sport_table_tennis']::text[]
  )
);

CREATE INDEX IF NOT EXISTS idx_discovered_facilities_city ON public.discovered_facilities (city);
CREATE INDEX IF NOT EXISTS idx_discovered_facilities_point ON public.discovered_facilities (latitude, longitude);
CREATE UNIQUE INDEX IF NOT EXISTS idx_discovered_facilities_ground ON public.discovered_facilities (ground_id) WHERE ground_id IS NOT NULL;

-- The API is the only client (as in migrations 001, 010 and 013): row security on, nothing granted to Supabase's roles.
ALTER TABLE public.discovered_facilities ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON public.discovered_facilities FROM anon; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON public.discovered_facilities FROM authenticated; END IF;
END $$;

COMMIT;
