-- 010: the AI features (Phase 7).
--
-- bookings              no-show risk from the AI service (probability, when, why) and whether the reminder / owner alert
--                       went out, so each is sent once.
-- notifications.link    where a notification leads (deep link), for AI suggestions that aren't about one booking or match.
-- ai_notification_log   one row per smart notification sent (kind + key), so none is sent twice and the admin page can
--                       count them.
-- ai_events             anonymous counts of how people respond to suggestions (shown, opened, booked), for the
--                       behaviour summary and to measure whether recommendations help.
-- match_invitations     an organizer invites a suggested player to an open match.
-- team_challenges       rematch challenges between rival teams, the chosen time, and the result both captains agree on.
-- assistant_*           the chat assistant's conversations, with the intent and confidence of each question (so real
--                       questions can retrain it) and whether the answer helped; support_tickets links to a conversation.
--
-- Nothing is removed. Safe to run more than once.

BEGIN;

-- ---------------------------------------------------------------- no-show risk on bookings
ALTER TABLE public.bookings
  ADD COLUMN IF NOT EXISTS no_show_risk numeric(4, 3),
  ADD COLUMN IF NOT EXISTS no_show_reasons text[],
  ADD COLUMN IF NOT EXISTS no_show_scored_at timestamptz,
  ADD COLUMN IF NOT EXISTS reminder_sent_at timestamptz,
  ADD COLUMN IF NOT EXISTS owner_alerted_at timestamptz;

-- ---------------------------------------------------------------- deep links on notifications
ALTER TABLE public.notifications ADD COLUMN IF NOT EXISTS link varchar(300);

CREATE TABLE IF NOT EXISTS public.ai_notification_log (
  log_id    bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id   bigint NOT NULL REFERENCES public.users(user_id) ON DELETE CASCADE,
  kind      varchar(40) NOT NULL,
  key       varchar(120) NOT NULL,
  sent_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, kind, key)
);
CREATE INDEX IF NOT EXISTS idx_ai_notification_log_sent ON public.ai_notification_log (sent_at);

-- No user id: only what happened, to which kind of suggestion, and when.
CREATE TABLE IF NOT EXISTS public.ai_events (
  event_id   bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind       varchar(40) NOT NULL,
  action     varchar(20) NOT NULL CHECK (action IN ('shown', 'opened', 'booked', 'sent', 'accepted', 'declined')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ai_events_time ON public.ai_events (created_at);

-- ---------------------------------------------------------------- match invitations
CREATE TABLE IF NOT EXISTS public.match_invitations (
  invitation_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  match_id      bigint NOT NULL REFERENCES public.matches(match_id) ON DELETE CASCADE,
  user_id       bigint NOT NULL REFERENCES public.users(user_id) ON DELETE CASCADE,
  invited_by    bigint REFERENCES public.users(user_id) ON DELETE SET NULL,
  status        varchar(12) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined', 'cancelled', 'expired')),
  match_score   numeric(4, 3),
  created_at    timestamptz NOT NULL DEFAULT now(),
  responded_at  timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_match_invitation_open ON public.match_invitations (match_id, user_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_match_invitations_user ON public.match_invitations (user_id) WHERE status = 'pending';

-- ---------------------------------------------------------------- rematch challenges
CREATE TABLE IF NOT EXISTS public.team_challenges (
  challenge_id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  challenger_team_id  bigint NOT NULL REFERENCES public.teams(team_id) ON DELETE CASCADE,
  challenged_team_id  bigint NOT NULL REFERENCES public.teams(team_id) ON DELETE CASCADE,
  proposed_by         bigint REFERENCES public.users(user_id) ON DELETE SET NULL,
  message             varchar(300),
  proposed_slot_ids   bigint[] NOT NULL CHECK (cardinality(proposed_slot_ids) BETWEEN 1 AND 3),
  chosen_slot_id      bigint REFERENCES public.slots(slot_id) ON DELETE SET NULL,
  status              varchar(12) NOT NULL DEFAULT 'pending'
                        CHECK (status IN ('pending', 'accepted', 'declined', 'cancelled', 'expired', 'played')),
  challenger_score    smallint CHECK (challenger_score BETWEEN 0 AND 99),
  challenged_score    smallint CHECK (challenged_score BETWEEN 0 AND 99),
  result_by_team_id   bigint REFERENCES public.teams(team_id) ON DELETE SET NULL,
  result_confirmed_at timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  responded_at        timestamptz,
  CHECK (challenger_team_id <> challenged_team_id)
);
-- One open challenge between two teams at a time, whichever side sent it.
CREATE UNIQUE INDEX IF NOT EXISTS uq_team_challenge_open
  ON public.team_challenges (least(challenger_team_id, challenged_team_id), greatest(challenger_team_id, challenged_team_id))
  WHERE status IN ('pending', 'accepted');

-- ---------------------------------------------------------------- chat assistant
CREATE TABLE IF NOT EXISTS public.assistant_conversations (
  conversation_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id         bigint NOT NULL REFERENCES public.users(user_id) ON DELETE CASCADE,
  language        varchar(10) NOT NULL DEFAULT 'en',
  started_at      timestamptz NOT NULL DEFAULT now(),
  last_message_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_assistant_conversations_user ON public.assistant_conversations (user_id, last_message_at DESC);

CREATE TABLE IF NOT EXISTS public.assistant_messages (
  message_id      bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conversation_id bigint NOT NULL REFERENCES public.assistant_conversations(conversation_id) ON DELETE CASCADE,
  sender          varchar(10) NOT NULL CHECK (sender IN ('user', 'assistant')),
  body            text NOT NULL,
  intent          varchar(40),
  confidence      numeric(4, 3),
  route           varchar(12) CHECK (route IN ('script', 'llm', 'clarify', 'fallback', 'handoff')),
  helpful         boolean,
  label_intent    varchar(40),
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_assistant_messages_conversation ON public.assistant_messages (conversation_id, message_id);
CREATE INDEX IF NOT EXISTS idx_assistant_messages_review ON public.assistant_messages (created_at) WHERE sender = 'user' AND label_intent IS NULL;

ALTER TABLE public.support_tickets ADD COLUMN IF NOT EXISTS conversation_id bigint REFERENCES public.assistant_conversations(conversation_id) ON DELETE SET NULL;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ai_notification_log', 'ai_events', 'match_invitations', 'team_challenges', 'assistant_conversations', 'assistant_messages'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN EXECUTE format('REVOKE ALL ON public.%I FROM anon', t); END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN EXECUTE format('REVOKE ALL ON public.%I FROM authenticated', t); END IF;
  END LOOP;
END $$;

COMMIT;
