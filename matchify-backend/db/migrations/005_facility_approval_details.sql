-- 005: Details of an admin's approval decision on a facility.
--
--   approval_reason      why a facility was rejected (shown to the owner)
--   approval_decided_at  when an admin approved or rejected it
--
-- When an owner edits a rejected facility, the backend sends it back for review (approval_status
-- returns to 'pending'). Nothing is removed. Safe to run more than once.

BEGIN;

ALTER TABLE public.grounds ADD COLUMN IF NOT EXISTS approval_reason text;
ALTER TABLE public.grounds ADD COLUMN IF NOT EXISTS approval_decided_at timestamptz;

CREATE INDEX IF NOT EXISTS idx_grounds_approval ON public.grounds (approval_status, operating_status);
CREATE INDEX IF NOT EXISTS idx_ground_reviews_ground ON public.ground_reviews (ground_id, created_at DESC);

COMMIT;
