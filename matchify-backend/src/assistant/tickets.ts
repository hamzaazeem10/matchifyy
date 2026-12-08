import { withTransaction, type Queryable } from '../db.js';
import { conflict } from '../errors.js';
import { maxPriority, triage, type Category, type Priority } from './complaints.js';
import { t } from './handlers.js';
import type { Lang } from './language.js';

/*
 * Support tickets. A ticket is only reported to the user after the database has stored it. One open ticket per chat
 * conversation; outside the chat, the same complaint (same category and subject) isn't filed twice within a day.
 * Escalation marks a ticket as waiting for a person (escalated_at) and moves it up the support queue; admins are
 * notified either way. There is no live chat: a person replies to the ticket in the user's notifications.
 */

export interface NewTicket {
  userId: string;
  conversationId: string | null;
  /** What the user chose, if anything; the words decide when they point to safety or security. */
  category?: Category | null;
  details?: string;
  /** A title the user typed (the Support page form); otherwise taken from the details or last message. */
  subject?: string;
  /** The user's recent messages, used for the subject and triage when no details were typed. */
  messages?: string[];
  bookingId?: string | null;
  escalate?: boolean;
  lang?: Lang;
}

export interface TicketResult {
  id: string;
  category: Category;
  priority: Priority;
  escalated: boolean;
  /** True when an existing open ticket was escalated instead of creating a new one. */
  updated: boolean;
  reason: string;
}

/** A notification that opens a page. */
export async function notifyLink(db: Queryable, userId: string, title: string, message: string, link: string): Promise<void> {
  // Two statements: an UPDATE can't see a row inserted by a function called inside that same UPDATE.
  const { rows } = await db.query<{ notification_id: string }>(`SELECT notification_id FROM create_notification($1, 'system', $2, $3)`, [userId, title, message]);
  if (rows[0]) await db.query('UPDATE notifications SET link = $2 WHERE notification_id = $1', [rows[0].notification_id, link]);
}

async function notifyAdmins(db: Queryable, title: string, message: string): Promise<void> {
  const { rows: admins } = await db.query<{ user_id: string }>(
    `SELECT DISTINCT ur.user_id FROM user_roles ur JOIN roles r ON r.role_id = ur.role_id JOIN users u ON u.user_id = ur.user_id
      WHERE lower(r.role_name) IN ('admin', 'administrator') AND u.is_active`,
  );
  for (const a of admins) await notifyLink(db, a.user_id, title, message, '/support');
}

const confirmation = (lang: Lang, id: string, priority: Priority, escalated: boolean) =>
  escalated
    ? t({ lang }, `Ticket #${id} is waiting for a person on our support team (${priority} priority). They’ll reply in your notifications and on the Support page.`, `Ticket #${id} support team ke ek insaan ke paas hai (${priority} priority). Jawab notifications aur Support page par aayega.`, `ٹکٹ #${id} سپورٹ ٹیم کے نمائندے کے پاس ہے (${priority} ترجیح)۔ جواب اطلاعات اور Support صفحے پر آئے گا۔`)
    : t({ lang }, `Ticket #${id} is with our support team (${priority} priority). We’ll reply in your notifications.`, `Ticket #${id} support team ke paas hai (${priority} priority). Jawab notifications mein aayega.`, `ٹکٹ #${id} سپورٹ ٹیم کے پاس ہے (${priority} ترجیح)۔ جواب اطلاعات میں آئے گا۔`);

export async function createTicket(input: NewTicket): Promise<TicketResult> {
  const lang = input.lang ?? 'en';
  const words = [input.subject ?? '', input.details ?? '', ...(input.messages ?? [])].join(' ');
  const tri = triage(words, input.category ?? null);
  // Critical problems and safety always go to a person.
  const escalate = Boolean(input.escalate) || tri.priority === 'critical' || tri.category === 'safety';
  const subject = (input.subject?.trim() || input.details?.trim() || input.messages?.at(-1) || 'Help needed').replace(/\s+/g, ' ').slice(0, 120);

  return withTransaction(async (db) => {
    if (input.conversationId) {
      // Lock the conversation so two clicks can't both create a ticket.
      await db.query('SELECT 1 FROM assistant_conversations WHERE conversation_id = $1 FOR UPDATE', [input.conversationId]);
      const { rows: open } = await db.query<{ ticket_id: string; priority: Priority; category: Category; escalated_at: Date | null }>(
        `SELECT ticket_id, priority, category, escalated_at FROM support_tickets WHERE conversation_id = $1 AND status IN ('open', 'in_progress') ORDER BY ticket_id DESC LIMIT 1`,
        [input.conversationId],
      );
      const existing = open[0];
      if (existing) {
        if (!input.escalate || existing.escalated_at) throw conflict(`Ticket #${existing.ticket_id} for this conversation is already with our team.`);
        // "Talk to a person" on a conversation that already has a ticket: escalate that ticket.
        const priority = maxPriority(existing.priority, tri.priority === 'low' ? 'medium' : tri.priority);
        await db.query('UPDATE support_tickets SET escalated_at = now(), priority = $2 WHERE ticket_id = $1', [existing.ticket_id, priority]);
        await db.query(`INSERT INTO assistant_messages (conversation_id, sender, body, route) VALUES ($1, 'assistant', $2, 'handoff')`, [input.conversationId, JSON.stringify({ text: confirmation(lang, existing.ticket_id, priority, true) })]);
        await notifyAdmins(db, `Ticket #${existing.ticket_id} needs a person (${priority})`, subject);
        return { id: existing.ticket_id, category: existing.category, priority, escalated: true, updated: true, reason: tri.reason };
      }
    } else {
      const { rows: dup } = await db.query<{ ticket_id: string }>(
        `SELECT ticket_id FROM support_tickets WHERE user_id = $1 AND category = $2 AND lower(subject) = lower($3)
            AND status IN ('open', 'in_progress') AND created_at > now() - interval '1 day' LIMIT 1`,
        [input.userId, tri.category, subject],
      );
      if (dup[0]) throw conflict(`You already sent this: ticket #${dup[0].ticket_id} is with our team.`);
    }

    // A booking is only attached if it's the user's own.
    let bookingId: string | null = null;
    if (input.bookingId) {
      const { rows } = await db.query<{ booking_id: string }>('SELECT booking_id FROM bookings WHERE booking_id = $1 AND user_id = $2', [input.bookingId, input.userId]);
      bookingId = rows[0]?.booking_id ?? null;
    }
    const description = input.details?.trim() || (input.conversationId ? 'Raised from the chat assistant. See the attached conversation.' : 'No details given.');
    const { rows } = await db.query<{ ticket_id: string }>(
      `INSERT INTO support_tickets (user_id, subject, description, category, priority, status, conversation_id, booking_id, escalated_at)
       VALUES ($1, $2, $3, $4, $5, 'open', $6, $7, CASE WHEN $8::boolean THEN now() END) RETURNING ticket_id`,
      [input.userId, subject, description, tri.category, tri.priority, input.conversationId, bookingId, escalate],
    );
    const id = rows[0]!.ticket_id;
    if (input.conversationId) {
      await db.query(`INSERT INTO assistant_messages (conversation_id, sender, body, route) VALUES ($1, 'assistant', $2, 'handoff')`, [input.conversationId, JSON.stringify({ text: confirmation(lang, id, tri.priority, escalate) })]);
    }
    await notifyAdmins(db, `New ${tri.priority}-priority support ticket`, `#${id}: ${subject}`);
    return { id, category: tri.category, priority: tri.priority, escalated: escalate, updated: false, reason: tri.reason };
  });
}
