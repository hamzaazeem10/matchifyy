-- 018: push notifications for the Android app (additive: no existing data is changed).
--
-- push_devices  one row per app installation, tied to the session it was registered from. Push goes only to devices whose
--               session is still alive, so signing out, "sign out other devices", a password change or a suspension stops
--               it with no extra step.
-- push_outbox   one row per (notification, device) waiting to be sent. The trigger on notifications fills it inside the
--               same transaction, so every notification is covered wherever it's created, and one that is rolled back is
--               never sent. The API's sender (src/notifications/push.ts) empties it.
BEGIN;

CREATE TABLE IF NOT EXISTS public.push_devices (
  device_id    bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id      bigint NOT NULL REFERENCES public.users(user_id) ON DELETE CASCADE,
  session_id   uuid NOT NULL REFERENCES public.user_sessions(session_id) ON DELETE CASCADE,
  token        text NOT NULL,
  platform     text NOT NULL DEFAULT 'android' CHECK (platform IN ('android', 'ios')),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
-- A phone has one token whoever is signed in on it: registering it again moves it to the new account.
CREATE UNIQUE INDEX IF NOT EXISTS uq_push_devices_token ON public.push_devices (token);
CREATE INDEX IF NOT EXISTS idx_push_devices_user ON public.push_devices (user_id);
CREATE INDEX IF NOT EXISTS idx_push_devices_session ON public.push_devices (session_id);

CREATE TABLE IF NOT EXISTS public.push_outbox (
  push_id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  notification_id  bigint NOT NULL REFERENCES public.notifications(notification_id) ON DELETE CASCADE,
  device_id        bigint NOT NULL REFERENCES public.push_devices(device_id) ON DELETE CASCADE,
  attempts         integer NOT NULL DEFAULT 0,
  created_at       timestamptz NOT NULL DEFAULT now(),
  next_attempt_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_push_outbox_due ON public.push_outbox (next_attempt_at);
CREATE INDEX IF NOT EXISTS idx_push_outbox_notification ON public.push_outbox (notification_id);
CREATE INDEX IF NOT EXISTS idx_push_outbox_device ON public.push_outbox (device_id);

CREATE OR REPLACE FUNCTION public.queue_push() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  -- Two seconds' head start: some notifications get their link just after they are created.
  INSERT INTO push_outbox (notification_id, device_id, next_attempt_at)
  SELECT NEW.notification_id, d.device_id, now() + interval '2 seconds'
    FROM push_devices d
    JOIN user_sessions s ON s.session_id = d.session_id AND s.revoked_at IS NULL AND s.expires_at > now()
   WHERE d.user_id = NEW.user_id;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_queue_push ON public.notifications;
CREATE TRIGGER trg_queue_push AFTER INSERT ON public.notifications
  FOR EACH ROW EXECUTE FUNCTION public.queue_push();

ALTER TABLE public.push_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_outbox ENABLE ROW LEVEL SECURITY;
REVOKE EXECUTE ON FUNCTION public.queue_push() FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE ALL ON public.push_devices, public.push_outbox FROM anon;
    REVOKE EXECUTE ON FUNCTION public.queue_push() FROM anon;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE ALL ON public.push_devices, public.push_outbox FROM authenticated;
    REVOKE EXECUTE ON FUNCTION public.queue_push() FROM authenticated;
  END IF;
END $$;

COMMIT;
