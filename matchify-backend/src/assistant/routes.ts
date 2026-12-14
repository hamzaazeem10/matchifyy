import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { authOf, requireAuth, requireRole } from '../auth/middleware.js';
import { config } from '../config.js';
import { pool, withTransaction, type Queryable } from '../db.js';
import { HttpError, notFound } from '../errors.js';
import { parseId } from '../venues/access.js';
import { CATEGORIES, LEGACY_CATEGORY, PRIORITIES, type Category } from './complaints.js';
import type { Role } from './context.js';
import type { Action, Reply } from './handlers.js';
import { CONFIDENCE_THRESHOLD, INTENT_LABELS, isIntent, SPORTS, type Sport } from './intents.js';
import { isLang, type Lang } from './language.js';
import { ASKS, type Ask } from './live.js';
import { respond, type Classified, type Topic } from './service.js';

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
import { createTicket, notifyLink } from './tickets.js';
import { limiterStore } from '../rateLimitStore.js';

/*
 * Chat assistant API.
 *   Signed in:  GET /assistant/conversation · POST /assistant/messages · DELETE /assistant/conversation
 *               PATCH /assistant/messages/:id/feedback · POST /assistant/handoff · POST /assistant/escalate
 *   Visitors:   POST /assistant/guest/messages (general questions only, nothing stored, stricter limit per IP)
 *   Support:    GET/POST /support/tickets · GET/PATCH /support/tickets/:id (admins see and answer all tickets)
 *   Admin:      GET/PATCH /admin/assistant/questions (label unsure questions to retrain the classifier)
 * The user is always the session's user: ids in a message or a request body are never trusted for access.
 */

const RATE_LIMIT = { messages: 30, minutes: 5 };
const HISTORY_TURNS = 6;

const MESSAGE = z.string().trim().min(1, 'Type a message.').max(500, 'Keep it under 500 characters.');

interface MessageRow {
  message_id: string;
  sender: 'user' | 'assistant';
  body: string;
  route: string | null;
  helpful: boolean | null;
  created_at: Date;
}

function parseReply(body: string): Reply {
  try {
    return JSON.parse(body) as Reply;
  } catch {
    return { text: body };
  }
}

function toMessage(r: MessageRow) {
  const parsed = r.sender === 'assistant' ? parseReply(r.body) : { text: r.body, actions: undefined as Action[] | undefined };
  return {
    id: r.message_id,
    sender: r.sender,
    text: parsed.text,
    ...(parsed.actions?.length ? { actions: parsed.actions } : {}),
    ...(r.route ? { route: r.route } : {}),
    ...(r.helpful !== null ? { helpful: r.helpful } : {}),
    createdAt: r.created_at.toISOString(),
  };
}

/** What the API tells the client about how a message was understood (no prompts, facts or scores of others). */
const classificationOut = (c: Classified) => ({
  intent: c.intent,
  confidence: c.confidence,
  source: c.source,
  entities: c.entities,
  requiresAuth: c.requiresAuth,
  requiresLiveData: c.requiresLiveData,
});

async function firstName(db: Queryable, userId: string) {
  const { rows } = await db.query<{ first_name: string }>('SELECT first_name FROM users WHERE user_id = $1', [userId]);
  return rows[0]?.first_name ?? 'there';
}

interface ConversationRow {
  conversation_id: string;
  language: string;
  last_topic: Topic | null;
}

async function ownConversation(db: Queryable, id: string, userId: string): Promise<ConversationRow> {
  const { rows } = await db.query<ConversationRow>(
    'SELECT conversation_id, language, last_topic FROM assistant_conversations WHERE conversation_id = $1 AND user_id = $2 AND cleared_at IS NULL',
    [id, userId],
  );
  if (!rows[0]) throw notFound('That conversation no longer exists.');
  return rows[0];
}

// ------------------------------------------------------------------ signed-in chat
export const assistantRouter = Router();

// Visitors (no account): general questions only. Mounted before requireAuth below.
const guestLimiter = rateLimit({
  store: limiterStore('guest'),
  windowMs: 10 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skip: () => !config.RATE_LIMIT,
  handler: (_req, res) => {
    res.status(429).json({ message: 'You’re sending messages very quickly. Wait a few minutes, or sign in for a higher limit.' });
  },
});

