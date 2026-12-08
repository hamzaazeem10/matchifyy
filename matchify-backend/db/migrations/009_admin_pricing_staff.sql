-- 009: account suspension, peak-hour pricing, facility staff.
--
-- users           suspended_at / suspension_reason / suspended_by: an admin suspension (is_active goes false too,
--                 so every existing sign-in check keeps working). A self-deactivated account has is_active false
--                 and no suspended_at.
-- pricing_rules   an owner's peak (or off-peak) rate for some weekdays and hours, for one court or a whole facility,
--                 optionally only between two dates. Either a percentage change or a fixed price per hour.
-- slots.base_price / pricing_rule_id  the price before a rule was applied and which rule it was (NULL = none),
--                 so slots can be repriced when the rules change.
-- price_for_slot() the price a new slot gets: the best-matching active rule applied to the base price.
-- roles           adds "Facility Staff".
-- facility_staff  who works the front desk at which facility; staff see and manage that facility's schedule and
--                 bookings, nothing about its money or settings.
-- manages_ground() owner or current staff member.
--
-- Nothing is removed. Safe to run more than once.

BEGIN;

-- ---------------------------------------------------------------- suspension
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS suspended_at timestamptz,
  ADD COLUMN IF NOT EXISTS suspension_reason text,
  ADD COLUMN IF NOT EXISTS suspended_by bigint REFERENCES public.users(user_id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_users_created_at ON public.users (created_at);

-- ---------------------------------------------------------------- pricing
CREATE TABLE IF NOT EXISTS public.pricing_rules (
  rule_id      bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ground_id    bigint NOT NULL REFERENCES public.grounds(ground_id) ON DELETE CASCADE,
  court_id     bigint REFERENCES public.courts(court_id) ON DELETE CASCADE,
  name         varchar(60) NOT NULL,
  days         smallint[] NOT NULL CHECK (cardinality(days) BETWEEN 1 AND 7 AND days <@ ARRAY[1,2,3,4,5,6,7]::smallint[]),
  start_time   time NOT NULL,
  end_time     time NOT NULL CHECK (end_time > start_time),
  adjust_type  varchar(10) NOT NULL CHECK (adjust_type IN ('percent', 'fixed')),
  adjust_value numeric(10, 2) NOT NULL,
  valid_from   date,
  valid_to     date,
  is_active    boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CHECK (adjust_type <> 'percent' OR adjust_value BETWEEN -90 AND 300),
  CHECK (adjust_type <> 'fixed' OR adjust_value > 0),
  CHECK (valid_to IS NULL OR valid_from IS NULL OR valid_to >= valid_from)
);
CREATE INDEX IF NOT EXISTS idx_pricing_rules_ground ON public.pricing_rules (ground_id) WHERE is_active;
ALTER TABLE public.pricing_rules ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pricing_rules FROM anon, authenticated;

ALTER TABLE public.slots ADD COLUMN IF NOT EXISTS base_price numeric(10, 2);
ALTER TABLE public.slots ADD COLUMN IF NOT EXISTS pricing_rule_id bigint REFERENCES public.pricing_rules(rule_id) ON DELETE SET NULL;

-- The rule for a slot: one for this court beats one for the whole facility; then the newest.
CREATE OR REPLACE FUNCTION public.pricing_rule_for(p_court_id bigint, p_date date, p_start time)
RETURNS public.pricing_rules LANGUAGE sql STABLE AS $$
  SELECT r.*
    FROM public.pricing_rules r
    JOIN public.courts c ON c.court_id = p_court_id AND c.ground_id = r.ground_id
   WHERE r.is_active
     AND (r.court_id IS NULL OR r.court_id = p_court_id)
     AND extract(isodow FROM p_date)::smallint = ANY (r.days)
     AND p_start >= r.start_time AND p_start < r.end_time
     AND (r.valid_from IS NULL OR p_date >= r.valid_from)
     AND (r.valid_to IS NULL OR p_date <= r.valid_to)
   ORDER BY (r.court_id IS NOT NULL) DESC, r.created_at DESC, r.rule_id DESC
   LIMIT 1
$$;

-- Price of a slot from its base price (the owner's normal price for that slot length). Whole rupees.
CREATE OR REPLACE FUNCTION public.price_for_slot(p_court_id bigint, p_date date, p_start time, p_end time, p_base numeric)
RETURNS numeric LANGUAGE plpgsql STABLE AS $$
DECLARE
  r public.pricing_rules;
  hours numeric := extract(epoch FROM (p_end - p_start)) / 3600.0;
BEGIN
  r := public.pricing_rule_for(p_court_id, p_date, p_start);
  IF r.rule_id IS NULL THEN RETURN p_base; END IF;
  IF r.adjust_type = 'percent' THEN
    RETURN greatest(0, round(p_base * (1 + r.adjust_value / 100.0)));
  END IF;
  RETURN round(r.adjust_value * hours);
END $$;

-- ---------------------------------------------------------------- staff
INSERT INTO public.roles (role_name, description)
SELECT 'Facility Staff', 'Works the front desk at a facility: schedule, bookings and attendance'
 WHERE NOT EXISTS (SELECT 1 FROM public.roles WHERE lower(replace(role_name, ' ', '')) = 'facilitystaff');

CREATE TABLE IF NOT EXISTS public.facility_staff (
  staff_id   bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  ground_id  bigint NOT NULL REFERENCES public.grounds(ground_id) ON DELETE CASCADE,
  user_id    bigint NOT NULL REFERENCES public.users(user_id) ON DELETE CASCADE,
  added_by   bigint REFERENCES public.users(user_id) ON DELETE SET NULL,
  added_at   timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_facility_staff_current ON public.facility_staff (ground_id, user_id) WHERE removed_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_facility_staff_user ON public.facility_staff (user_id) WHERE removed_at IS NULL;
ALTER TABLE public.facility_staff ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.facility_staff FROM anon, authenticated;

CREATE OR REPLACE FUNCTION public.manages_ground(p_ground_id bigint, p_user_id bigint)
RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM public.grounds WHERE ground_id = p_ground_id AND owner_id = p_user_id)
      OR EXISTS (SELECT 1 FROM public.facility_staff WHERE ground_id = p_ground_id AND user_id = p_user_id AND removed_at IS NULL)
$$;

REVOKE ALL ON FUNCTION public.pricing_rule_for(bigint, date, time) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.price_for_slot(bigint, date, time, time, numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.manages_ground(bigint, bigint) FROM PUBLIC, anon, authenticated;

-- analytics reads by date
CREATE INDEX IF NOT EXISTS idx_slots_date ON public.slots (slot_date);

COMMIT;
