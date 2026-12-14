import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { LifeBuoy, Lock, MessageCircle, Send, ThumbsDown, ThumbsUp, Trash2, X } from 'lucide-react';
import { Select } from '@/components/ui/Select';
import { Textarea } from '@/components/ui/Textarea';
import { useAuth } from '@/hooks/useAuth';
import { aiService } from '@/services/aiService';
import { ASSISTANT_LANGUAGE_OPTIONS, OPEN_ASSISTANT_EVENT, getAssistantLanguage, setAssistantLanguage, type AssistantLanguagePref } from '@/services/assistantPrefs';
import { ApiRequestError } from '@/services/api';
import { guestChatStore } from '@/services/assistantGuestStore';
import type { GuestChat } from '@/services/assistantGuestStore';
import type { AssistantAction, AssistantLanguage, AssistantMessage, HandoffCategory } from '@/types';
import { routeAccess } from '@/utils/routeAccess';

const WELCOME = 'Hi! I’m Matchify AI Assistant. I can help you with sports, ground bookings, payments, Matchify features, and general questions. How can I help you today?';

const STARTERS: Record<'player' | 'owner' | 'admin' | 'guest', string[]> = {
  player: ['How do I book a ground?', 'Explain Matchify’s AI features.', 'Tell me about futsal rules.', 'What is my reliability score?', 'I need help with a booking.'],
  owner: ['Show my bookings', 'How is my facility doing this month?', 'How do I set peak pricing?', 'How do I add front-desk staff?', 'How do payouts work?'],
  admin: ['Explain Matchify’s AI features.', 'Talk to support'],
  guest: ['What is Matchify?', 'How do I book a ground?', 'Explain Matchify’s AI features.', 'Tell me about futsal rules.'],
};

const CATEGORIES: { value: HandoffCategory; label: string }[] = [
  { value: 'booking', label: 'A booking' },
  { value: 'payment', label: 'A payment or refund' },
  { value: 'owner', label: 'A facility or its owner' },
  { value: 'player', label: 'Another player' },
  { value: 'account', label: 'My account' },
  { value: 'technical', label: 'Something isn’t working' },
  { value: 'safety', label: 'Safety (someone could get hurt)' },
  { value: 'other', label: 'Something else' },
];

const UNAVAILABLE = 'The assistant isn’t available right now. Please try again in a moment.';

/**
 * What to tell the user when a request fails. The backend's own messages for things the user can act on (a message
 * that's too long, sending too fast, signing in) are shown; anything else (network down, server error, an answer the
 * page can't read) gets a plain sentence, never a status code, stack trace or browser error text.
 */
function chatError(err: unknown, fallback = UNAVAILABLE): string {
  if (err instanceof ApiRequestError && err.statusCode !== undefined && err.statusCode < 500 && err.message && !/^Request failed with status/.test(err.message)) return err.message;
  return fallback;
}

/** The messages of a reply, or an error if the answer isn't what the API promises (nothing half-read is shown). */
function replyMessages(reply: unknown): AssistantMessage[] {
  const list = (reply as { messages?: unknown } | null | undefined)?.messages;
  const ok =
    Array.isArray(list) &&
    list.length > 0 &&
    list.every((m: Partial<AssistantMessage> | null) => m && (typeof m.id === 'string' || typeof m.id === 'number') && (m.sender === 'user' || m.sender === 'assistant') && typeof m.text === 'string');
  if (!ok) throw new Error('Unreadable assistant reply');
  return (list as AssistantMessage[]).map((m) => ({ ...m, id: String(m.id) }));
}

/** Signed in: message ids come from the database, so one already on the list is the same message (never shown twice). */
function withNew(list: AssistantMessage[], add: AssistantMessage[]): AssistantMessage[] {
  const seen = new Set(list.map((m) => m.id));
  return [...list, ...add.filter((m) => !seen.has(m.id))];
}