const guestBody = z.object({
  message: MESSAGE,
  // The visitor's own last few turns, kept in their browser; used only to understand follow-ups.
  history: z
    .array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().max(1000) }))
    .max(HISTORY_TURNS)
    .default([]),
  language: z.string().optional(),
  topic: z
    .object({
      intent: z.string().optional(),
      sport: z.string().optional(),
      groundId: z.string().optional(),
      place: z.string().max(80).optional(),
      ask: z.string().optional(),
      groundIds: z.array(z.string()).max(10).optional(),
      from: z.string().optional(),
      to: z.string().optional(),
      days: z.array(z.string()).max(10).optional(),
    })
    .optional()
    .nullable(),
  preferredLanguage: z.enum(['auto', 'en', 'ur', 'ur-roman']).optional(),
});

assistantRouter.post('/guest/messages', guestLimiter, async (req, res) => {
  const body = guestBody.parse(req.body);
  const topic: Topic | null = body.topic
    ? {
        ...(isIntent(body.topic.intent) ? { intent: body.topic.intent } : {}),
        ...(body.topic.sport && (SPORTS as readonly string[]).includes(body.topic.sport) ? { sport: body.topic.sport as Sport } : {}),
        // Only a reference: the venue is looked up again (and must still be listed) before anything is said about it.
        ...(body.topic.groundId && /^\d{1,19}$/.test(body.topic.groundId) ? { groundId: body.topic.groundId } : {}),
        // A place is used only if it is a real one, and is checked again then (live.ts knownPlace).
        ...(body.topic.place ? { place: body.topic.place } : {}),
        ...(body.topic.ask && (ASKS as readonly string[]).includes(body.topic.ask) ? { ask: body.topic.ask as Ask } : {}),
        ...(body.topic.groundIds ? { groundIds: body.topic.groundIds.filter((id) => /^\d{1,19}$/.test(id)).slice(0, 6) } : {}),
        ...(body.topic.from && ISO_DAY.test(body.topic.from) ? { from: body.topic.from } : {}),
        ...(body.topic.to && ISO_DAY.test(body.topic.to) ? { to: body.topic.to } : {}),
        // Days only (the planner also skips any that have passed); never more than a question offers.
        ...(body.topic.days ? { days: body.topic.days.filter((d) => ISO_DAY.test(d)).slice(0, 4) } : {}),
      }
    : null;
  // The browser sends the history, so its "assistant" turns can't be trusted as what Matchify said: only the visitor's
  // own questions are kept (for follow-ups). Facts always come from fresh lookups.
  const history = body.history.filter((h) => h.role === 'user');
  const out = await respond({ userId: null, name: 'there', role: 'guest', db: pool }, body.message, history, {
    lang: isLang(body.language) ? body.language : null,
    ...(body.preferredLanguage && body.preferredLanguage !== 'auto' ? { preferred: body.preferredLanguage } : {}),
    topic,
    strikes: 0,
  });
  const now = new Date().toISOString();
  res.json({
    messages: [
      { id: `g-${Date.now()}-u`, sender: 'user', text: body.message, createdAt: now },
      { id: `g-${Date.now()}-a`, sender: 'assistant', text: out.reply.text, ...(out.reply.actions?.length ? { actions: out.reply.actions } : {}), route: out.route, createdAt: now },
    ],
    language: out.lang,
    topic: out.topic,
    route: out.route,
    intent: out.classification.intent,
    classification: classificationOut(out.classification),
    ...(out.retrieval ? { retrieval: out.retrieval } : {}),
  });
});

assistantRouter.use(requireAuth);

/** The latest conversation (to reopen the chat where the user left it). */
assistantRouter.get('/conversation', async (req, res) => {
  const me = authOf(req).userId;
  const { rows } = await pool.query<{ conversation_id: string }>(
    `SELECT conversation_id FROM assistant_conversations
      WHERE user_id = $1 AND cleared_at IS NULL AND last_message_at > now() - interval '7 days'
      ORDER BY last_message_at DESC LIMIT 1`,
    [me],
  );
  if (!rows[0]) return void res.json({ conversationId: null, messages: [] });
  const { rows: msgs } = await pool.query<MessageRow>(
    `SELECT message_id, sender, body, route, helpful, created_at FROM assistant_messages WHERE conversation_id = $1 ORDER BY message_id DESC LIMIT 40`,
    [rows[0].conversation_id],
  );
  res.json({ conversationId: rows[0].conversation_id, messages: msgs.reverse().map(toMessage) });
});

