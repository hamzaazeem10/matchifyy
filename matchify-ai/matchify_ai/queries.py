"""SQL that turns the live database into training rows and prediction inputs.

The same query builds the features for training and for predicting, so a model never sees different definitions at
serving time ("train/serve skew"). Times: slot dates and times are Pakistan local time; plain `timestamp` columns are UTC.
"""

# ---------------------------------------------------------------- no-show
# One row per booking, with what was known about the player BEFORE that session (no peeking at the outcome):
# how often they turned up, didn't, or cancelled earlier.
NOSHOW_BASE = """
WITH base AS (
  SELECT b.booking_id, b.user_id, b.booking_status, b.cancelled_by, b.amount::float AS amount,
         (s.slot_date + s.start_time) AS start_local,
         extract(hour FROM s.start_time)::int AS start_hour,
         extract(isodow FROM s.slot_date)::int AS dow,
         extract(epoch FROM ((s.slot_date + s.start_time) AT TIME ZONE 'Asia/Karachi') - (b.booked_at AT TIME ZONE 'UTC')) / 3600.0
           AS lead_time_hours,
         coalesce(p.payment_method, 'Cash') AS payment_method,
         (p.paid_at IS NOT NULL
           AND (p.paid_at AT TIME ZONE 'UTC') < ((s.slot_date + s.start_time) AT TIME ZONE 'Asia/Karachi')) AS prepaid,
         ba.status AS attendance
    FROM bookings b
    JOIN slots s ON s.slot_id = b.slot_id
    JOIN users u ON u.user_id = b.user_id AND NOT coalesce(u.is_simulated, false)
    LEFT JOIN booking_attendance ba ON ba.booking_id = b.booking_id
    LEFT JOIN LATERAL (
      SELECT p.payment_method, p.paid_at FROM payments p WHERE p.booking_id = b.booking_id ORDER BY p.payment_id DESC LIMIT 1
    ) p ON true
), hist AS (
  SELECT base.*,
         count(*) FILTER (WHERE attendance = 'Present') OVER w AS prior_present,
         count(*) FILTER (WHERE attendance = 'Absent') OVER w AS prior_absent,
         count(*) FILTER (WHERE booking_status = 'Cancelled' AND coalesce(cancelled_by, 'player') = 'player') OVER w AS prior_cancelled,
         count(*) OVER w AS prior_total
    FROM base
  WINDOW w AS (PARTITION BY user_id ORDER BY start_local, booking_id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING)
)
"""

# Sessions whose attendance was recorded: the labelled examples.
NOSHOW_TRAINING = NOSHOW_BASE + """
SELECT booking_id, start_local, start_hour, dow, lead_time_hours, payment_method, prepaid, amount,
       prior_present, prior_absent, prior_cancelled, prior_total,
       (attendance = 'Absent')::int AS no_show
  FROM hist
 WHERE attendance IN ('Present', 'Absent')
 ORDER BY start_local, booking_id
"""

# Live bookings to score.
NOSHOW_SERVING = NOSHOW_BASE + """
SELECT booking_id, start_local, start_hour, dow, lead_time_hours, payment_method, prepaid, amount,
       prior_present, prior_absent, prior_cancelled, prior_total
  FROM hist
 WHERE booking_id = ANY(%(ids)s)
"""

# ---------------------------------------------------------------- demand (per slot: will it be booked?)
_DEMAND_SELECT = """
SELECT s.slot_id, c.ground_id, c.court_id, sp.sport_name AS sport, s.slot_date, s.start_time, s.end_time,
       extract(hour FROM s.start_time)::int AS hour,
       extract(isodow FROM s.slot_date)::int AS dow,
       extract(epoch FROM (s.end_time - s.start_time)) / 3600.0 AS hours,
       s.price::float AS price,
       (c.price_per_hour * extract(epoch FROM (s.end_time - s.start_time)) / 3600.0)::float AS normal_price,
       EXISTS (SELECT 1 FROM bookings b WHERE b.slot_id = s.slot_id AND b.booking_status NOT IN ('Cancelled', 'Rejected'))::int AS booked
  FROM slots s
  JOIN courts c ON c.court_id = s.court_id
  JOIN grounds g ON g.ground_id = c.ground_id
  JOIN sports sp ON sp.sport_id = c.sport_id
"""

# Past slots that were open to book (blocked ones are left out: nobody could book them).
DEMAND_TRAINING = _DEMAND_SELECT + """
 WHERE s.slot_date < app_now()::date
   AND s.slot_date >= app_now()::date - %(days)s
   AND (s.status <> 'Blocked' OR EXISTS (SELECT 1 FROM bookings b WHERE b.slot_id = s.slot_id))
 ORDER BY s.slot_date, s.start_time, s.slot_id
"""

