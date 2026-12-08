-- Chat assistant, part 2: follow-up questions, clearing a conversation, and human escalation. Additive only: no table,
-- column or row is removed, and every statement can run again.
--
-- assistant_conversations + last_topic  what the conversation is about (intent, sport), so "how many players?" after
--                                         "what is futsal?" is understood
--                         + cleared_at  set when the user clears the chat; a cleared conversation is never shown or
--                                         used again (kept only while a support ticket still refers to it)
-- support_tickets         + escalated_at  when the ticket was handed to a person (awaiting human support)
--                           priority may now also be 'critical'; categories: booking, payment, account, owner, player,
--                           technical, safety, other (older rows keep general/complaint)

ALTER TABLE public.assistant_conversations ADD COLUMN IF NOT EXISTS last_topic jsonb;
ALTER TABLE public.assistant_conversations ADD COLUMN IF NOT EXISTS cleared_at timestamptz;

ALTER TABLE public.support_tickets ADD COLUMN IF NOT EXISTS escalated_at timestamptz;

-- "Is there already an open ticket for this conversation?" (checked before every new one).
CREATE INDEX IF NOT EXISTS idx_support_tickets_open_conversation
  ON public.support_tickets (conversation_id) WHERE status IN ('open', 'in_progress');