/**
 * "Clear conversation": the user's conversations are closed and never shown or sent to the model again. Messages stay
 * stored only so support tickets keep their transcript and so the rate limit can't be reset by clearing.
 */
assistantRouter.delete('/conversation', async (req, res) => {
  const me = authOf(req).userId;
  const { rowCount } = await pool.query('UPDATE assistant_conversations SET cleared_at = now() WHERE user_id = $1 AND cleared_at IS NULL', [me]);
  res.json({ cleared: rowCount ?? 0 });
});

const messageBody = z.object({
  message: MESSAGE,
  conversationId: z.union([z.string(), z.number()]).transform(String).optional().nullable(),
  // The reply language chosen in the app ("auto" or left out: follow the user's own language, as before).
  preferredLanguage: z.enum(['auto', 'en', 'ur', 'ur-roman']).optional(),
});

assistantRouter.post('/messages', async (req, res) => {
  const auth = authOf(req);
  const body = messageBody.parse(req.body);
  const { rows: recent } = await pool.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM assistant_messages m JOIN assistant_conversations c ON c.conversation_id = m.conversation_id
      WHERE c.user_id = $1 AND m.sender = 'user' AND m.created_at > now() - make_interval(mins => $2)`,
    [auth.userId, RATE_LIMIT.minutes],
  );
  if (recent[0]!.n >= RATE_LIMIT.messages) throw new HttpError(429, 'You’re sending messages very quickly. Wait a few minutes and try again.');

  let conversation: ConversationRow | null = body.conversationId ? await ownConversation(pool, parseId(body.conversationId, 'Conversation'), auth.userId) : null;

  // Only this conversation's last turns (never another user's), for follow-up questions.
  const { rows: hist } = conversation
    ? await pool.query<{ sender: 'user' | 'assistant'; body: string; route: string | null; helpful: boolean | null }>(
        `SELECT sender, body, route, helpful FROM (SELECT message_id, sender, body, route, helpful FROM assistant_messages WHERE conversation_id = $1 ORDER BY message_id DESC LIMIT $2) x ORDER BY message_id`,
        [conversation.conversation_id, HISTORY_TURNS],
      )
    : { rows: [] };
  const history = hist.map((h) => ({ role: h.sender, content: h.sender === 'assistant' ? parseReply(h.body).text : h.body }));
  // Misses: unclear answers and thumbs-down among the recent answers.
  const strikes = hist.filter((h) => h.sender === 'assistant' && (h.route === 'clarify' || h.route === 'fallback' || h.helpful === false)).length;

  const out = await respond(
    { userId: auth.userId, name: await firstName(pool, auth.userId), role: auth.role as Role, db: pool },
    body.message,
    history,
    {
      lang: conversation && isLang(conversation.language) ? (conversation.language as Lang) : null,
      topic: conversation?.last_topic ?? null,
      strikes,
      ...(body.preferredLanguage && body.preferredLanguage !== 'auto' ? { preferred: body.preferredLanguage } : {}),
    },
  );

  const saved = await withTransaction(async (db) => {
    if (!conversation) {
      const { rows } = await db.query<ConversationRow>(
        'INSERT INTO assistant_conversations (user_id, language) VALUES ($1, $2) RETURNING conversation_id, language, last_topic',
        [auth.userId, out.lang],
      );
      conversation = rows[0]!;
    }
    const cls = out.classification;
    const { rows: u } = await db.query<MessageRow>(
      `INSERT INTO assistant_messages (conversation_id, sender, body, intent, confidence, route) VALUES ($1, 'user', $2, $3, $4, $5)
       RETURNING message_id, sender, body, route, helpful, created_at`,
      [conversation.conversation_id, body.message, cls.intent, cls.confidence, out.route],
    );
    const { rows: a } = await db.query<MessageRow>(
      `INSERT INTO assistant_messages (conversation_id, sender, body, intent, route) VALUES ($1, 'assistant', $2, $3, $4)
       RETURNING message_id, sender, body, route, helpful, created_at`,
      [conversation.conversation_id, JSON.stringify({ text: out.reply.text, ...(out.reply.actions?.length ? { actions: out.reply.actions } : {}) }), cls.intent, out.route],
    );
    await db.query('UPDATE assistant_conversations SET last_message_at = now(), language = $2, last_topic = $3 WHERE conversation_id = $1', [
      conversation.conversation_id,
      out.lang,
      out.topic ? JSON.stringify(out.topic) : null,
    ]);
    return [u[0]!, a[0]!];
  });
  res.status(201).json({
    conversationId: conversation!.conversation_id,
    messages: saved.map(toMessage),
    intent: out.classification.intent,
    route: out.route,
    language: out.lang,
    classification: classificationOut(out.classification),
    ...(out.retrieval ? { retrieval: out.retrieval } : {}),
  });
});

/** "Was this helpful?" on an answer. Stored on the question too, so helpful pairs can teach the classifier. */
assistantRouter.patch('/messages/:id/feedback', async (req, res) => {
  const me = authOf(req).userId;
  const id = parseId(req.params.id, 'Message');
  const { helpful } = z.object({ helpful: z.boolean() }).parse(req.body);
  const { rows } = await pool.query<{ conversation_id: string }>(
    `SELECT m.conversation_id FROM assistant_messages m JOIN assistant_conversations c ON c.conversation_id = m.conversation_id
      WHERE m.message_id = $1 AND c.user_id = $2 AND m.sender = 'assistant'`,
    [id, me],
  );
  if (!rows[0]) throw notFound('That message no longer exists.');
  await pool.query('UPDATE assistant_messages SET helpful = $2 WHERE message_id = $1', [id, helpful]);
  await pool.query(
    `UPDATE assistant_messages SET helpful = $3 WHERE message_id = (SELECT max(message_id) FROM assistant_messages WHERE conversation_id = $1 AND sender = 'user' AND message_id < $2)`,
    [rows[0].conversation_id, id, helpful],
  );
  res.json({ success: true });
});

const categoryIn = z
  .string()
  .optional()
  .transform((v): Category | null => {
    if (!v) return null;
    if (v in LEGACY_CATEGORY) return LEGACY_CATEGORY[v]!;
    return (CATEGORIES as readonly string[]).includes(v) ? (v as Category) : null;
  });

const handoffBody = z.object({
  conversationId: z.union([z.string(), z.number()]).transform(String),
  category: categoryIn,
  details: z.string().trim().max(1000).optional(),
});

async function lastUserMessages(conversationId: string): Promise<{ messages: string[]; lang: Lang }> {
  const { rows } = await pool.query<{ body: string }>(
    `SELECT body FROM assistant_messages WHERE conversation_id = $1 AND sender = 'user' ORDER BY message_id DESC LIMIT 10`,
    [conversationId],
  );
  const { rows: conv } = await pool.query<{ language: string }>('SELECT language FROM assistant_conversations WHERE conversation_id = $1', [conversationId]);
  return { messages: rows.map((r) => r.body).reverse(), lang: isLang(conv[0]?.language) ? (conv[0]!.language as Lang) : 'en' };
}

/** Raise a support ticket from the chat, with the conversation attached and a priority from what it's about. */
assistantRouter.post('/handoff', async (req, res) => {
  const me = authOf(req).userId;
  const body = handoffBody.extend({ escalate: z.boolean().optional() }).parse(req.body);
  const conversationId = parseId(body.conversationId, 'Conversation');
  await ownConversation(pool, conversationId, me);
  const recent = await lastUserMessages(conversationId);
  const ticket = await createTicket({ userId: me, conversationId, category: body.category, details: body.details, messages: recent.messages, escalate: body.escalate, lang: recent.lang });
  res.status(201).json(ticket);
});

/** "Talk to a person": escalates the conversation's open ticket, or opens one that's waiting for a person. */
assistantRouter.post('/escalate', async (req, res) => {
  const me = authOf(req).userId;
  const body = handoffBody.parse(req.body);
  const conversationId = parseId(body.conversationId, 'Conversation');
  await ownConversation(pool, conversationId, me);
  const recent = await lastUserMessages(conversationId);
  const ticket = await createTicket({ userId: me, conversationId, category: body.category, details: body.details, messages: recent.messages, escalate: true, lang: recent.lang });
  res.status(ticket.updated ? 200 : 201).json(ticket);
});

// ------------------------------------------------------------------ support tickets
export const supportRouter = Router();
supportRouter.use(requireAuth);

interface TicketRow {
  ticket_id: string;
  user_id: string;
  user_name: string;
  user_email: string;
  subject: string;
  description: string;
  category: string;
  status: string;
  priority: string;
  resolution_note: string | null;
  created_at: Date;
  updated_at: Date;
  resolved_at: Date | null;
  escalated_at: Date | null;
  conversation_id: string | null;
  booking_id: string | null;
  assigned_name: string | null;
}

const TICKET_SELECT = `
  SELECT st.ticket_id, st.user_id, concat_ws(' ', u.first_name, u.last_name) AS user_name, u.email AS user_email, st.subject, st.description,
         st.category, st.status, st.priority, st.resolution_note, st.created_at, st.updated_at, st.resolved_at, st.escalated_at,
         st.conversation_id, st.booking_id, nullif(concat_ws(' ', ag.first_name, ag.last_name), '') AS assigned_name
    FROM support_tickets st JOIN users u ON u.user_id = st.user_id LEFT JOIN users ag ON ag.user_id = st.assigned_to`;

function toTicket(r: TicketRow, admin: boolean) {
  return {
    id: r.ticket_id,
    subject: r.subject,
    description: r.description,
    category: r.category,
    status: r.status,
    priority: r.priority,
    escalated: r.escalated_at !== null,
    ...(r.booking_id ? { bookingId: r.booking_id } : {}),
    ...(r.resolution_note ? { resolutionNote: r.resolution_note } : {}),
    createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(),
    ...(r.resolved_at ? { resolvedAt: r.resolved_at.toISOString() } : {}),
    ...(r.escalated_at ? { escalatedAt: r.escalated_at.toISOString() } : {}),
    ...(admin ? { user: { id: r.user_id, name: r.user_name, email: r.user_email }, ...(r.assigned_name ? { assignedTo: r.assigned_name } : {}) } : {}),
  };
}

const PRIORITY_ORDER = `CASE st.priority WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END`;

supportRouter.get('/tickets', async (req, res) => {
  const auth = authOf(req);
  const admin = auth.role === 'admin';
  const q = z.object({ status: z.enum(['open', 'in_progress', 'resolved', 'all']).optional() }).parse(req.query);
  const status = q.status && q.status !== 'all' ? q.status : null;
  const { rows } = await pool.query<TicketRow>(
    `${TICKET_SELECT} WHERE ($1::boolean OR st.user_id = $2) AND ($3::text IS NULL OR st.status = $3)
      ORDER BY (st.status = 'resolved'), ${PRIORITY_ORDER}, (st.escalated_at IS NULL), st.created_at
      LIMIT 200`,
    [admin, auth.userId, status],
  );
  res.json(rows.map((r) => toTicket(r, admin)));
});

/** A ticket from the Support page (outside the chat). */
supportRouter.post('/tickets', async (req, res) => {
  const me = authOf(req).userId;
  const body = z
    .object({
      category: categoryIn,
      subject: z.string().trim().min(5, 'Give the problem a short title (at least 5 characters).').max(120),
      description: z.string().trim().min(10, 'Describe what happened (at least 10 characters).').max(2000),
      bookingId: z.union([z.string(), z.number()]).transform(String).optional().nullable(),
    })
    .parse(req.body);
  const ticket = await createTicket({
    userId: me,
    conversationId: null,
    category: body.category,
    subject: body.subject,
    details: body.description,
    bookingId: body.bookingId ? parseId(body.bookingId, 'Booking') : null,
  });
  res.status(201).json(ticket);
});

supportRouter.get('/tickets/:id', async (req, res) => {
  const auth = authOf(req);
  const admin = auth.role === 'admin';
  const id = parseId(req.params.id, 'Ticket');
  const { rows } = await pool.query<TicketRow>(`${TICKET_SELECT} WHERE st.ticket_id = $1 AND ($2::boolean OR st.user_id = $3)`, [id, admin, auth.userId]);
  if (!rows[0]) throw notFound('That ticket no longer exists.');
  const { rows: msgs } = rows[0].conversation_id
    ? await pool.query<MessageRow>(`SELECT message_id, sender, body, route, helpful, created_at FROM assistant_messages WHERE conversation_id = $1 ORDER BY message_id`, [rows[0].conversation_id])
    : { rows: [] as MessageRow[] };
  res.json({ ...toTicket(rows[0], admin), transcript: msgs.map(toMessage) });
});

supportRouter.patch('/tickets/:id', requireRole('admin'), async (req, res) => {
  const auth = authOf(req);
  const id = parseId(req.params.id, 'Ticket');
  const body = z
    .object({ status: z.enum(['open', 'in_progress', 'resolved']), note: z.string().trim().max(1000).optional(), priority: z.enum(PRIORITIES).optional() })
    .refine((b) => b.status !== 'resolved' || (b.note && b.note.length >= 5), { message: 'Write a short reply for the user (at least 5 characters).', path: ['note'] })
    .parse(req.body);
  const { rows } = await pool.query<TicketRow>(`${TICKET_SELECT} WHERE st.ticket_id = $1`, [id]);
  const tk = rows[0];
  if (!tk) throw notFound('That ticket no longer exists.');
  await withTransaction(async (db) => {
    await db.query(
      `UPDATE support_tickets SET status = $2::text, resolution_note = coalesce($3, resolution_note), assigned_to = $4,
              priority = coalesce($5, priority), resolved_at = CASE WHEN $2::text = 'resolved' THEN now() ELSE NULL END
        WHERE ticket_id = $1`,
      [id, body.status, body.note ?? null, auth.userId, body.priority ?? null],
    );
    if (body.status === 'resolved') {
      await notifyLink(db, tk.user_id, `Support ticket #${id} resolved`, body.note!, '/support');
    } else if (body.status === 'in_progress' && body.note) {
      await notifyLink(db, tk.user_id, `Update on support ticket #${id}`, body.note, '/support');
    }
    // Live agent handoff (proposal: "escalates to live agent ... with full transcript attached"): the support team's
    // reply also appears in the chat the ticket came from, so the user reads it where they asked.
    if (body.note && tk.conversation_id) {
      const text = `Support team (ticket #${id}${body.status === 'resolved' ? ', resolved' : ''}): ${body.note}`;
      const { rowCount } = await db.query(
        `INSERT INTO assistant_messages (conversation_id, sender, body, route)
         SELECT $1, 'assistant', $2, 'handoff' FROM assistant_conversations WHERE conversation_id = $1 AND cleared_at IS NULL`,
        [tk.conversation_id, JSON.stringify({ text, actions: [{ label: 'Open Support', path: '/support' }] })],
      );
      if (rowCount) await db.query('UPDATE assistant_conversations SET last_message_at = now() WHERE conversation_id = $1', [tk.conversation_id]);
    }
  });
  const { rows: after } = await pool.query<TicketRow>(`${TICKET_SELECT} WHERE st.ticket_id = $1`, [id]);
  res.json(toTicket(after[0]!, true));
});