# Upcoming slots at the given facilities.
DEMAND_SERVING = _DEMAND_SELECT + """
 WHERE c.ground_id = ANY(%(grounds)s)
   AND s.slot_date BETWEEN app_now()::date AND app_now()::date + %(days)s
   AND s.status <> 'Blocked'
   AND c.court_status = 'active'
 ORDER BY s.slot_date, s.start_time
"""

# How many bookings each facility usually gets per day (the last 8 weeks), to tell a surge from a normal day.
DEMAND_TYPICAL = """
SELECT c.ground_id, count(*)::float / 56.0 AS per_day
  FROM bookings b JOIN slots s ON s.slot_id = b.slot_id JOIN courts c ON c.court_id = s.court_id
 WHERE b.booking_status NOT IN ('Cancelled', 'Rejected')
   AND s.slot_date BETWEEN app_now()::date - 56 AND app_now()::date - 1
   AND c.ground_id = ANY(%(grounds)s)
 GROUP BY c.ground_id
"""

# ---------------------------------------------------------------- recommendations
# Who booked where (completed or upcoming bookings count; cancelled ones don't), with any rating they gave.
INTERACTIONS = """
SELECT b.user_id, c.ground_id, count(*)::float AS bookings, max(s.slot_date) AS last_date,
       max(gr.rating)::float AS rating
  FROM bookings b
  JOIN users u ON u.user_id = b.user_id AND NOT coalesce(u.is_simulated, false)
  JOIN slots s ON s.slot_id = b.slot_id
  JOIN courts c ON c.court_id = s.court_id
  LEFT JOIN ground_reviews gr ON gr.ground_id = c.ground_id AND gr.user_id = b.user_id
 WHERE b.booking_status NOT IN ('Cancelled', 'Rejected')
 GROUP BY b.user_id, c.ground_id
"""

USER_INTERACTIONS = INTERACTIONS.replace("GROUP BY b.user_id, c.ground_id", "AND b.user_id = %(user)s GROUP BY b.user_id, c.ground_id")

# What a player likes: the sports they set in their profile plus what they book, and what they usually pay per hour.
USER_PROFILE = """
SELECT
  (SELECT coalesce(array_agg(DISTINCT sp.sport_name), '{}') FROM (
      SELECT ps.sport_id FROM player_sports ps WHERE ps.user_id = %(user)s
      UNION
      SELECT c.sport_id FROM bookings b JOIN slots s ON s.slot_id = b.slot_id JOIN courts c ON c.court_id = s.court_id
       WHERE b.user_id = %(user)s AND b.booking_status NOT IN ('Cancelled', 'Rejected')
  ) x JOIN sports sp ON sp.sport_id = x.sport_id) AS sports,
  (SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY b.amount / greatest(extract(epoch FROM (s.end_time - s.start_time)) / 3600.0, 0.25))
     FROM bookings b JOIN slots s ON s.slot_id = b.slot_id
    WHERE b.user_id = %(user)s AND b.booking_status NOT IN ('Cancelled', 'Rejected'))::float AS typical_hourly
"""

GROUND_FEATURES = """
SELECT g.ground_id, g.ground_name, g.rating::float AS rating, coalesce(g.total_reviews, 0) AS reviews,
       array_agg(DISTINCT sp.sport_name) AS sports,
       min(c.price_per_hour)::float AS min_hourly
  FROM grounds g
  JOIN courts c ON c.ground_id = g.ground_id AND c.court_status = 'active'
  JOIN sports sp ON sp.sport_id = c.sport_id
 WHERE g.ground_id = ANY(%(grounds)s)
 GROUP BY g.ground_id
"""

COUNTS = """
SELECT
  (SELECT count(*) FROM booking_attendance WHERE status IN ('Present', 'Absent')) AS labelled_sessions,
  (SELECT count(*) FROM slots WHERE slot_date < app_now()::date) AS past_slots,
  (SELECT count(*) FROM bookings WHERE booking_status NOT IN ('Cancelled', 'Rejected')) AS bookings,
  (SELECT count(DISTINCT user_id) FROM bookings) AS players_who_booked
"""

# ---------------------------------------------------------------- chatbot
# Real questions to learn from: ones an admin labelled, and confident answers the user marked helpful.
CHATBOT_TRAINING = """
SELECT body AS text, coalesce(label_intent, intent) AS intent
  FROM assistant_messages
 WHERE sender = 'user'
   AND (label_intent IS NOT NULL OR (helpful IS TRUE AND confidence >= 0.8 AND intent IS NOT NULL))
"""
