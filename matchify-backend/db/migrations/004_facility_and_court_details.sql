-- 004: Facility and court fields the owner screens need.
--
-- grounds
--   operating_status  'active' | 'temporarily_closed' | 'inactive'. is_active is kept in step
--                     automatically (true only when 'active'), so create_booking and anything
--                     else that reads is_active keeps working. Existing rows: is_active -> status.
--   approval_status   'pending' | 'approved' | 'rejected'. New facilities wait for an admin before
--                     players can see them. Every EXISTING facility is marked approved.
--   contact_email     shown on the facility page.
--   latitude/longitude become optional: owners often don't know coordinates when they first
--                     list a venue, and made-up coordinates would show players wrong distances.
-- courts
--   court_status      'active' | 'maintenance' | 'inactive', kept in step with is_active the same way.
--   court_type        e.g. "Synthetic Turf", "Wooden Flooring".
--   is_indoor         defaults to true (Matchify is an indoor platform).
--
-- Nothing is removed. Safe to run more than once.

BEGIN;

-- ---------------------------------------------------------------- grounds
ALTER TABLE public.grounds ADD COLUMN IF NOT EXISTS operating_status varchar(20);
ALTER TABLE public.grounds ADD COLUMN IF NOT EXISTS approval_status varchar(20);
ALTER TABLE public.grounds ADD COLUMN IF NOT EXISTS contact_email varchar(255);

UPDATE public.grounds SET operating_status = CASE WHEN is_active THEN 'active' ELSE 'inactive' END
WHERE operating_status IS NULL;
UPDATE public.grounds SET approval_status = 'approved' WHERE approval_status IS NULL;

ALTER TABLE public.grounds ALTER COLUMN operating_status SET DEFAULT 'active';
ALTER TABLE public.grounds ALTER COLUMN operating_status SET NOT NULL;
ALTER TABLE public.grounds ALTER COLUMN approval_status SET DEFAULT 'pending';
ALTER TABLE public.grounds ALTER COLUMN approval_status SET NOT NULL;

ALTER TABLE public.grounds DROP CONSTRAINT IF EXISTS chk_grounds_operating_status;
ALTER TABLE public.grounds ADD CONSTRAINT chk_grounds_operating_status
  CHECK (operating_status IN ('active', 'temporarily_closed', 'inactive'));
ALTER TABLE public.grounds DROP CONSTRAINT IF EXISTS chk_grounds_approval_status;
ALTER TABLE public.grounds ADD CONSTRAINT chk_grounds_approval_status
  CHECK (approval_status IN ('pending', 'approved', 'rejected'));

ALTER TABLE public.grounds ALTER COLUMN latitude DROP NOT NULL;
ALTER TABLE public.grounds ALTER COLUMN longitude DROP NOT NULL;

CREATE INDEX IF NOT EXISTS idx_grounds_owner ON public.grounds (owner_id);

-- ---------------------------------------------------------------- courts
ALTER TABLE public.courts ADD COLUMN IF NOT EXISTS court_status varchar(20);
ALTER TABLE public.courts ADD COLUMN IF NOT EXISTS court_type varchar(50);
ALTER TABLE public.courts ADD COLUMN IF NOT EXISTS is_indoor boolean;

UPDATE public.courts SET court_status = CASE WHEN is_active THEN 'active' ELSE 'inactive' END
WHERE court_status IS NULL;
UPDATE public.courts SET is_indoor = true WHERE is_indoor IS NULL;

ALTER TABLE public.courts ALTER COLUMN court_status SET DEFAULT 'active';
ALTER TABLE public.courts ALTER COLUMN court_status SET NOT NULL;
ALTER TABLE public.courts ALTER COLUMN is_indoor SET DEFAULT true;
ALTER TABLE public.courts ALTER COLUMN is_indoor SET NOT NULL;

ALTER TABLE public.courts DROP CONSTRAINT IF EXISTS chk_courts_status;
ALTER TABLE public.courts ADD CONSTRAINT chk_courts_status
  CHECK (court_status IN ('active', 'maintenance', 'inactive'));

-- ---------------------------------------------------------------- keep is_active in step
-- Whichever column a writer changes wins: setting the status updates is_active, and a
-- direct is_active change (e.g. from the Supabase table editor) updates the status.
CREATE OR REPLACE FUNCTION public.sync_ground_active()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.operating_status IS DISTINCT FROM OLD.operating_status THEN
    NEW.is_active := NEW.operating_status = 'active';
  ELSIF NEW.is_active IS DISTINCT FROM OLD.is_active THEN
    NEW.operating_status := CASE WHEN NEW.is_active THEN 'active' ELSE 'inactive' END;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_sync_ground_active ON public.grounds;
CREATE TRIGGER trg_sync_ground_active
  BEFORE INSERT OR UPDATE OF operating_status, is_active ON public.grounds
  FOR EACH ROW EXECUTE FUNCTION public.sync_ground_active();

CREATE OR REPLACE FUNCTION public.sync_court_active()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' OR NEW.court_status IS DISTINCT FROM OLD.court_status THEN
    NEW.is_active := NEW.court_status = 'active';
  ELSIF NEW.is_active IS DISTINCT FROM OLD.is_active THEN
    NEW.court_status := CASE WHEN NEW.is_active THEN 'active' ELSE 'inactive' END;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_sync_court_active ON public.courts;
CREATE TRIGGER trg_sync_court_active
  BEFORE INSERT OR UPDATE OF court_status, is_active ON public.courts
  FOR EACH ROW EXECUTE FUNCTION public.sync_court_active();

REVOKE EXECUTE ON FUNCTION public.sync_ground_active() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.sync_court_active() FROM PUBLIC;

COMMIT;