/**
 * A visitor's message ids are made up per request (and restart after a reload in demo mode), so they can repeat a
 * stored one. The message is still new: it gets an id of its own instead of being dropped or clashing.
 */
function appendGuest(list: AssistantMessage[], add: AssistantMessage[]): AssistantMessage[] {
  const seen = new Set(list.map((m) => m.id));
  return [
    ...list,
    ...add.map((m) => {
      let id = m.id;
      for (let n = 2; seen.has(id); n++) id = `${m.id}~${n}`;
      seen.add(id);
      return id === m.id ? m : { ...m, id };
    }),
  ];
}

const ARABIC_SCRIPT = /[؀-ۿݐ-ݿﭐ-﷿ﹰ-﻿]/g;
const LATIN = /[A-Za-z]/g;

/**
 * Text direction for a message. An answer in Urdu is right to left even when it starts with a venue name or "Matchify"
 * (the browser's dir="auto" would go by that first word and lay the whole answer out left to right). Without a known
 * language (your own messages, earlier messages loaded from the server) the letters decide: an Urdu answer often has
 * more Latin letters than Urdu ones (venue names, sports, "PKR"), so a fair share of Urdu letters is enough. English
 * and Roman Urdu have none, or only a stray name.
 */
function textDirection(text: string, language?: AssistantLanguage | null): 'rtl' | 'ltr' {
  if (language === 'ur') return 'rtl';
  if (language === 'en' || language === 'ur-roman') return 'ltr';
  const arabic = text.match(ARABIC_SCRIPT)?.length ?? 0;
  const latin = text.match(LATIN)?.length ?? 0;
  return arabic > 0 && arabic >= (arabic + latin) * 0.3 ? 'rtl' : 'ltr';
}

/** The API's limit on one message (the box stops there; a counter shows near it). */
const MAX_MESSAGE = 500;

/** Every button in the chat: at least 44px to tap, with a visible keyboard focus ring. */
const TAP = 'min-h-11 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:cursor-not-allowed disabled:opacity-60';
const ICON_BASE = `inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg hover:bg-surface-raised ${TAP}`;
const ICON_BUTTON = `${ICON_BASE} text-text-muted hover:text-text`;

/**
 * How far the on-screen keyboard reaches into the page, and how tall the visible part is. Phones that lay the keyboard
 * over the page instead of shrinking it (Android Chrome by default, iOS Safari) would otherwise hide the bottom of a
 * panel fixed to the bottom of the screen: the message box and the Send button. Uses the VisualViewport API where the
 * browser has it; elsewhere (and with no keyboard open) nothing changes.
 */
function useKeyboardInset(active: boolean): { bottom: number; height: number } | null {
  const [inset, setInset] = useState<{ bottom: number; height: number } | null>(null);
  useEffect(() => {
    const vv = typeof window !== 'undefined' ? window.visualViewport : null;
    if (!active || !vv) return;
    const update = () => {
      const bottom = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
      setInset(bottom > 0 ? { bottom, height: Math.round(vv.height) } : null);
    };
    // The keyboard opens after the panel does (when the message box gets focus), and that fires 'resize'.
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    return () => {
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
      setInset(null);
    };
  }, [active]);
  return inset;
}

