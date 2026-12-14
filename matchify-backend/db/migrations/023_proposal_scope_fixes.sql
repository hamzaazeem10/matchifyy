-- 023: gaps found when checking the code against the FYP proposal (scope document). Additive and safe to run more
-- than once: one new table, new functions and a trigger; no existing table or column is changed.
--
--   1. platform_settings   system-level controls an admin can change (proposal: administrators "handle system-level
--                          controls and policies"): the no-show penalty ladder and the AI no-show alert thresholds.
--                          Empty until an admin saves, and the API's defaults are today's values, so nothing changes.
--   2. reliability score   also counts late cancellations and payment behaviour (proposal 6.14, "Reliability Risk
--                          Detection": down on no-shows, late cancellations and incomplete payments; up on attendance,
--                          on-time payments and good reviews).
--
-- ---------------------------------------------------------------- 2. the reliability score
-- reliability_breakdown() keeps its exact signature, so everything that reads it keeps working. Only the score it
-- returns now takes three more counts into account:
--
--   late cancellations   the player cancelled after the free window (penalty_log 'late_cancellation', which the API
--                        already records when a cancellation earns only a partial refund); a revoked one doesn't count
--   missed payments      a bank-transfer hold ran out with nothing paid (payment_events 'expired')
--   on-time payments     a completed booking that was paid before the session started
--
--   score = 100 x (attended + 4 + 0.5 x on-time payments)
--             / (attended + 2 x no-shows + late cancellations + 2 x missed payments + 5 + 0.5 x on-time payments)
--           + (average review - 3) x 4, kept within 0-100
--
-- A player with none of the three new events gets exactly the score they had before. A new player still starts at 80.
-- users.reliability_score (the stored copy shown to admins and in reports) is refreshed when a payment is approved or
-- runs out, by a trigger on payment_events; the API refreshes it after a late cancellation.
BEGIN;

-- ---------------------------------------------------------------- 1. platform settings
CREATE TABLE IF NOT EXISTS public.platform_settings (
  key        varchar(50) PRIMARY KEY,
  value      jsonb NOT NULL,
  updated_by bigint REFERENCES public.users(user_id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.platform_settings ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------- 2. the reliability score
CREATE OR REPLACE FUNCTION public.reliability_factors(p_user_id bigint)
RETURNS TABLE (late_cancellations integer, missed_payments integer, on_time_payments integer)
LANGUAGE sql STABLE AS $$
  SELECT
    (SELECT count(*)::int FROM penalty_log p
      WHERE p.user_id = p_user_id AND p.reason = 'late_cancellation'
        AND NOT EXISTS (SELECT 1 FROM penalty_log r WHERE r.user_id = p.user_id AND r.reason = 'revoked:' || p.log_id)),
    (SELECT count(DISTINCT pe.payment_id)::int FROM payment_events pe JOIN payments pa ON pa.payment_id = pe.payment_id
      WHERE pa.user_id = p_user_id AND pe.event = 'expired'),
    (SELECT count(DISTINCT pa.booking_id)::int
       FROM payments pa JOIN bookings b ON b.booking_id = pa.booking_id JOIN slots s ON s.slot_id = b.slot_id
      WHERE pa.user_id = p_user_id AND b.user_id = p_user_id
        AND pa.payment_status IN ('Paid', 'Refunded') AND pa.paid_at IS NOT NULL
        AND b.booking_status = 'Completed'
        -- paid_at is UTC; slot times are Pakistan wall-clock time
        AND (pa.paid_at AT TIME ZONE 'UTC' AT TIME ZONE 'Asia/Karachi') <= (s.slot_date + s.start_time))
$$;

CREATE OR REPLACE FUNCTION public.reliability_breakdown(p_user_id bigint)
RETURNS TABLE (score integer, attended integer, no_shows integer, reviews_count integer, average_rating numeric)
LANGUAGE sql STABLE AS $$
  WITH marks AS (
    SELECT ba.status
      FROM booking_attendance ba JOIN bookings b ON b.booking_id = ba.booking_id
     WHERE b.user_id = p_user_id AND ba.status IN ('Present', 'Absent')
    UNION ALL
    SELECT CASE WHEN a.attendance_status IN ('Present', 'Late') THEN 'Present' ELSE 'Absent' END
      FROM attendance a JOIN match_players mp ON mp.match_player_id = a.match_player_id
     WHERE mp.user_id = p_user_id AND a.attendance_status IN ('Present', 'Late', 'Absent')
  ),
  counts AS (
    SELECT count(*) FILTER (WHERE status = 'Present')::int AS attended,
           count(*) FILTER (WHERE status = 'Absent')::int AS no_shows
      FROM marks
  ),
  ratings AS (
    SELECT count(*)::int AS n, avg(rating)::numeric AS avg FROM player_reviews WHERE reviewed_user_id = p_user_id
  ),
  f AS (SELECT * FROM reliability_factors(p_user_id))
  SELECT greatest(0, least(100, round(
           100.0 * (c.attended + 4 + 0.5 * f.on_time_payments)
                 / (c.attended + 2 * c.no_shows + f.late_cancellations + 2 * f.missed_payments + 5 + 0.5 * f.on_time_payments)
           + coalesce((r.avg - 3) * 4, 0))))::int,
         c.attended, c.no_shows, r.n, round(r.avg, 1)
    FROM counts c, ratings r, f
$$;

-- Keep the stored copy current when a payment is approved (on time or not) or a hold runs out unpaid.
CREATE OR REPLACE FUNCTION public.payment_event_refresh_reliability() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_user bigint;
BEGIN
  SELECT user_id INTO v_user FROM payments WHERE payment_id = NEW.payment_id;
  IF v_user IS NOT NULL THEN
    PERFORM refresh_reliability(v_user);
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_payment_event_reliability ON public.payment_events;
CREATE TRIGGER trg_payment_event_reliability
  AFTER INSERT ON public.payment_events
  FOR EACH ROW WHEN (NEW.event IN ('approved', 'expired'))
  EXECUTE FUNCTION public.payment_event_refresh_reliability();

REVOKE ALL ON FUNCTION public.reliability_factors(bigint) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.payment_event_refresh_reliability() FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON public.platform_settings FROM anon;
    REVOKE ALL ON FUNCTION public.reliability_factors(bigint) FROM anon;
    REVOKE ALL ON FUNCTION public.payment_event_refresh_reliability() FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON public.platform_settings FROM authenticated;
    REVOKE ALL ON FUNCTION public.reliability_factors(bigint) FROM authenticated;
    REVOKE ALL ON FUNCTION public.payment_event_refresh_reliability() FROM authenticated;
  END IF;
END $$;

COMMIT;