// ------------------------------------------------------------------ admin: questions to label (real data for retraining)
export const assistantAdminRouter = Router();
assistantAdminRouter.use(requireAuth, requireRole('admin'));

assistantAdminRouter.get('/questions', async (_req, res) => {
  const { rows } = await pool.query<{ message_id: string; body: string; intent: string | null; confidence: string | null; route: string | null; created_at: Date }>(
    `SELECT message_id, body, intent, confidence, route, created_at FROM assistant_messages
      WHERE sender = 'user' AND label_intent IS NULL AND (confidence IS NULL OR confidence < $1)
      ORDER BY created_at DESC LIMIT 50`,
    [CONFIDENCE_THRESHOLD],
  );
  res.json({
    intents: Object.entries(INTENT_LABELS).map(([id, label]) => ({ id, label })),
    questions: rows.map((r) => ({ id: r.message_id, text: r.body, guess: r.intent, confidence: r.confidence === null ? null : Number(r.confidence), route: r.route, createdAt: r.created_at.toISOString() })),
  });
});

assistantAdminRouter.patch('/questions/:id', async (req, res) => {
  const id = parseId(req.params.id, 'Question');
  const { intent } = z.object({ intent: z.string().refine((i) => i === 'ignore' || isIntent(i), 'Choose a topic from the list.') }).parse(req.body);
  const { rowCount } = await pool.query(`UPDATE assistant_messages SET label_intent = $2 WHERE message_id = $1 AND sender = 'user'`, [id, intent === 'ignore' ? 'ignore' : intent]);
  if (!rowCount) throw notFound('That question no longer exists.');
  res.json({ success: true });
});
