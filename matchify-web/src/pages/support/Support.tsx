import { useState } from 'react';
import type { FormEvent } from 'react';
import { LifeBuoy, Plus } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Drawer } from '@/components/ui/Drawer';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { Select } from '@/components/ui/Select';
import { Skeleton } from '@/components/ui/Skeleton';
import { Tabs } from '@/components/ui/Tabs';
import { Textarea } from '@/components/ui/Textarea';
import { useAuth } from '@/hooks/useAuth';
import { useLoad } from '@/hooks/useLoad';
import { useToast } from '@/hooks/useToast';
import { aiService } from '@/services/aiService';
import { formatRelativeTime } from '@/utils/formatters';
import type { HandoffCategory, SupportTicket, TicketPriority, TicketStatus } from '@/types';

type Filter = TicketStatus | 'all';
const STATUS_LABEL: Record<TicketStatus, string> = { open: 'Open', in_progress: 'In progress', resolved: 'Resolved' };
const STATUS_TONE = { open: 'warning', in_progress: 'info', resolved: 'brand' } as const;
const PRIORITY_TONE: Record<TicketPriority, 'danger' | 'warning' | 'neutral'> = { critical: 'danger', high: 'danger', medium: 'warning', low: 'neutral' };
// Older tickets used general/complaint; they still show sensibly.
const CATEGORY_LABEL: Record<string, string> = {
  booking: 'Booking',
  payment: 'Payment',
  account: 'Account',
  owner: 'Facility or owner',
  player: 'Player',
  technical: 'Technical',
  safety: 'Safety',
  other: 'Other',
  general: 'General',
  complaint: 'Complaint',
};
const NEW_CATEGORIES: HandoffCategory[] = ['booking', 'payment', 'owner', 'player', 'account', 'technical', 'safety', 'other'];

/** A ticket from the Support page; the backend sets the priority from what it's about. */
function NewTicket({ onClose, onCreated }: { onClose: () => void; onCreated: () => void }) {
  const toast = useToast();
  const [category, setCategory] = useState<HandoffCategory>('booking');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (subject.trim().length < 5) return setError('Give the problem a short title (at least 5 characters).');
    if (description.trim().length < 10) return setError('Describe what happened (at least 10 characters).');
    setSaving(true);
    setError(null);
    try {
      const t = await aiService.createTicket({ category, subject: subject.trim(), description: description.trim() });
      toast({
        title: `Ticket #${t.id} sent`,
        description: t.escalated ? `${t.priority} priority · a person on our team will reply in your notifications.` : `${t.priority} priority · we’ll reply in your notifications.`,
        tone: 'success',
      });
      onCreated();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Please try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="New support ticket"
      description="Our team replies in your notifications. Urgent problems (safety, payments) are looked at first."
      footer={
        <>
          <Button variant="ghost" type="button" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="new-ticket" disabled={saving}>
            {saving ? 'Sending…' : 'Send'}
          </Button>
        </>
      }
    >
      <form id="new-ticket" onSubmit={submit} aria-label="New support ticket" className="flex flex-col gap-4">
        <Select label="What’s it about?" value={category} onChange={(e) => setCategory(e.target.value as HandoffCategory)}>
          {NEW_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {CATEGORY_LABEL[c]}
            </option>
          ))}
        </Select>
        <Input label="Title" value={subject} maxLength={120} dir="auto" onChange={(e) => setSubject(e.target.value)} placeholder="e.g. Charged twice for booking #452" />
        <Textarea label="What happened?" rows={5} maxLength={2000} dir="auto" value={description} onChange={(e) => setDescription(e.target.value)} hint="Booking number, place and time help us most." />
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
      </form>
    </Modal>
  );
}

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
            <Badge tone={PRIORITY_TONE[t.priority] ?? 'neutral'}>{t.priority} priority</Badge>
            {t.escalated && t.status !== 'resolved' && <Badge tone="info">Waiting for a person</Badge>}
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
  const [creating, setCreating] = useState(false);
  const { state, reload } = useLoad(() => aiService.tickets(filter), filter);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl text-text">Support</h1>
          <p className="mt-1 text-sm text-text-muted">
            {admin
              ? 'Tickets from the assistant and the Support page. Critical and waiting-for-a-person tickets first.'
              : 'Questions you’ve sent to our team. Start one here, or from the assistant (the chat button).'}
          </p>
        </div>
        {!admin && (
          <Button icon={<Plus size={15} />} onClick={() => setCreating(true)}>
            New ticket
          </Button>
        )}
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
        <EmptyState icon={LifeBuoy} title={admin ? 'Nothing here' : 'No tickets'} description={admin ? 'No tickets with this status.' : 'Problems you send to our team (here or from the assistant) appear here.'} />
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
                  <span className="flex shrink-0 flex-wrap justify-end gap-1.5">
                    {t.escalated && t.status !== 'resolved' && <Badge tone="info">Needs a person</Badge>}
                    <Badge tone={PRIORITY_TONE[t.priority] ?? 'neutral'}>{t.priority}</Badge>
                    <Badge tone={STATUS_TONE[t.status]}>{STATUS_LABEL[t.status]}</Badge>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {openId && <TicketDrawer id={openId} admin={admin} onClose={() => setOpenId(null)} onSaved={reload} />}
      {creating && <NewTicket onClose={() => setCreating(false)} onCreated={reload} />}
    </div>
  );
}
