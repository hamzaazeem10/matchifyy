import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { LifeBuoy, MessageCircle, Send, ThumbsDown, ThumbsUp, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Select';
import { Textarea } from '@/components/ui/Textarea';
import { useAuth } from '@/hooks/useAuth';
import { aiService } from '@/services/aiService';
import type { AssistantAction, AssistantLanguage, AssistantMessage, AssistantTopic, HandoffCategory } from '@/types';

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

/** A visitor's chat lives in this browser tab only (the server stores nothing for visitors). */
const GUEST_KEY = 'matchify_assistant_guest';
interface GuestState {
  messages: AssistantMessage[];
  language: AssistantLanguage | null;
  topic: AssistantTopic | null;
}

function loadGuest(): GuestState {
  try {
    const raw = sessionStorage.getItem(GUEST_KEY);
    if (raw) {
      const s = JSON.parse(raw) as GuestState;
      if (Array.isArray(s.messages)) return { messages: s.messages.slice(-40), language: s.language ?? null, topic: s.topic ?? null };
    }
  } catch {
    // A damaged entry just starts a new chat.
  }
  return { messages: [], language: null, topic: null };
}

function saveGuest(s: GuestState) {
  try {
    sessionStorage.setItem(GUEST_KEY, JSON.stringify({ ...s, messages: s.messages.slice(-40) }));
  } catch {
    // Storage full or blocked: the chat still works for this page view.
  }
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
  const [initialGuest] = useState(() => (guest ? loadGuest() : null));
  const [loaded, setLoaded] = useState(guest);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AssistantMessage[]>(initialGuest?.messages ?? []);
  const [guestState, setGuestState] = useState<Pick<GuestState, 'language' | 'topic'>>({ language: initialGuest?.language ?? null, topic: initialGuest?.topic ?? null });
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [handoff, setHandoff] = useState<HandoffForm | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const launcherRef = useRef<HTMLButtonElement>(null);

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

  async function send(message: string) {
    const body = message.trim();
    if (!body || sending) return;
    setSending(true);
    setError(null);
    setConfirmClear(false);
    setText('');
    try {
      if (guest) {
        const history = messages.filter((m) => m.sender === 'user' || m.sender === 'assistant').slice(-6).map((m) => ({ role: m.sender, content: m.text }));
        const reply = await aiService.askAsGuest(body, history, guestState.language, guestState.topic);
        const next = [...messages, ...reply.messages];
        setMessages(next);
        setGuestState({ language: reply.language, topic: reply.topic });
        saveGuest({ messages: next, language: reply.language, topic: reply.topic });
      } else {
        const reply = await aiService.ask(body, conversationId);
        setConversationId(reply.conversationId);
        setMessages((m) => [...m, ...reply.messages]);
      }
    } catch (err) {
      setText(body);
      setError(err instanceof Error ? err.message : 'The assistant isn’t available right now.');
    } finally {
      setSending(false);
    }
  }

  function onAction(a: AssistantAction) {
    if (a.path) {
      navigate(a.path);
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
      setError(err instanceof Error ? err.message : 'Couldn’t reach the support team. Please try again.');
    } finally {
      setSending(false);
    }
  }

  async function clearConversation() {
    setError(null);
    setConfirmClear(false);
    setHandoff(null);
    if (guest) {
      sessionStorage.removeItem(GUEST_KEY);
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
      setError(err instanceof Error ? err.message : 'Couldn’t clear the conversation. Please try again.');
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
          className="fixed bottom-5 right-5 z-40 flex h-12 w-12 items-center justify-center rounded-full bg-brand text-ink shadow-lg hover:bg-brand-dim focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand"
        >
          <MessageCircle size={22} aria-hidden="true" />
        </button>
      )}
      {open && (
        <div
          role="dialog"
          aria-label="Matchify assistant"
          onKeyDown={(e) => e.key === 'Escape' && close()}
          className="fixed inset-x-3 bottom-3 z-50 flex max-h-[min(38rem,calc(100vh-1.5rem))] flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-2xl sm:inset-x-auto sm:right-5 sm:bottom-5 sm:w-96"
        >
          <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
            <div>
              <h2 className="text-sm font-semibold text-text">Matchify AI Assistant</h2>
              <p className="text-xs text-text-muted">{guest ? 'English, اردو or Roman Urdu · sign in for your bookings' : 'English, اردو or Roman Urdu · answers from your account'}</p>
            </div>
            <div className="flex items-center gap-1">
              {messages.length > 0 && (
                <button
                  type="button"
                  onClick={() => setConfirmClear((v) => !v)}
                  disabled={sending}
                  className="rounded-lg p-1.5 text-text-muted hover:bg-surface-raised hover:text-text"
                  aria-label="Clear conversation"
                  aria-expanded={confirmClear}
                  title="Clear conversation"
                >
                  <Trash2 size={16} />
                </button>
              )}
              {!guest && (
                <Link to="/support" onClick={close} className="rounded-lg p-1.5 text-text-muted hover:bg-surface-raised hover:text-text" aria-label="Your support tickets" title="Your support tickets">
                  <LifeBuoy size={16} />
                </Link>
              )}
              <button type="button" onClick={close} className="rounded-lg p-1.5 text-text-muted hover:bg-surface-raised hover:text-text" aria-label="Close the assistant">
                <X size={16} />
              </button>
            </div>
          </div>

          {confirmClear && (
            <div role="group" aria-label="Clear conversation?" className="flex items-center justify-between gap-2 border-b border-border bg-surface-raised px-4 py-2 text-xs text-text">
              <span>{guest ? 'Clear this conversation?' : 'Clear this conversation? Open support tickets keep their copy.'}</span>
              <span className="flex gap-1.5">
                <Button size="sm" variant="ghost" type="button" onClick={() => setConfirmClear(false)}>
                  Keep
                </Button>
                <Button size="sm" type="button" onClick={() => void clearConversation()}>
                  Clear
                </Button>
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
                    <button key={s} type="button" onClick={() => void send(s)} disabled={sending} className="rounded-full border border-border px-3 py-1 text-xs text-text-muted hover:border-brand/40 hover:text-brand">
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <ul className="flex flex-col gap-3">
                {messages.map((m) => (
                  <li key={m.id} className={m.sender === 'user' ? 'flex justify-end' : 'flex flex-col items-start'}>
                    <p
                      dir="auto"
                      className={[
                        'max-w-[85%] whitespace-pre-line rounded-2xl px-3 py-2 text-sm',
                        m.sender === 'user' ? 'bg-brand text-ink' : m.route === 'handoff' ? 'border border-brand/30 bg-brand-soft text-text' : 'border border-border bg-surface-raised text-text',
                      ].join(' ')}
                    >
                      <span className="sr-only">{m.sender === 'user' ? 'You: ' : 'Assistant: '}</span>
                      {m.text}
                    </p>
                    {m.sender === 'assistant' && m.actions && m.actions.length > 0 && (
                      <div className="mt-1.5 flex max-w-[85%] flex-wrap gap-1.5">
                        {m.actions.map((a) => (
                          <button key={a.label} type="button" dir="auto" onClick={() => onAction(a)} disabled={sending} className="rounded-full border border-brand/30 bg-brand-soft px-2.5 py-1 text-xs text-brand hover:border-brand/60">
                            {a.label}
                          </button>
                        ))}
                      </div>
                    )}
                    {!guest && m.sender === 'assistant' && (m.route === 'script' || m.route === 'llm') && (
                      <div className="mt-1 flex items-center gap-1 text-text-faint">
                        <button type="button" aria-label="Helpful" aria-pressed={m.helpful === true} onClick={() => rate(m, true)} className={['rounded p-1 hover:text-brand', m.helpful === true ? 'text-brand' : ''].join(' ')}>
                          <ThumbsUp size={12} />
                        </button>
                        <button type="button" aria-label="Not helpful" aria-pressed={m.helpful === false} onClick={() => rate(m, false)} className={['rounded p-1 hover:text-danger', m.helpful === false ? 'text-danger' : ''].join(' ')}>
                          <ThumbsDown size={12} />
                        </button>
                      </div>
                    )}
                  </li>
                ))}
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
                <div className="flex gap-2">
                  <Button size="sm" type="submit" disabled={sending}>
                    {handoff.escalate ? 'Send to a person' : 'Send to support'}
                  </Button>
                  <Button size="sm" variant="ghost" type="button" onClick={() => setHandoff(null)}>
                    Cancel
                  </Button>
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
            className="flex items-center gap-2 border-t border-border p-3"
            onSubmit={(e) => {
              e.preventDefault();
              void send(text);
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
              maxLength={500}
              autoComplete="off"
              placeholder="Ask a question…"
              className="h-10 flex-1 rounded-lg border border-border bg-surface-raised px-3 text-sm text-text placeholder:text-text-faint focus:border-brand/50 focus:outline-none"
            />
            <Button type="submit" size="md" aria-label="Send" disabled={sending || !text.trim()} icon={<Send size={15} />} />
          </form>
        </div>
      )}
    </>
  );
}
