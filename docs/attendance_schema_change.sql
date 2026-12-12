-- NOTE: now part of matchify-backend/db/migrations/018_google_signin_card_payments_email.sql, so `npm run migrate`
-- applies it. Kept for reference (the tests still load it); running it again is harmless.
-- 6.8 No-show & attendance: additive schema change. NOT applied to the shared database (needs approval).
-- Until it is applied the API falls back to the owner's free-cancellation hours, and policy saving returns 422.
-- Safe to run more than once; removes nothing.
BEGIN;
-- Per-facility cancellation policy set by the owner: {"freeHours": 24, "tiers": [{"hoursBefore": 6, "refundPercent": 50}]}
ALTER TABLE public.grounds  ADD COLUMN IF NOT EXISTS cancellation_policy jsonb;
-- The policy copied onto each booking when it is made, so later edits never change existing bookings.
ALTER TABLE public.bookings ADD COLUMN IF NOT EXISTS cancellation_policy jsonb;
COMMIT;
