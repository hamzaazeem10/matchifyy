-- 022: a fuller payment history, and retries for notification emails.
--
--   payment_events   may now also record 'received' (the venue marked a cash payment as received) and 'refunded' (the
--                    venue recorded a refund), so every change of a payment's status has who, when and how much.
--   notifications    email_attempts counts tries to email a notification. A failed send (e.g. Gmail briefly down) is
--                    tried again on the next sweep, up to 3 tries while the notification is still recent.
--
-- Safe to run more than once. Widens one CHECK constraint and adds one column with a default; nothing is removed.

ALTER TABLE public.payment_events DROP CONSTRAINT IF EXISTS chk_payment_event;
ALTER TABLE public.payment_events ADD CONSTRAINT chk_payment_event
  CHECK (event IN ('created', 'submitted', 'approved', 'rejected', 'expired', 'closed', 'cancelled', 'balance_received', 'received', 'refunded'));

ALTER TABLE public.notifications ADD COLUMN IF NOT EXISTS email_attempts smallint NOT NULL DEFAULT 0;
