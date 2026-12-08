import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { LifeBuoy, MessageCircle, Send, ThumbsDown, ThumbsUp, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Select';
import { Textarea } from '@/components/ui/Textarea';
import { useAuth } from '@/hooks/useAuth';
import { aiService } from '@/services/aiService';
import type { AssistantAction, AssistantMessage, HandoffCategory } from '@/types';

const STARTERS: Record<'player' | 'owner' | 'admin', string[]> = {
  player: ['How do I book a court?', 'Show my bookings', 'What’s my reliability score?', 'Find a match I can join'],
  owner: ['Show my bookings', 'How do I set peak pricing?', 'How do I add front-desk staff?', 'How do payouts work?'],
  admin: ['Talk to support'],
};

const CATEGORIES: { value: HandoffCategory; label: string }[] = [
  { value: 'general', label: 'Something else' },
  { value: 'payment', label: 'A payment or refund' },
  { value: 'complaint', label: 'A complaint about a facility or player' },
  { value: 'safety', label: 'Safety' },
  { value: 'account', label: 'My account' },
];

/**
 * The Matchify assistant: answers about bookings, payments, matches and the user's own account from live data, in
 * English or Roman Urdu, and hands over to the support team (with the conversation) when it can't help.
 */
export function ChatWidget() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<AssistantMessage[]>([]);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [handoff, setHandoff] = useState<{ category: HandoffCategory; details: string } | null>(null);
  const [ticket, setTicket] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const launcherRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open || loaded) return;
    let active = true;
    aiService
      .conversation()
      .then((c) => {
        if (!active) return;
        setConversationId(c.conversationId);
        setMessages(c.messages);
        setLoaded(true);
      })
      .catch(() => active && setLoaded(true));
    return () => {
      active = false;
    };
  }, [open, loaded]);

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
  }, [messages, handoff, ticket]);

  if (!user) return null;
  const audience = user.role === 'admin' ? 'admin' : user.role === 'ground_owner' || user.role === 'facility_staff' ? 'owner' : 'player';

  function close() {
    setOpen(false);
    returnFocus.current = true; // the launcher button comes back after this render
  }

  async function send(message: string) {
    const body = message.trim();
    if (!body || sending) return;
    setSending(true);
    setError(null);
    setText('');
    try {
      const reply = await aiService.ask(body, conversationId);
      setConversationId(reply.conversationId);
      setMessages((m) => [...m, ...reply.messages]);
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
    else if (a.handoff) setHandoff({ category: a.handoff.category, details: '' });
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
      const t = await aiService.handoff(id, handoff.category, handoff.details);
      setTicket(`Ticket #${t.id} is with our support team (${t.priority} priority). We’ll reply in your notifications.`);
      setHandoff(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t reach the support team. Please try again.');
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
          className="fixed inset-x-3 bottom-3 z-50 flex max-h-[min(36rem,calc(100vh-1.5rem))] flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-2xl sm:inset-x-auto sm:right-5 sm:bottom-5 sm:w-96"
        >
          <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
            <div>
              <h2 className="text-sm font-semibold text-text">Matchify assistant</h2>
              <p className="text-xs text-text-muted">English or Roman Urdu · answers from your account</p>
            </div>
            <div className="flex items-center gap-1">
              <Link to="/support" onClick={close} className="rounded-lg p-1.5 text-text-muted hover:bg-surface-raised hover:text-text" aria-label="Your support tickets" title="Your support tickets">
                <LifeBuoy size={16} />
              </Link>
              <button type="button" onClick={close} className="rounded-lg p-1.5 text-text-muted hover:bg-surface-raised hover:text-text" aria-label="Close the assistant">
                <X size={16} />
              </button>
            </div>
          </div>

          <div ref={listRef} className="flex-1 overflow-y-auto px-4 py-3" aria-live="polite">
            {!loaded ? (
              <p className="text-sm text-text-faint">Loading…</p>
            ) : messages.length === 0 ? (
              <div>
                <p className="text-sm text-text">Hi {user.full_name.split(' ')[0]}! Ask me about bookings, payments, matches or your account.</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  {STARTERS[audience].map((s) => (
                    <button key={s} type="button" onClick={() => void send(s)} className="rounded-full border border-border px-3 py-1 text-xs text-text-muted hover:border-brand/40 hover:text-brand">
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
                      className={[
                        'max-w-[85%] whitespace-pre-line rounded-2xl px-3 py-2 text-sm',
                        m.sender === 'user' ? 'bg-brand text-ink' : 'border border-border bg-surface-raised text-text',
                      ].join(' ')}
                    >
                      <span className="sr-only">{m.sender === 'user' ? 'You: ' : 'Assistant: '}</span>
                      {m.text}
                    </p>
                    {m.sender === 'assistant' && m.actions && m.actions.length > 0 && (
                      <div className="mt-1.5 flex max-w-[85%] flex-wrap gap-1.5">
                        {m.actions.map((a) => (
                          <button key={a.label} type="button" onClick={() => onAction(a)} disabled={sending} className="rounded-full border border-brand/30 bg-brand-soft px-2.5 py-1 text-xs text-brand hover:border-brand/60">
                            {a.label}
                          </button>
                        ))}
                      </div>
                    )}
                    {m.sender === 'assistant' && (m.route === 'script' || m.route === 'llm') && (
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
            {sending && <p className="mt-3 text-xs text-text-faint">Typing…</p>}
            {ticket && (
              <p role="status" className="mt-3 rounded-xl border border-brand/30 bg-brand-soft px-3 py-2 text-sm text-brand">
                {ticket}
              </p>
            )}
            {handoff && (
              <form onSubmit={submitHandoff} aria-label="Contact support" className="mt-3 flex flex-col gap-3 rounded-xl border border-border bg-surface-raised p-3">
                <Select label="What’s it about?" value={handoff.category} onChange={(e) => setHandoff({ ...handoff, category: e.target.value as HandoffCategory })}>
                  {CATEGORIES.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </Select>
                <Textarea label="What happened?" rows={3} maxLength={1000} value={handoff.details} onChange={(e) => setHandoff({ ...handoff, details: e.target.value })} hint="Our team sees this conversation too." />
                <div className="flex gap-2">
                  <Button size="sm" type="submit" disabled={sending}>
                    Send to support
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