/** A run of Latin letters and digits: "8:00 PM–9:00 PM: Futsal A", "PKR 2,500", "12 Dec 2026", "Kickoff Arena". */
const LTR_RUN = /[A-Za-z0-9](?:[A-Za-z0-9 .,:/'’&+\-–]*[A-Za-z0-9])?/g;

/**
 * Text laid out in its direction. In a right-to-left message each Latin/number run is kept together, left to right, in
 * its own isolate: without that the bidi algorithm splits "• 8:00 PM–9:00 PM: Futsal A, PKR 2,500" so that "8:00"
 * ends up beside "PKR" (reading as a price) and "12 Dec 2026" shows as "Dec 2026 12". Only the layout changes: the
 * words, their order and what a screen reader or copy-paste gets are exactly the message.
 */
function BidiText({ text, dir }: { text: string; dir: 'rtl' | 'ltr' }) {
  if (dir !== 'rtl') return <>{text}</>;
  const parts: (string | { run: string })[] = [];
  let at = 0;
  for (const m of text.matchAll(LTR_RUN)) {
    if (m.index > at) parts.push(text.slice(at, m.index));
    parts.push({ run: m[0] });
    at = m.index + m[0].length;
  }
  if (at < text.length) parts.push(text.slice(at));
  return (
    <>
      {parts.map((p, i) =>
        typeof p === 'string' ? (
          p
        ) : (
          <bdi key={i} dir="ltr">
            {p.run}
          </bdi>
        ),
      )}
    </>
  );
}

interface HandoffForm {
  category: HandoffCategory;
  details: string;
  escalate: boolean;
}

/**
 * The Matchify assistant. Signed-in users get answers from their own account data (bookings, payments, invitations)
 * in English, Urdu or Roman Urdu, and can pass a problem to the support team with the conversation attached. Visitors
 * get general answers (Matchify, sports, how things work) and are asked to sign in for anything about an account.
 */
export function ChatWidget() {
  const { user } = useAuth();
  // Signing in or out starts over with that person's own chat.
  return <ChatPanel key={user?.id ?? 'guest'} />;
}

function ChatPanel() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const guest = !user;
  const [open, setOpen] = useState(false);
  // A visitor's chat is already in this tab's storage; a signed-in user's is loaded from the server when opened.
  const [initialGuest] = useState(() => (guest ? guestChatStore.load() : null));
  const [loaded, setLoaded] = useState(guest);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AssistantMessage[]>(initialGuest?.messages ?? []);
  const [guestState, setGuestState] = useState<Pick<GuestChat, 'language' | 'topic'>>({ language: initialGuest?.language ?? null, topic: initialGuest?.topic ?? null });
  // One question at a time: set before the first await, so a double press, Enter twice or a button pressed while an
  // answer is on its way never sends the message twice (state alone updates too late for that).
  const inFlight = useRef(false);
  // Signing in or out while an answer is on its way replaces this panel; the late answer must not be saved then.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [handoff, setHandoff] = useState<HandoffForm | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const launcherRef = useRef<HTMLButtonElement>(null);
  const keyboard = useKeyboardInset(open);
  const [replyLanguage, setReplyLanguage] = useState<AssistantLanguagePref>(() => getAssistantLanguage());

  // Help prompts on other pages (booking, payments) open the chat with a question ready to send.
  useEffect(() => {
    const onOpen = (e: Event) => {
      const prompt = (e as CustomEvent<{ prompt?: string }>).detail?.prompt;
      setOpen(true);
      if (prompt) setText((current) => current || prompt);
    };
    window.addEventListener(OPEN_ASSISTANT_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_ASSISTANT_EVENT, onOpen);
  }, []);

  // Reopening the chat picks up replies the support team added since (they're written into this conversation).
  const wasOpen = useRef(false);
  useEffect(() => {
    const reopened = open && !wasOpen.current;
    wasOpen.current = open;
    if (!reopened || guest || !loaded || inFlight.current) return;
    let active = true;
    aiService
      .conversation()
      .then((c) => {
        if (!active || inFlight.current || !c.conversationId) return;
        setConversationId(c.conversationId);
        setMessages((current) => (c.messages.length > current.length ? c.messages : current));
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [open, guest, loaded]);

  useEffect(() => {
    if (!open || loaded || guest) return;
    let active = true;
    aiService
      .conversation()
      .then((c) => {
        if (!active) return;
        setConversationId(c.conversationId);
        setMessages(c.messages);
        setLoaded(true);
      })
      .catch(() => {
        if (!active) return;
        setError('Couldn’t load your earlier messages.');
        setLoaded(true);
      });
    return () => {
      active = false;
    };
  }, [open, loaded, guest]);

  const returnFocus = useRef(false);
  useEffect(() => {
    if (open) inputRef.current?.focus();
    else if (returnFocus.current) {
      launcherRef.current?.focus();
      returnFocus.current = false;
    }
  }, [open]);

  useEffect(() => {
    listRef.current?.scrollTo?.({ top: listRef.current.scrollHeight });
  }, [messages, handoff, sending, error]);

  const audience = !user ? 'guest' : user.role === 'admin' ? 'admin' : user.role === 'ground_owner' || user.role === 'facility_staff' ? 'owner' : 'player';
  const firstName = user?.full_name.split(' ')[0];

  function close() {
    setOpen(false);
    returnFocus.current = true; // the launcher button comes back after this render
  }

  /**
   * Sends one message. From the message box (`typed`), the box empties and, if sending fails, gets the text back to
   * retry. From a button, whatever the user is typing in the box stays untouched either way, and the button can simply
   * be pressed again.
   */
  async function send(message: string, typed = false) {
    const body = message.trim();
    if (!body || inFlight.current) return;
    inFlight.current = true;
    setSending(true);
    setError(null);
    setConfirmClear(false);
    if (typed) setText('');
    try {
      if (guest) {
        const history = messages.filter((m) => m.sender === 'user' || m.sender === 'assistant').slice(-6).map((m) => ({ role: m.sender, content: m.text }));
        const reply = await aiService.askAsGuest(body, history, guestState.language, guestState.topic);
        const language = reply.language ?? guestState.language ?? undefined;
        const added = replyMessages(reply).map((m) => (m.sender === 'assistant' && language ? { ...m, language } : m));
        if (!mounted.current) return;
        const next = appendGuest(messages, added);
        // The topic goes back to the server unchanged with the next question; the server checks it again.
        const topic = reply.topic ?? null;
        setMessages(next);
        setGuestState({ language: language ?? null, topic });
        guestChatStore.save({ messages: next, language: language ?? null, topic });
      } else {
        const reply = await aiService.ask(body, conversationId);
        const added = replyMessages(reply).map((m) => (m.sender === 'assistant' && reply.language ? { ...m, language: reply.language } : m));
        if (!mounted.current) return;
        setConversationId(reply.conversationId);
        setMessages((m) => withNew(m, added));
      }
    } catch (err) {
      if (!mounted.current) return;
      if (typed) setText(body);
      setError(chatError(err));
    } finally {
      inFlight.current = false;
      if (mounted.current) setSending(false);
    }
  }

  function onAction(a: AssistantAction) {
    if (a.path) {
      const access = routeAccess(a.path, user?.role ?? null);
      if (access === 'no-access') return; // not shown; never followed
      // A visitor signs in first, then lands on the page (with its date or sort) the button pointed at.
      if (access === 'sign-in') navigate('/login', { state: { from: a.path } });
      else navigate(a.path);
      close();
    } else if (a.say) void send(a.say);
    else if (a.handoff) {
      if (guest) {
        navigate('/login');
        close();
        return;
      }
      setHandoff({ category: a.handoff.category, details: a.handoff.details ?? '', escalate: Boolean(a.handoff.escalate) });
    }
  }

  async function submitHandoff(e: FormEvent) {
    e.preventDefault();
    if (!handoff) return;
    setSending(true);
    setError(null);
    try {
      let id = conversationId;
      if (!id) {
        // A ticket needs a conversation to attach: start one with what they wrote.
        const reply = await aiService.ask(handoff.details || 'I need help from the support team.', null);
        id = reply.conversationId;
        setConversationId(id);
        setMessages((m) => [...m, ...reply.messages]);
      }
      if (handoff.escalate) await aiService.escalate(id, handoff.category, handoff.details);
      else await aiService.handoff(id, handoff.category, handoff.details);
      setHandoff(null);
      // The backend adds its confirmation (ticket number and priority) to the conversation once the ticket is stored.
      const c = await aiService.conversation();
      if (c.conversationId === id) setMessages(c.messages);
    } catch (err) {
      setError(chatError(err, 'Couldn’t reach the support team. Please try again.'));
    } finally {
      setSending(false);
    }
  }

  async function clearConversation() {
    setError(null);
    setConfirmClear(false);
    setHandoff(null);
    if (guest) {
      guestChatStore.clear();
      setMessages([]);
      setGuestState({ language: null, topic: null });
      inputRef.current?.focus();
      return;
    }
    setSending(true);
    try {
      await aiService.clearConversation();
      setMessages([]);
      setConversationId(null);
      inputRef.current?.focus();
    } catch (err) {
      setError(chatError(err, 'Couldn’t clear the conversation. Please try again.'));
    } finally {
      setSending(false);
    }
  }

  async function rate(m: AssistantMessage, helpful: boolean) {
    setMessages((list) => list.map((x) => (x.id === m.id ? { ...x, helpful } : x)));
    await aiService.feedback(m.id, helpful).catch(() => undefined);
  }

  return (
    <>
      {!open && (
        <button
          ref={launcherRef}
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Open the Matchify assistant"
          className="fixed bottom-5 right-5 z-40 flex h-12 w-12 items-center justify-center rounded-full bg-brand text-on-brand shadow-lg hover:bg-brand-dim focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
        >
          <MessageCircle size={22} aria-hidden="true" />
        </button>
      )}
      {open && (
        <div
          role="dialog"
          aria-label="Matchify assistant"
          onKeyDown={(e) => e.key === 'Escape' && close()}
          data-keyboard-inset={keyboard?.bottom ?? 0}
          // Above the on-screen keyboard while it is open (see useKeyboardInset); the classes place it otherwise.
          style={keyboard ? { bottom: `calc(0.75rem + ${keyboard.bottom}px)`, maxHeight: `min(38rem, calc(${keyboard.height}px - 1.5rem))` } : undefined}
          className="fixed inset-x-3 bottom-3 z-50 flex max-h-[min(38rem,calc(100vh-1.5rem))] supports-[height:100dvh]:max-h-[min(38rem,calc(100dvh-1.5rem))] flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-2xl sm:inset-x-auto sm:right-5 sm:bottom-5 sm:w-96"
        >
          <div className="flex items-center justify-between gap-1 border-b border-border py-1.5 ps-4 pe-1.5">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-text">Matchify AI Assistant</h2>
              <p className="text-xs text-text-muted">{guest ? 'English, اردو or Roman Urdu · sign in for your bookings' : 'English, اردو or Roman Urdu · answers from your account'}</p>
              <label className="mt-0.5 flex items-center gap-1.5 text-xs text-text-muted">
                Reply in
                <select
                  value={replyLanguage}
                  onChange={(e) => {
                    const next = e.target.value as AssistantLanguagePref;
                    setReplyLanguage(next);
                    setAssistantLanguage(next);
                  }}
                  className="h-7 rounded-md border border-border bg-surface-raised px-1.5 text-xs text-text focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40"
                >
                  {ASSISTANT_LANGUAGE_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="flex shrink-0 items-center">
              {messages.length > 0 && (
                <button
                  type="button"
                  onClick={() => setConfirmClear((v) => !v)}
                  disabled={sending}
                  className={ICON_BUTTON}
                  aria-label="Clear conversation"
                  aria-expanded={confirmClear}
                  title="Clear conversation"
                >
                  <Trash2 size={18} aria-hidden="true" />
                </button>
              )}
              {!guest && (
                <Link to="/support" onClick={close} className={ICON_BUTTON} aria-label="Your support tickets" title="Your support tickets">
                  <LifeBuoy size={18} aria-hidden="true" />
                </Link>
              )}
              <button type="button" onClick={close} className={ICON_BUTTON} aria-label="Close the assistant">
                <X size={18} aria-hidden="true" />
              </button>
            </div>
          </div>

          {confirmClear && (
            <div role="group" aria-label="Clear conversation?" className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface-raised px-4 py-2 text-xs text-text">
              <span>{guest ? 'Clear this conversation?' : 'Clear this conversation? Open support tickets keep their copy.'}</span>
              <span className="flex gap-2">
                <button type="button" onClick={() => setConfirmClear(false)} className={`rounded-full px-4 text-sm font-medium text-text-muted hover:bg-surface hover:text-text ${TAP}`}>
                  Keep
                </button>
                <button type="button" onClick={() => void clearConversation()} className={`rounded-full bg-brand px-4 text-sm font-semibold text-on-brand hover:bg-brand-dim ${TAP}`}>
                  Clear
                </button>
              </span>
            </div>
          )}

          <div ref={listRef} className="flex-1 overflow-y-auto px-4 py-3" aria-live="polite">
            {!loaded ? (
              <p className="text-sm text-text-faint">Loading…</p>
            ) : messages.length === 0 ? (
              <div>
                <p className="text-sm text-text">{firstName ? WELCOME.replace('Hi!', `Hi ${firstName}!`) : WELCOME}</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {STARTERS[audience].map((s) => (
                    <button key={s} type="button" onClick={() => void send(s)} disabled={sending} className={`max-w-full rounded-2xl border border-border px-3.5 py-2 text-start text-sm leading-snug text-text-muted hover:border-brand/40 hover:text-brand ${TAP}`}>
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <ul className="flex flex-col gap-3">
                {messages.map((m) => {
                  const dir = textDirection(m.text, m.sender === 'assistant' ? m.language : null);
                  return (
                    <li key={m.id} className={m.sender === 'user' ? 'flex justify-end' : 'flex flex-col items-start'}>
                      <p
                        dir={dir}
                        className={[
                          'max-w-[85%] whitespace-pre-line break-words [overflow-wrap:anywhere] rounded-2xl px-3 py-2 text-sm',
                          m.sender === 'user' ? 'bg-brand text-on-brand' : m.route === 'handoff' ? 'border border-brand/30 bg-brand-soft text-text' : 'border border-border bg-surface-raised text-text',
                        ].join(' ')}
                      >
                        <span className="sr-only">{m.sender === 'user' ? 'You: ' : 'Assistant: '}</span>
                        <BidiText text={m.text} dir={dir} />
                      </p>
                      {m.sender === 'assistant' && m.actions && m.actions.length > 0 && (
                        <div className="mt-2 flex max-w-full flex-wrap gap-2">
                          {m.actions.map((a, i) => {
                            // A link this person can't open isn't offered; a visitor's link says it needs an account.
                            const access = a.path ? routeAccess(a.path, user?.role ?? null) : 'open';
                            if (access === 'no-access') return null;
                            const labelDir = textDirection(a.label);
                            return (
                              <button
                                key={`${i}-${a.label}`}
                                type="button"
                                dir={labelDir}
                                onClick={() => onAction(a)}
                                disabled={sending}
                                aria-label={access === 'sign-in' ? `${a.label} (sign in to open)` : undefined}
                                title={access === 'sign-in' ? 'Sign in to open' : undefined}
                                className={`inline-flex max-w-full items-center gap-1.5 break-words [overflow-wrap:anywhere] rounded-2xl border border-brand/30 bg-brand-soft px-3.5 py-2 text-start text-sm leading-snug text-brand hover:border-brand/60 ${TAP}`}
                              >
                                {access === 'sign-in' && <Lock size={13} aria-hidden="true" className="shrink-0" />}
                                <span className="min-w-0">
                                  <BidiText text={a.label} dir={labelDir} />
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                      {!guest && m.sender === 'assistant' && (m.route === 'script' || m.route === 'llm') && (
                        <div className="mt-1 flex items-center gap-1 text-text-faint">
                          <button type="button" aria-label="Helpful" aria-pressed={m.helpful === true} onClick={() => rate(m, true)} className={[ICON_BASE, 'hover:text-brand', m.helpful === true ? 'text-brand' : 'text-text-faint'].join(' ')}>
                            <ThumbsUp size={15} aria-hidden="true" />
                          </button>
                          <button type="button" aria-label="Not helpful" aria-pressed={m.helpful === false} onClick={() => rate(m, false)} className={[ICON_BASE, 'hover:text-danger', m.helpful === false ? 'text-danger' : 'text-text-faint'].join(' ')}>
                            <ThumbsDown size={15} aria-hidden="true" />
                          </button>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            {sending && (
              <p className="mt-3 flex items-center gap-1 text-xs text-text-faint" role="status">
                <span className="inline-flex gap-0.5" aria-hidden="true">
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-text-faint" />
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-text-faint [animation-delay:150ms]" />
                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-text-faint [animation-delay:300ms]" />
                </span>
                Typing…
              </p>
            )}
            {handoff && (
              <form onSubmit={submitHandoff} aria-label="Contact support" className="mt-3 flex flex-col gap-3 rounded-xl border border-border bg-surface-raised p-3">
                <p className="text-xs text-text-muted">
                  {handoff.escalate ? 'A person on our support team will read this conversation and reply in your notifications.' : 'Our support team gets this conversation too and replies in your notifications.'}
                </p>
                <Select label="What’s it about?" value={handoff.category} onChange={(e) => setHandoff({ ...handoff, category: e.target.value as HandoffCategory })}>
                  {CATEGORIES.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </Select>
                <Textarea label="What happened?" rows={3} maxLength={1000} dir="auto" value={handoff.details} onChange={(e) => setHandoff({ ...handoff, details: e.target.value })} hint="Booking number, place and time help us most." />
                <div className="flex flex-wrap gap-2">
                  <button type="submit" disabled={sending} className={`rounded-full bg-brand px-4 text-sm font-semibold text-on-brand hover:bg-brand-dim ${TAP}`}>
                    {handoff.escalate ? 'Send to a person' : 'Send to support'}
                  </button>
                  <button type="button" onClick={() => setHandoff(null)} className={`rounded-full px-4 text-sm font-medium text-text-muted hover:bg-surface hover:text-text ${TAP}`}>
                    Cancel
                  </button>
                </div>
              </form>
            )}
            {error && (
              <p role="alert" className="mt-3 text-xs text-danger">
                {error}
              </p>
            )}
          </div>

          <form
            className="flex flex-wrap items-center gap-2 border-t border-border p-3"
            onSubmit={(e) => {
              e.preventDefault();
              void send(text, true);
            }}
          >
            <label htmlFor="assistant-input" className="sr-only">
              Message
            </label>
            <input
              id="assistant-input"
              ref={inputRef}
              value={text}
              dir="auto"
              onChange={(e) => setText(e.target.value)}
              maxLength={MAX_MESSAGE}
              autoComplete="off"
              enterKeyHint="send"
              aria-describedby={text.length >= MAX_MESSAGE - 50 ? 'assistant-input-count' : undefined}
              placeholder="Ask a question…"
              className="h-11 min-w-0 flex-1 rounded-lg border border-border bg-surface-raised px-3 text-base text-text placeholder:text-text-faint focus:border-brand/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 sm:text-sm"
            />
            <button
              type="submit"
              aria-label="Send"
              disabled={sending || !text.trim()}
              className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-brand text-on-brand hover:bg-brand-dim ${TAP}`}
            >
              <Send size={17} aria-hidden="true" />
            </button>
            <p className="w-full text-[11px] leading-snug text-text-faint">
              Some answers may be written by an AI service (Groq or Google Gemini), which then receives your question and the account details needed to answer it. Don’t share passwords or payment details.
            </p>
            {text.length >= MAX_MESSAGE - 50 && (
              <p id="assistant-input-count" className="w-full text-end text-xs text-text-muted" aria-live="polite">
                {text.length}/{MAX_MESSAGE} characters{text.length >= MAX_MESSAGE ? ' (the limit)' : ''}
              </p>
            )}
          </form>
        </div>
      )}
    </>
  );
}
