-- 007: attendance and no-shows, the reliability score, facility ratings, notification preferences and live updates.
--
-- refresh_reliability(user)  recomputes users.reliability_score from recorded attendance (bookings and matches)
--                            and the ratings other players gave; the formula is the web app's (see below).
-- refresh_ground_rating(g)   recomputes grounds.rating / total_reviews from ground_reviews.
-- notification_preferences   per-user choices (which categories show in the app / go by email).
-- notifications trigger      pg_notify('matchify_notifications', user_id) on every new or changed notification,
--                            so the API can push "something changed" to that user's open browser tabs.
--
-- Nothing is removed. Safe to run more than once.

BEGIN;

-- ---------------------------------------------------------------- reliability
-- score = round(100 x (attended + 4) / (attended + 2 x noShows + 5) + (averageRating - 3) x 4), kept within 0..100.
-- A new player starts at 80 (as if 4 of their first 5 sessions were attended); a no-show counts double;
-- player reviews nudge the score by up to 8 points either way.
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
  )
  SELECT greatest(0, least(100, round(
           100.0 * (c.attended + 4) / (c.attended + 2 * c.no_shows + 5)
           + coalesce((r.avg - 3) * 4, 0))))::int,
         c.attended, c.no_shows, r.n, round(r.avg, 1)
    FROM counts c, ratings r
$$;

CREATE OR REPLACE FUNCTION public.refresh_reliability(p_user_id bigint) RETURNS numeric
LANGUAGE plpgsql AS $$
DECLARE
  v_score integer;
BEGIN
  SELECT score INTO v_score FROM reliability_breakdown(p_user_id);
  UPDATE users SET reliability_score = v_score WHERE user_id = p_user_id;
  RETURN v_score;
END $$;

-- ---------------------------------------------------------------- facility ratings
CREATE OR REPLACE FUNCTION public.refresh_ground_rating(p_ground_id bigint) RETURNS void
LANGUAGE sql AS $$
  UPDATE grounds g
     SET rating = coalesce((SELECT round(avg(rating)::numeric, 2) FROM ground_reviews WHERE ground_id = p_ground_id), 0),
         total_reviews = (SELECT count(*) FROM ground_reviews WHERE ground_id = p_ground_id)
   WHERE g.ground_id = p_ground_id
$$;

-- One review per player per facility, if existing data allows it.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.ground_reviews GROUP BY ground_id, user_id HAVING count(*) > 1) THEN
    CREATE UNIQUE INDEX IF NOT EXISTS uq_ground_review_per_player ON public.ground_reviews (ground_id, user_id);
  ELSE
    RAISE NOTICE 'Some players reviewed a facility twice; uq_ground_review_per_player was not created.';
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS idx_ground_reviews_ground ON public.ground_reviews (ground_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_player_reviews_reviewed ON public.player_reviews (reviewed_user_id);

-- ---------------------------------------------------------------- notification preferences
CREATE TABLE IF NOT EXISTS public.notification_preferences (
  user_id     bigint PRIMARY KEY REFERENCES public.users(user_id) ON DELETE CASCADE,
  preferences jsonb NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.notification_preferences ENABLE ROW LEVEL SECURITY;

-- ---------------------------------------------------------------- live notification signal
CREATE OR REPLACE FUNCTION public.notify_notification_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('matchify_notifications', NEW.user_id::text);
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_notify_notification_change ON public.notifications;
CREATE TRIGGER trg_notify_notification_change
  AFTER INSERT OR UPDATE OF is_read ON public.notifications
  FOR EACH ROW EXECUTE FUNCTION public.notify_notification_change();

-- Keep the public API roles locked out of everything created above.
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON public.notification_preferences FROM anon;
    REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON public.notification_preferences FROM authenticated;
    REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM authenticated;
  END IF;
END $$;

COMMIT;
