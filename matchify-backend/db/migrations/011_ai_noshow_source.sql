-- Phase 7: remember whether a stored no-show score came from the model or the rule-based estimate (used while the AI
-- service is unavailable), so owners see which one they're looking at and estimates are replaced once the model is back.
ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS no_show_source varchar(10) CHECK (no_show_source IN ('model', 'estimate'));
