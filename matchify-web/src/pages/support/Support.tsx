import { useState } from 'react';
import { LifeBuoy } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Drawer } from '@/components/ui/Drawer';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Select } from '@/components/ui/Select';
import { Skeleton } from '@/components/ui/Skeleton';
import { Tabs } from '@/components/ui/Tabs';
import { Textarea } from '@/components/ui/Textarea';
import { useAuth } from '@/hooks/useAuth';
import { useLoad } from '@/hooks/useLoad';
import { useToast } from '@/hooks/useToast';
import { aiService } from '@/services/aiService';
import { formatRelativeTime } from '@/utils/formatters';
import type { SupportTicket, TicketStatus } from '@/types';

type Filter = TicketStatus | 'all';
const STATUS_LABEL: Record<TicketStatus, string> = { open: 'Open', in_progress: 'In progress', resolved: 'Resolved' };
const STATUS_TONE = { open: 'warning', in_progress: 'info', resolved: 'brand' } as const;
const PRIORITY_TONE = { high: 'danger', medium: 'warning', low: 'neutral' } as const;
const CATEGORY_LABEL: Record<string, string> = { general: 'General', payment: 'Payment', complaint: 'Complaint', safety: 'Safety', account: 'Account' };

function TicketDrawer({ id, admin, onClose, onSaved }: { id: string; admin: boolean; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const { state, reload } = useLoad(() => aiService.ticket(id), id);
  const [status, setStatus] = useState<TicketStatus | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const t = state.status === 'ready' ? state.data : null;
  const chosen = status ?? t?.status ?? 'open';

  async function save() {
    if (!t) return;
    if (chosen === 'resolved' && note.trim().length < 5) {
      setError('Write a short reply for the user (at least 5 characters).');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await aiService.updateTicket(t.id, chosen, note.trim() || undefined);
      toast({ title: chosen === 'resolved' ? 'Ticket resolved' : 'Ticket updated', description: note.trim() ? 'The user has been told.' : undefined, tone: 'success' });
      setNote('');
      reload();
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Please try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Drawer
      open
      onClose={onClose}
      title={t ? `#${t.id} ${t.subject}` : 'Support ticket'}
      description={t ? `${CATEGORY_LABEL[t.category] ?? t.category} · ${t.priority} priority · opened ${formatRelativeTime(t.createdAt)}` : undefined}
      footer={
        admin && t ? (
          <Button onClick={save} disabled={saving}>
            {saving ? 'Saving…' : 'Save'}
          </Button>
        ) : undefined
      }
    >
      {state.status === 'loading' ? (
        <Skeleton className="h-48" />
      ) : state.status === 'error' || !t ? (
        <ErrorState title="We couldn’t load this ticket" onRetry={reload} />
      ) : (
        <div className="flex flex-col gap-5">
          {t.user && (
            <p className="text-sm text-text-muted">
              From <span className="text-text">{t.user.name}</span> · {t.user.email}
            </p>
          )}
          <div className="flex gap-2">
            <Badge tone={STATUS_TONE[t.status]}>{STATUS_LABEL[t.status]}</Badge>
            <Badge tone={PRIORITY_TONE[t.priority]}>{t.priority} priority</Badge>
          </div>
          <p className="text-sm text-text">{t.description}</p>
          {t.resolutionNote && (
            <div className="rounded-xl border border-brand/30 bg-brand-soft px-3 py-2">
              <p className="text-xs text-brand">Reply from Matchify support</p>
              <p className="text-sm text-text">{t.resolutionNote}</p>
            </div>
          )}
          {t.transcript && t.transcript.length > 0 && (
            <section aria-label="Conversation with the assistant">
              <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-text-faint">Conversation with the assistant</h3>
              <ul className="flex flex-col gap-2">
                {t.transcript.map((m) => (
                  <li key={m.id} className={['rounded-lg px-3 py-2 text-sm', m.sender === 'user' ? 'bg-surface-raised text-text' : 'border border-border text-text-muted'].join(' ')}>
                    <span className="mr-1 text-xs text-text-faint">{m.sender === 'user' ? 'User:' : 'Assistant:'}</span>
                    <span className="whitespace-pre-line">{m.text}</span>
                    {m.helpful === false && <span className="ml-2 text-xs text-danger">(marked not helpful)</span>}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {admin && (
            <div className="flex flex-col gap-3 border-t border-border pt-4">
              <Select label="Status" value={chosen} onChange={(e) => setStatus(e.target.value as TicketStatus)}>
                <option value="open">Open</option>
                <option value="in_progress">In progress</option>
                <option value="resolved">Resolved</option>
              </Select>
              <Textarea
                label={chosen === 'resolved' ? 'Reply to the user (required)' : 'Update for the user (optional)'}
                rows={3}
                maxLength={1000}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                error={error ?? undefined}
                hint="They get it as a notification."
              />
            </div>
          )}
        </div>
      )}
    </Drawer>
  );
}

/** Support tickets: your own (raised from the assistant), or for admins, everyone's, urgent first. */
export function Support() {
  const { user } = useAuth();
  const admin = user?.role === 'admin';
  const [filter, setFilter] = useState<Filter>(admin ? 'open' : 'all');
  const [openId, setOpenId] = useState<string | null>(null);
  const { state, reload } = useLoad(() => aiService.tickets(filter), filter);

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl text-text">Support</h1>
        <p className="mt-1 text-sm text-text-muted">
          {admin ? 'Tickets raised from the assistant, with the conversation attached. Urgent ones (safety, payments) first.' : 'Questions you’ve sent to our team. Start a new one from the assistant (the chat button).'}
        </p>
      </div>
      {admin && (
        <Tabs
          label="Ticket status"
          value={filter}
          onChange={setFilter}
          tabs={[
            { key: 'open', label: 'Open' },
            { key: 'in_progress', label: 'In progress' },
            { key: 'resolved', label: 'Resolved' },
            { key: 'all', label: 'All' },
          ]}
        />
      )}
      {state.status === 'loading' ? (
        <Skeleton className="h-48" />
      ) : state.status === 'error' ? (
        <ErrorState title="We couldn’t load tickets" onRetry={reload} />
      ) : state.data.length === 0 ? (
        <EmptyState icon={LifeBuoy} title={admin ? 'Nothing here' : 'No tickets'} description={admin ? 'No tickets with this status.' : 'If the assistant can’t help, it can pass your question to our team, and it appears here.'} />
      ) : (
        <Card padding="none">
          <ul className="divide-y divide-border">
            {state.data.map((t: SupportTicket) => (
              <li key={t.id}>
                <button type="button" onClick={() => setOpenId(t.id)} className="flex w-full items-start justify-between gap-3 px-5 py-4 text-left hover:bg-surface-raised">
                  <div className="min-w-0">
                    <p className="truncate text-sm text-text">
                      #{t.id} {t.subject}
                    </p>
                    <p className="text-xs text-text-muted">
                      {t.user ? `${t.user.name} · ` : ''}
                      {CATEGORY_LABEL[t.category] ?? t.category} · {formatRelativeTime(t.createdAt)}
                    </p>
                  </div>
                  <span className="flex shrink-0 gap-1.5">
                    {admin && <Badge tone={PRIORITY_TONE[t.priority]}>{t.priority}</Badge>}
                    <Badge tone={STATUS_TONE[t.status]}>{STATUS_LABEL[t.status]}</Badge>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {openId && <TicketDrawer id={openId} admin={admin} onClose={() => setOpenId(null)} onSaved={reload} />}
    </div>
  );
}
